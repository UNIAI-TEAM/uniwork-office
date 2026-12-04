import { basename, join } from 'node:path'
import { readFile, readdir, stat } from 'node:fs/promises'
import {
  buildThmx,
  readThemeFile,
  themeOfXml,
  validateThemeResources,
} from '@genoffice/docx-engine'

export interface WordImportHost {
  directory(): string
  chooseOpen(wcId: number, kind: 'combine' | 'theme'): Promise<string | null>
  chooseSave(wcId: number, defaultPath: string): Promise<string | null>
  blocked(wcId: number, path?: string | null): boolean
  targetAllowed(wcId: number, path: string): boolean
  write(path: string, bytes: Uint8Array): Promise<void>
}
const MAX_IMPORT_BYTES = 128 * 1024 * 1024
const MAX_THEME_XML = 4 * 1024 * 1024
const THEME = /\.thmx$/i

/** Picker-owned reads do not register a writer, adopt passwords, or change the open document. */
export function createWordImports(host: WordImportHost) {
  const read = async (path: string) => {
    const info = await stat(path)
    if (!info.isFile() || info.size > MAX_IMPORT_BYTES)
      throw new Error('File is too large or unavailable')
    return new Uint8Array(await readFile(path))
  }
  const readTheme = async (wcId: number, path: string) => {
    if (host.blocked(wcId, path)) return null
    const theme = await readThemeFile(await read(path))
    if (host.blocked(wcId, path) || !theme || theme.xml.length > MAX_THEME_XML) return null
    return { name: basename(path), ...theme }
  }
  return {
    async pick(wcId: number, kind: 'combine' | 'theme') {
      if (host.blocked(wcId)) return null
      const path = await host.chooseOpen(wcId, kind)
      if (
        !path ||
        host.blocked(wcId, path) ||
        !(kind === 'combine' ? /\.docx$/i : /\.(thmx|docx|dotx)$/i).test(path)
      )
        return null
      if (kind === 'theme') return readTheme(wcId, path)
      const bytes = await read(path)
      if (host.blocked(wcId, path)) return null
      return { name: basename(path), data: bytes.buffer as ArrayBuffer }
    },
    async list(wcId: number) {
      if (host.blocked(wcId)) return []
      try {
        const dir = host.directory()
        const entries = await readdir(dir, { withFileTypes: true })
        // Names only: opening the gallery neither inflates nor transfers media
        // for every theme. A later valid theme is never hidden by a byte/count cap.
        return entries
          .filter(
            (entry) =>
              entry.isFile() &&
              THEME.test(entry.name) &&
              !entry.name.startsWith('.') &&
              !entry.name.startsWith('~$') &&
              !host.blocked(wcId, join(dir, entry.name)),
          )
          .map(({ name }) => ({ name }))
          .sort((a, b) => a.name.localeCompare(b.name))
      } catch {
        return []
      }
    },
    async load(wcId: number, name: unknown) {
      if (
        host.blocked(wcId) ||
        typeof name !== 'string' ||
        basename(name) !== name ||
        /[\\/:]/.test(name) ||
        !THEME.test(name) ||
        name.startsWith('.') ||
        name.startsWith('~$')
      )
        return null
      const dir = host.directory()
      // The renderer can select only a current entry from the app-owned library.
      if (
        !(await readdir(dir, { withFileTypes: true })).some(
          (entry) => entry.isFile() && entry.name === name,
        )
      )
        return null
      return readTheme(wcId, join(dir, name))
    },
    async save(
      wcId: number,
      defaultName: string,
      xml: unknown,
      sourcePath: string | null,
      resources: unknown = [],
    ) {
      if (
        host.blocked(wcId, sourcePath) ||
        typeof xml !== 'string' ||
        xml.length > MAX_THEME_XML ||
        !validateThemeResources(resources) ||
        !themeOfXml(xml)
      )
        return { ok: false }
      const stem = basename(defaultName || 'Theme').replace(/\.(?:thmx|docx|dotx)$/i, '')
      const target = await host.chooseSave(wcId, join(host.directory(), `${stem}.thmx`))
      if (
        !target ||
        !THEME.test(target) ||
        host.blocked(wcId, sourcePath) ||
        !host.targetAllowed(wcId, target)
      )
        return { ok: false }
      const bytes = await buildThmx(xml, basename(target).replace(THEME, ''), resources)
      if (host.blocked(wcId, sourcePath) || !host.targetAllowed(wcId, target)) return { ok: false }
      await host.write(target, bytes)
      return { ok: true, path: target }
    },
  }
}
