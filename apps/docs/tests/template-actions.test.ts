import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Editor } from '@tiptap/core'
import JSZip from 'jszip'
import { docxAsTemplate, docxAutoTextEntries, templateAsDocx } from '@genoffice/docx-engine'
import type { DocState } from '../src/renderer/doc-state'
import type { FileActionContext } from '../src/renderer/file-actions'
import { loadFile, save, saveAsTemplate } from '../src/renderer/file-actions'
import { setDocBytesResolver } from '../src/renderer/doc-bytes'
import { resetCapabilitiesForTest } from '../src/renderer/capabilities'
import { setModuleLang } from '../src/renderer/i18n/locale'
import { editorExtensions } from '../src/renderer/editor/extensions'
import { glossaryTemplate } from './fixtures/glossary-template'

let docState: DocState | null
let statuses: unknown[]
let editor: Editor
let source: Uint8Array
let saved: Uint8Array | null
let ctx: FileActionContext
const saveTemplate = vi.fn(
  async (_name: string, data: ArrayBuffer, _sourcePath?: string | null) => {
    saved = new Uint8Array(data)
    return { ok: true, path: 'Saved.dotx' }
  },
)
const saveDocxAs = vi.fn(async (_name: string, data: ArrayBuffer, _sourcePath?: string | null) => {
  saved = new Uint8Array(data)
  return { ok: true, path: 'Created.docx' }
})

// Same explicit FileActionContext defaults as the existing save/rename regression harness.
function makeCtx(): FileActionContext {
  const c = {
    get doc() {
      return docState
    },
    editor,
    dirtyRef: { current: false },
    saveInFlightRef: { current: false },
    saveIncompleteRef: { current: false },
    pendingMixedExportRef: { current: false as const },
    bumpPendingExportTick: () => {},
    printAutoOpenedPreviewRef: { current: false },
    setShowPrintDialog: () => {},
    setStatus: (v: unknown) => statuses.push(v),
    setRefusedMessage: () => {},
    setRecent: () => {},
    setShowAi: () => {},
    setDoc: (v: unknown) => {
      docState =
        typeof v === 'function'
          ? (v as (p: DocState | null) => DocState | null)(docState)
          : (v as DocState | null)
    },
    setAiPanelKey: () => {},
    setDocCss: () => {},
    setThemeFormat: () => {},
    setThemeFormatDirty: () => {},
    setDocLoading: () => {},
    setReadMode: () => {},
    setLargeDocSpellOff: () => {},
    setShowPagePreview: () => {},
    section: null,
    sectionDirty: false,
    sections: [],
    sectionsDirty: [],
    trailingStartType: null,
    setSection: () => {},
    setSections: () => {},
    setSectionDirty: () => {},
    setSectionsDirty: () => {},
    setTrailingStartType: () => {},
    pageColor: null,
    pageColorDirty: false,
    setPageColor: () => {},
    setPageColorDirty: () => {},
    header: null,
    headerDirty: false,
    footer: null,
    footerDirty: false,
    setHeader: () => {},
    setHeaderDirty: () => {},
    setFooter: () => {},
    setFooterDirty: () => {},
    hfVariants: {},
    hfVariantsDirty: [],
    setHfVariants: () => {},
    setHfVariantsDirty: () => {},
    sectionHfEdits: {},
    setSectionHfEdits: () => {},
    hfLinks: {},
    setHfLinks: () => {},
    titlePg: false,
    titlePgDirty: false,
    evenOddHf: false,
    evenOddHfDirty: false,
    mirrorMargins: false,
    mirrorMarginsDirty: false,
    drawingGridEdit: null,
    setTitlePg: () => {},
    setTitlePgDirty: () => {},
    setEvenOddHf: () => {},
    setEvenOddHfDirty: () => {},
    setMirrorMargins: () => {},
    setMirrorMarginsDirty: () => {},
    setDrawingGridEdit: () => {},
    pgNumEdit: null,
    pgNumDirtySections: [],
    setPgNumEdit: () => {},
    setPgNumDirtySections: () => {},
    pendingNumbering: { newDefs: [], restartNums: [], levelEdits: [], picBullets: [] },
    numberingDirty: false,
    setPendingNumbering: () => {},
    styleUpserts: {},
    setStyleUpserts: () => {},
    comments: [],
    commentsDirty: false,
    setComments: () => {},
    setCommentsDirty: () => {},
    setShowComments: () => {},
    setCommentComposing: () => {},
    watermark: null,
    watermarkDirty: false,
    setWatermark: () => {},
    setWatermarkDirty: () => {},
    watermarkStyle: null,
    setWatermarkStyle: () => {},
    watermarkPicture: null,
    setWatermarkPicture: () => {},
    inkAnnotations: [],
    inksDirty: false,
    setInkAnnotations: () => {},
    setInksDirty: () => {},
    setInkTool: () => {},
    footnotes: [],
    endnotes: [],
    notesDirty: false,
    setFootnotes: () => {},
    setEndnotes: () => {},
    setNotesDirty: () => {},
    sources: [],
    sourcesDirty: false,
    setSources: () => {},
    setSourcesDirty: () => {},
    zoteroDocumentData: '',
    zoteroDocumentDataDirty: false,
    setZoteroDocumentData: () => {},
    setZoteroDocumentDataDirty: () => {},
    themeFonts: null,
    themeFontsDirty: false,
    themeColors: null,
    themeColorsDirty: false,
    setThemeFonts: () => {},
    setThemeFontsDirty: () => {},
    setThemeColors: () => {},
    setThemeColorsDirty: () => {},
    setTrackChanges: () => {},
    protection: null,
    protectionDirty: false,
    setProtection: () => {},
    setProtectionDirty: () => {},
    writeProtection: null,
    writeProtectionDirty: false,
    setWriteProtection: () => {},
    setWriteProtectionDirty: () => {},
    removePersonalInfo: false,
    removePersonalInfoDirty: false,
    setRemovePersonalInfo: () => {},
    setRemovePersonalInfoDirty: () => {},
    onWriteProtectionLoaded: () => {},
    onRevisionsLoaded: () => {},
    setTrackRevisionsDirty: () => {},
    setCommentPanelOpen: () => {},
    setCommentPopup: () => {},
    setCompareResult: () => {},
    promptDocxPassword: () => {},
    promptAppOnlyEncrypted: () => {},
  }
  return c as unknown as FileActionContext
}

