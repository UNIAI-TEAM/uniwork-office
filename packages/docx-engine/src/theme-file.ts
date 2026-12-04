import JSZip from 'jszip'
import {
  THEME_CONTENT_TYPE,
  THEME_REL_TYPE,
  applyThemeFormat,
  completeThemeElements,
  editedThemeXml,
  readThemeColors,
  readThemeFonts,
  readThemeFormat,
  type ThemeEdit,
  type ThemeFormat,
} from './theme'
import type { ThemeColors, ThemeFonts } from './types'
import { loadDocxZip } from './zip-load'
import { parseRels, resolveRelationshipTargetPath } from './parse-package'
import { bindUnboundPrefixes, rootNamespaces } from './xml-namespaces'
import {
  installThemeResources,
  readThemeResources,
  themeRelsPath,
  type ThemeResource,
} from './theme-resources'

/**
 * A theme as a file of its own. An Office theme file (.thmx) is a package whose
 * main part is an empty theme manager pointing at the theme part; a document or
 * a template carries the same theme part beside its main part.
 */

const TYPES = '[Content_Types].xml'
const ROOT_RELS = '_rels/.rels'
const MANAGER_PART = 'theme/theme/themeManager.xml'
const MANAGER_RELS = 'theme/theme/_rels/themeManager.xml.rels'
const THMX_THEME_PART = 'theme/theme/theme1.xml'
const OFFICE_DOCUMENT_REL =
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument'
const MANAGER_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.themeManager+xml'
const RELS_NS = 'http://schemas.openxmlformats.org/package/2006/relationships'
const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'

/** what a theme file gives a document: the parts of a theme pick */
export interface ThemeFileTheme {
  name: string
  fonts: ThemeFonts
  colors: ThemeColors
  format: ThemeFormat
}

export interface ThemeFileData {
  xml: string
  resources: ThemeResource[]
}

/** the theme part as the values a pick carries; null when it is not a theme with colours and faces */
export function themeOfXml(themeXml: string, resources?: ThemeResource[]): ThemeFileTheme | null {
  if (!/<a:theme[\s>]/.test(themeXml)) return null
  const xml = completeThemeElements(themeXml)
  const fonts = readThemeFonts(xml)
  const colors = readThemeColors(xml)
  const format = readThemeFormat(xml)
  if (!fonts || !colors || !format) return null
  const fontsName = /<a:fontScheme name="([^"]*)"/.exec(xml)?.[1]
  return {
    name: format.name,
    // an empty slot is the theme's choice too: the document's own face does not stay in it
    fonts: {
      eastAsia: '',
      majorCs: '',
      minorCs: '',
      ...fonts,
      ...(fontsName ? { name: fontsName } : {}),
    },
    colors,
    format: {
      name: format.name,
      xml: bindUnboundPrefixes(format.xml, rootNamespaces(themeXml)),
      ...(resources ? { resources } : {}),
    },
  }
}

/** the theme part a document of this theme would be saved with */
export const themeXmlOf = (theme: ThemeEdit): string => editedThemeXml(undefined, theme)

async function themePartOf(zip: JSZip): Promise<{ path: string; xml: string } | null> {
  for (const main of (await parseRels(zip, ROOT_RELS)).values()) {
    if (main.type !== OFFICE_DOCUMENT_REL || main.targetMode === 'External') continue
    const mainPath = resolveRelationshipTargetPath('', main.target)
    if (!mainPath) continue
    for (const rel of (await parseRels(zip, themeRelsPath(mainPath))).values()) {
      if (rel.type !== THEME_REL_TYPE || rel.targetMode === 'External') continue
      const path = resolveRelationshipTargetPath(mainPath, rel.target)
      const xml = path && (await zip.file(path)?.async('string'))
      if (path && xml) return { path, xml }
    }
  }
  return null
}

/**
 * The theme part of a theme file, a document or a template: the one its main
 * part points at. null when the package has none.
 */
export async function readThemeFileXml(bytes: Uint8Array): Promise<string | null> {
  return (await themePartOf(await loadDocxZip(bytes)))?.xml ?? null
}

/** A transferable theme includes the bytes its format references. */
export async function readThemeFile(bytes: Uint8Array): Promise<ThemeFileData | null> {
  const zip = await loadDocxZip(bytes)
  const part = await themePartOf(zip)
  return part
    ? { xml: part.xml, resources: await readThemeResources(zip, part.path, part.xml) }
    : null
}

/** the document's theme part as a save of `edit` leaves it; one is made for a document without */
export async function readDocxThemeXml(bytes: Uint8Array, edit: ThemeEdit = {}): Promise<string> {
  return editedThemeXml((await readThemeFileXml(bytes)) ?? undefined, edit)
}

/** Export the pending look, carrying original and newly imported embedded pictures. */
export async function readDocxThemeFile(
  bytes: Uint8Array,
  edit: ThemeEdit = {},
): Promise<ThemeFileData> {
  const zip = await loadDocxZip(bytes)
  const part = await themePartOf(zip)
  const path = part?.path ?? 'word/theme/theme1.xml'
  let format = edit.format
  if (format?.resources)
    format = {
      ...format,
      xml: await installThemeResources(zip, path, format.xml, format.resources),
    }
  const xml = editedThemeXml(part?.xml, { ...edit, format })
  return { xml, resources: await readThemeResources(zip, path, xml) }
}

const relationships = (items: Array<[id: string, type: string, target: string]>): string =>
  `${XML_HEAD}<Relationships xmlns="${RELS_NS}">` +
  items
    .map(([id, type, target]) => `<Relationship Id="${id}" Type="${type}" Target="${target}"/>`)
    .join('') +
  '</Relationships>'

/** an Office theme file holding `themeXml`, under `name` when one is given */
export async function buildThmx(
  themeXml: string,
  name?: string,
  resources: ThemeResource[] = [],
): Promise<Uint8Array> {
  const complete = completeThemeElements(themeXml)
  const format = readThemeFormat(complete)
  const theme = name && format ? applyThemeFormat(complete, { name, xml: format.xml }) : complete
  const zip = new JSZip()
  zip.file(
    TYPES,
    `${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      `<Override PartName="/${MANAGER_PART}" ContentType="${MANAGER_CONTENT_TYPE}"/>` +
      `<Override PartName="/${THMX_THEME_PART}" ContentType="${THEME_CONTENT_TYPE}"/>` +
      '</Types>',
  )
  zip.file(ROOT_RELS, relationships([['rId1', OFFICE_DOCUMENT_REL, MANAGER_PART]]))
  zip.file(
    MANAGER_PART,
    `${XML_HEAD}<a:themeManager xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"/>`,
  )
  zip.file(MANAGER_RELS, relationships([['rId1', THEME_REL_TYPE, 'theme1.xml']]))
  zip.file(THMX_THEME_PART, await installThemeResources(zip, THMX_THEME_PART, theme, resources))
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })
}
