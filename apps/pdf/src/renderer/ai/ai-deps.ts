/** The AI tools' view of the app, one for both panels: every member reads the app of the moment */
import type { ImageUrlRegistry } from '@genoffice/agent-core'
import { imageGenerationAvailable, type AiSettings } from '@genoffice/ai-provider/browser'
import { cap } from '../capabilities'
import type { PdfAiDeps, PdfAppDeps } from './tools'

export interface PdfAiEnv {
  /** the app as it is now; throws once this panel may not touch the document any more */
  api(): PdfAppDeps
  settings(): AiSettings | null
  /** signed in to the UniWork cloud, which the media tools need */
  signedIn(): boolean
  selection: PdfAiDeps['selection']
  selectionOnly(): boolean
  /** the picture of a marked region went with the question */
  regionPictureSent(): boolean
  confirmFileOp: PdfAiDeps['confirmFileOp']
  askClarification: NonNullable<PdfAiDeps['askClarification']>
  /** the addresses a run may insert; none where the server guards them, as in a Mind turn */
  imageUrls?: ImageUrlRegistry
}

export function createPdfAiDeps(env: PdfAiEnv): PdfAiDeps {
  const api = env.api
  return {
    doc: () => api().doc(),
    fileName: () => api().fileName(),
    pageCount: () => api().pageCount(),
    currentPage: () => api().currentPage(),
    readOnly: () => api().readOnly(),
    // G8-15: a bound document keeps its comments on the server; the AI only drafts (invariant 7)
    serverComments: () => api().serverComments?.() ?? false,
    draftServerComment: (idx, at, text) => api().draftServerComment?.(idx, at, text) ?? false,
    uniworkBound: () => api().uniworkBound?.() ?? false,
    // every turn runs on UniWork AI
    uniworkAi: () => true,
    ...(env.imageUrls ? { imageUrls: env.imageUrls } : {}),
    capability: (key) => cap(key),
    ocrText: (idx) => api().ocrText(idx),
    ocrBusy: () => api().ocrBusy?.() ?? false,
    pendingPictures: () => api().pendingPictures?.() ?? [],
    contentRevision: () => api().contentRevision?.() ?? '',
    selection: env.selection,
    selectionOnly: env.selectionOnly,
    regionPictureSent: env.regionPictureSent,
    regionImage: () => api().regionImage?.() ?? null,
    pendingSummary: () => api().pendingSummary(),
    outline: () => api().outline(),
    searchIndex: () => api().searchIndex(),
    textEdits: () => api().textEdits?.() ?? [],
    // an app that does not pass the page's own entry reads it from the whole index
    pageEntry: (idx) => {
      const app = api()
      return app.pageEntry
        ? app.pageEntry(idx)
        : (app.searchIndex()?.then((pages) => pages[idx]) ?? null)
    },
    redactionCount: () => api().redactionCount(),
    addRedactions: (marks) => api().addRedactions(marks),
    isDeleted: (i) => api().isDeleted(i),
    gotoPage: (p) => api().gotoPage(p),
    addMarkup: (type, idx, rects, color) => api().addMarkup(type, idx, rects, color),
    annotationSummary: () => api().annotationSummary(),
    createDocument: (request) => api().createDocument(request),
    confirmFileOp: env.confirmFileOp,
    askClarification: env.askClarification,
    insertBlankPage: (afterVis) => api().insertBlankPage(afterVis),
    setPageSize: (w, h) => api().setPageSize(w, h),
    cropPages: (vis, rect) => api().cropPages(vis, rect),
    replacePages: (vis) => api().replacePages(vis),
    extractPages: (vis) => api().extractPages(vis),
    splitPdf: (n) => api().splitPdf(n),
    splitPages: (n) => api().splitPages(n),
    mergePages: (n, direction, separator) => api().mergePages(n, direction, separator),
    stamps: () => api().stamps(),
    setStamps: (cfg) => api().setStamps(cfg),
    annotationsOn: (idx) => api().annotationsOn(idx),
    addNote: (idx, at, contents, color) => api().addNote(idx, at, contents, color),
    findNoteRoot: (idx, key) => api().findNoteRoot(idx, key),
    replyToThread: (idx, root, contents) => api().replyToThread(idx, root, contents),
    editNote: (idx, item, contents) => api().editNote(idx, item, contents),
    deleteMarkups: (idx, keys) => api().deleteMarkups(idx, keys),
    deleteNoteThread: (idx, root) => api().deleteNoteThread(idx, root),
    editText: (input) => api().editText(input),
    moveTextBlock: (idx, block, d) => api().moveTextBlock(idx, block, d),
    insertText: (input) => api().insertText(input),
    addFormMark: (idx, kind, rect) => api().addFormMark(idx, kind, rect),
    formWidgets: (idx) => api().formWidgets(idx),
    pageBoxes: (idx) => api().pageBoxes(idx),
    textInserts: () => api().textInserts(),
    updateTextInsert: (id, edit) => api().updateTextInsert(id, edit),
    moveTextInsert: (id, origin) => api().moveTextInsert(id, origin),
    deleteTextInsert: (id) => api().deleteTextInsert(id),
    editFonts: () => api().editFonts(),
    formEdits: () => api().formEdits(),
    applyOps: (ops, opts) => api().applyOps(ops, opts),
    metadata: () => api().metadata(),
    pageOrder: () => api().pageOrder(),
    pageGeom: (idx) => api().pageGeom(idx),
    listImages: () => api().listImages(),
    isImageClaimed: (ref) => api().isImageClaimed(ref),
    insertImage: (idx, png, rect, layer) => api().insertImage(idx, png, rect, layer),
    transformImage: (ref, rect, layer, quarterTurns) =>
      api().transformImage(ref, rect, layer, quarterTurns),
    replaceImage: (ref, png) => api().replaceImage(ref, png),
    bakeImage: (ref, op, signal) => api().bakeImage(ref, op, signal),
    deleteImage: (ref) => api().deleteImage(ref),
    searchImages: (query, max) => api().searchImages(query, max),
    generateImage: (op) => api().generateImage(op),
    imageGenAvailable: () =>
      cap('imageGeneration') && imageGenerationAvailable(env.settings(), env.signedIn()),
    fetchImage: (url) => api().fetchImage(url),
  }
}