beforeEach(async () => {
  vi.stubGlobal('CSS', { escape: (value: string) => value })
  setModuleLang('en')
  localStorage.clear()
  source = await docxAsTemplate(await glossaryTemplate())
  setDocBytesResolver((url) => (url === 'doc://template' ? source : undefined))
  docState = null
  statuses = []
  saved = null
  saveTemplate.mockClear()
  saveDocxAs.mockClear()
  editor = new Editor({ element: document.createElement('div'), extensions: editorExtensions })
  Object.assign(window, {
    desktop: {
      saveTemplate,
      saveDocxAs,
      docPasswordIntentRevision: async () => 0,
      discardDocPasswordIntents: async () => {},
      getRecentFiles: async () => [],
      reportOpenRefused: () => {},
    },
  })
  resetCapabilitiesForTest()
  ctx = makeCtx()
})

afterEach(() => {
  editor.destroy()
  setDocBytesResolver(null)
  vi.unstubAllGlobals()
  resetCapabilitiesForTest()
})

const candidate = {
  path: 'Letter.dotx',
  name: 'Letter.dotx',
  dataUrl: 'doc://template',
  hash: '',
  template: true,
}

describe('template renderer file actions', () => {
  it('opens a template as a pathless DOCX and saves the new document with its glossary', async () => {
    expect(await loadFile(ctx, { ...candidate, encrypted: true })).toBe('ok')
    expect(docState).toMatchObject({ filePath: null, fileName: 'Untitled.docx', encrypted: false })
    expect(docState!.parsed.hasGlossary).toBe(true)
    expect(await save(ctx, true)).toBe(true)
    expect(saveDocxAs).toHaveBeenCalledWith('Untitled.docx', expect.any(ArrayBuffer), null)
    const zip = await JSZip.loadAsync(saved!)
    expect(await zip.file('[Content_Types].xml')!.async('string')).toContain(
      'wordprocessingml.document.main+xml',
    )
    expect(await docxAutoTextEntries(saved!)).toEqual(await docxAutoTextEntries(source))
    expect(docState!.filePath).toBe('Created.docx')
  })

  it('exports the current edited document as a copy while keeping its path, encryption and dirty state', async () => {
    source = await templateAsDocx(source)
    expect(
      await loadFile(ctx, {
        ...candidate,
        template: false,
        path: 'Working.docx',
        name: 'Working.docx',
        encrypted: true,
      }),
    ).toBe('ok')
    editor.commands.insertContent('Edited body')
    ctx.dirtyRef.current = true
    const before = docState
    await saveAsTemplate(ctx)
    expect(saveTemplate).toHaveBeenCalledWith(
      'Working.docx',
      expect.any(ArrayBuffer),
      'Working.docx',
      null, // no custom thumbnail
      null, // no printed preview
    )
    expect(docState).toBe(before)
    expect(docState!.encrypted).toBe(true)
    expect(ctx.dirtyRef.current).toBe(true)
    const zip = await JSZip.loadAsync(saved!)
    expect(await zip.file('word/document.xml')!.async('string')).toContain('Edited body')
    expect(await docxAutoTextEntries(saved!)).toEqual(await docxAutoTextEntries(source))
  })

  it('cancellation and a missing Save As capability leave the document unchanged', async () => {
    await loadFile(ctx, candidate)
    ctx.dirtyRef.current = true
    const before = docState
    saveTemplate.mockResolvedValueOnce({ ok: false, path: '' })
    await saveAsTemplate(ctx)
    expect(docState).toBe(before)
    expect(ctx.dirtyRef.current).toBe(true)
    saveTemplate.mockClear()
    Object.assign(window.desktop, { capabilities: { saveAs: false } })
    resetCapabilitiesForTest()
    await saveAsTemplate(ctx)
    expect(saveTemplate).not.toHaveBeenCalled()
  })
})
