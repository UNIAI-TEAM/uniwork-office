import { approvedLinkSources } from './external-link-sources'
import {
  notifyUniworkCaptured,
  notifyUniworkUserSave,
  setUniworkUserSaveHook,
  uniworkIsBound,
  uniworkDocOrg,
  uniworkIsLocked,
  uniworkCaptureReadOnly,
  uniworkIsReadOnly,
  uniworkRefusesOpen,
  uniworkRequestOrigin,
  uniworkResolveCapture,
  uniworkReadOnlySave,
  uniworkSamePath,
  uniworkSaveAsDefault,
  uniworkSaveDecision,
} from './uniwork-policy'
import { sessionDocumentPath, workbookCommentAuthor } from './comment-author'
import { workbookDisplayName } from './workbook-name'
import { createHash, randomUUID } from 'node:crypto'
import {
  createReadStream,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { copyFile, mkdir, open, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { encryptedOpenProblem } from './encrypted-open'
import { parseCopyEmfRequest } from '../shared/copy-emf-request'
import { runCopyEmfHelper } from './copy-emf-helper'
import { EMBEDDED_COPIES_DIR, openEmbeddedCopy } from './embedded-object'
import { readEmbeddedFile } from './embedded-office-file'
import { refreshCsvDigest } from './csv-digest'
import { readWorkbookCalcSettings } from './workbook-calc-settings'
import { ImportRegistry } from './import-registry'
import { createServer } from 'node:http'
import { basename, dirname, isAbsolute, join } from 'node:path'

import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  shell,
  webContents,
  WebContentsView,
} from 'electron'
import type {
  IpcMainInvokeEvent,
  MenuItemConstructorOptions,
  OpenDialogOptions,
  SaveDialogOptions,
  WebContents,
} from 'electron'
import { z } from 'zod'
import {
  ATTACHMENT_IMAGE_MAX_BYTES,
  createEditorAttachments,
  decryptOoxml,
  encryptOoxml,
  isCfbFile,
  isEncryptedOoxml,
  appMenuLabels,
  appMenuTemplate,
  buildPrintableHtml,
  canReadAttachment,
  rememberUserFiles,
  viewHasFile,
  configuredDefaultSaveDir,
  uniquePathIn,
  contextMenuLabels,
  installContextMenu,
  installNavigationGuard,
  isHeadlessMode,
  setHiddenExport,
  listScreenSources,
  captureScreenSource,
  printHtmlToPdf,
  safeExternalUrl,
  showOpenDialogWithMemory,
  assertModernSaveTarget,
  MAX_LEGACY_INPUT_BYTES,
  showSaveDialogWithMemory,
  helpMenuTemplate,
  viewMenuTemplate,
  windowMenuTemplate,
  settingsMenuItem,
  installRendererProtocol,
  registerRendererScheme,
  rendererUrl,
  observeStandaloneUserFiles,
  isHiddenExport,
} from '@genoffice/electron-utils'
import type { UserSaveHook } from '@genoffice/electron-utils/editor-policy'
import { paintThemeSurfaceWhileLoading } from '@genoffice/electron-utils/view-background'
import { answerUniworkAiFlagOff } from '@genoffice/electron-utils/uniwork-ai-flag'
import { answerUniworkCloudStatusOff } from '@genoffice/electron-utils/uniwork-cloud-status'
import {
  createI18n,
  getUiLang,
  nativeAttachmentLabels,
  nativeFileLabels,
  type Lang,
  normalizeLang,
  setUiLang,
} from '@genoffice/i18n'
import { ProjectStore } from '@genoffice/project-store'

import {
  aiSettingsFileOf,
  defaultAiSettings,
  refreshUniworkCloudStatus,
  type AiSettings,
  type AiStreamChunk,
  type GenSparkAccountStatus,
} from '@genoffice/ai-provider'
import { saveAiSettingsFile, scrubAiSettingsFile } from '@genoffice/ai-provider/settings-file'
import { decodeCsvBuffer } from '@genoffice/xlsx-gateway/gateway/csv-import'
import type { CsvImportProgress } from '@genoffice/xlsx-gateway/gateway/csv-import'
import { delimitedImportLimit } from './csv-import-limit'
import {
  csvToXlsxBufferForOpen,
  sheetCsvToXlsxBuffer,
} from '@genoffice/xlsx-gateway/gateway/csv-import-xlsx'
import {
  gskLoginInfo,
  hasGskAuth,
  webSearchTool,
  imageSearchTool,
  generateImageTool,
  localMediaRoots,
  isLocalMediaPathAllowed,
} from '@genoffice/ai-search'
import { parseFileToText } from '@genoffice/file-parse'
import { mayHideCells } from '@genoffice/file-parse/xlsx-hidden'
import { resolveSaveRequest } from '../shared/resolve-save-request'
import {
  readArchiveEntriesText,
  readArchiveEntryText,
  saveWorkbookViaSidecar,
} from '@genoffice/xlsx-gateway/gateway/xlsx-package-io'
import { parsePivotDefinition } from '@genoffice/xlsx-gateway/gateway/xlsx-pivot'
import { parseSlicerState } from '@genoffice/xlsx-gateway/gateway/xlsx-slicer'
import { fetchRemoteTable } from './remote-table'
import { queriesFromManifest } from '@genoffice/xlsx-gateway/gateway/xlsx-connections'
import { manifestNamesSchema, readWorkbookRedactionPart } from './workbook-redactions'
import type {
  AttachmentAddResult,
  AttachmentImageResult,
  AttachmentReadResult,
  WorkbookFile,
} from '../shared/desktop-api'
import {
  ATTACHMENT_IMAGE_EXTS,
  aiSettingsInputSchema,
  aiStreamRequestSchema,
  workbookFileSchema,
  workbookFormulaCellsRequestSchema,
  workbookRowOutlineResultSchema,
  workbookFormulaCellsResultSchema,
  workbookFindCellsRequestSchema,
  workbookFindCellsResultSchema,
  workbookRecalcRequestSchema,
  workbookRecalcResultSchema,
  workbookPickSelectionSchema,
  externalLinksRequestSchema,
  externalLinksResultSchema,
  externalLinksUpdateResultSchema,
  externalLinkRevealRequestSchema,
  workbookMediaRequestSchema,
  workbookMediaResultSchema,
  workbookOpenObjectRequestSchema,
  workbookPivotRequestSchema,
  workbookRedactionsRequestSchema,
  workbookRedactionsResultSchema,
  workbookQueriesRequestSchema,
  workbookRefreshRequestSchema,
  workbookRefreshResultSchema,
  workbookQueriesResultSchema,
  localImageRequestSchema,
  localImageResultSchema,
  screenCaptureRequestSchema,
  screenCaptureResultSchema,
  screenSourcesResultSchema,
  workbookPivotDefinitionSchema,
  workbookCreateDocumentRequestSchema,
  workbookExportCsvRequestSchema,
  workbookExportPdfRequestSchema,
  printerInfoSchema,
  workbookRangeRequestSchema,
  workbookFilterRequestSchema,
  workbookFilterResultSchema,
  workbookRangeResultSchema,
  workbookSaveEditsAbortSchema,
  workbookSaveEditsBeginSchema,
  saveEditsChunkArraySchema,
  workbookSaveEditsChunkSchema,
  workbookSaveRequestSchema,
  workbookSlicerStateRequestSchema,
  workbookSlicerStateResultSchema,
  type WorkbookCreateDocumentResult,
  type WorkbookOpenObjectResult,
  type WorkbookSaveRequest,
} from '../shared/desktop-api'
import { IPC_CHANNELS } from '../shared/ipc-channels'
import { sheetsMenuAccelerator, type SheetsMenuShortcut } from '../shared/sheets-shortcuts'
import { createOpenRetryPaths } from './open-retry-paths'
import { fetchAiImage } from './ai-fetch-image'
import { atomicWriteFile } from './atomic-write'
import { atomicCopyFileExclusive } from '@genoffice/electron-utils/atomic-write'
import {
  CLOSE_CANCEL,
  CLOSE_DISCARD,
  CLOSE_SAVE,
  closeGuardDecision,
  closePromptDefault,
  ShutdownLatch,
} from './close-guard'
import { SaveEditsTransferStore } from '../shared/save-edits-transfer'
import { exportPdf, printWorkbook } from './pdf-export'
import { recoveryCopyInfo } from './recovery-copy'
import {
  allowsAutomaticWorkbookRecovery,
  clearRecoveryFile,
  writeRecoveryFile,
} from './recovery-policy'
import {
  setSystemShortDate,
  shortDatePatternForSystemLocale,
} from '@genoffice/xlsx-gateway/shared/short-date'
import {
  cleanupExpiredPastedFiles,
  cleanupImportTempDirectory,
  cleanupSessionResources,
  createSaveDirectory,
} from './temp-files'
import { WorkbookPasswordError, XlsxSidecarClient } from './xlsx-sidecar-client'
import { sessionAfterRename, withoutUnsavedNew } from './session-rename'

/**
 * Sheets main-process logic as an embeddable module: no top-level lifecycle.
 * Standalone mode (apps/sheets entry) calls startSheetsStandalone(); the
 * unified shell calls configureSheetsRuntime() + createSheetsWindow() and
 * owns the app lifecycle. AI IPC is registered separately so the shell can
 * substitute its single unified handler set (same channel names as docs).
 */

const tMain = createI18n({
  zh: {
    ...nativeAttachmentLabels.zh,
    ...nativeFileLabels.zh,
    filterSpreadsheets: '电子表格',
    filterXlsx: 'Excel 工作簿',
    filterXlsm: 'Excel 启用宏的工作簿',
    dlgAddAttachment: '添加附件',
    filterSupported: '支持的文件',
    filterAll: '所有文件',
    errImageNoText: '图片附件不提供文本,已作为图像随用户消息发送,直接看图即可',
    errNotImage: '不是支持的图片类型',
    errImgAbsPath: '图片路径必须是绝对路径。',
    errImgNotFound: '找不到图片文件: {path}',
    errImgTooLarge20: '图片超过 20MB,不支持插入。',
    errImgBadType: '该文件不是 PNG/JPEG/GIF 图片。',
    errDiskChanged: '工作簿在打开后被磁盘上的改动覆盖——请改用另存为。',
    autosaveDiskNewer: '注意：此恢复副本保存后，磁盘上的文件又被修改过。恢复将替换这些较新的更改。',
    autosaveFoundBody:
      '上次会话有未保存的更改。要恢复自动保存的版本吗?恢复后,保存将直接覆盖原文件。',
    menuOpenWorkbook: '打开工作簿…',
    menuExportPdf: '导出 PDF…',
    menuQuit: '退出',
    closeUnsavedMsg: '有 {count} 处未保存的修改',
    closeUnsavedDetail: '不保存直接关闭,这些修改将丢失。',
    csvSaveAsNotice: 'CSV 格式不保留样式等格式修改——另存为 .xlsx 可保留全部内容。',
    menuExportCsv: '导出 CSV…',
    filterCsv: 'CSV (逗号分隔)',
    csvFormulaLossMsg: '当前工作表包含公式,CSV 格式无法保留。',
    csvFormulaLossDetail: 'CSV 只保留纯文本值——公式会被替换为当前计算结果,格式也会丢失。',
    csvKeepXlsxBtn: '另存为 .xlsx',
    csvContinueBtn: '继续保存为 CSV',
    csvActiveSheetOnlyNotice: 'CSV 文件只包含一张工作表——只会导出当前工作表“{name}”。',
    csvKeepFormatMsg: '继续以 CSV 格式保存吗?',
    csvKeepFormatDetail:
      'CSV 只保留单张工作表的纯文本值——公式、格式和其他工作表不会存入 .csv 文件。',
  },
  // en and vi are ours (UniWork wording); the other locales keep upstream's wording.
  en: {
    ...nativeAttachmentLabels.en,
    ...nativeFileLabels.en,
    filterSpreadsheets: 'Spreadsheets',
    filterXlsx: 'Excel Workbooks',
    filterXlsm: 'Excel Macro-Enabled Workbooks',
    dlgAddAttachment: 'Add Attachments',
    filterSupported: 'Supported Files',
    filterAll: 'All Files',
    errImageNoText: 'Image attachments have no text; the image is sent along with the user message',
    errNotImage: 'not a supported image type',
    errImgAbsPath: 'Image path must be absolute.',
    errImgNotFound: 'Image file not found: {path}',
    errImgTooLarge20: 'Image exceeds 20MB and cannot be inserted.',
    errImgBadType: 'The file is not a PNG/JPEG/GIF image.',
    errDiskChanged: 'The workbook changed on disk after it was opened — use Save As instead.',
    autosaveDiskNewer:
      'Note: the file on disk is as new as or newer than this recovery copy. Saving after a restore replaces those changes.',
    autosaveFoundBody:
      'There are unsaved changes from your last session. Restore the autosaved version? Saving after a restore overwrites the original file.',
    menuOpenWorkbook: 'Open Workbook…',
    menuExportPdf: 'Export PDF…',
    menuQuit: 'Quit',
    closeUnsavedMsg: '{count} unsaved change(s)',
    closeUnsavedDetail: 'Your changes will be lost if you close without saving.',
    csvSaveAsNotice: "CSV files can't keep formatting — saving as .xlsx keeps all your changes.",
    menuExportCsv: 'Export CSV…',
    filterCsv: 'CSV (Comma delimited)',
    csvFormulaLossMsg: 'This sheet contains formulas that CSV cannot keep.',
    csvFormulaLossDetail:
      'CSV keeps plain values only — formulas are flattened to their current results, and formatting is lost.',
    csvKeepXlsxBtn: 'Save as .xlsx',
    csvContinueBtn: 'Continue as CSV',
    csvActiveSheetOnlyNotice:
      'CSV files hold a single sheet — only the active sheet "{name}" will be exported.',
    csvKeepFormatMsg: 'Keep saving in CSV format?',
    csvKeepFormatDetail:
      'CSV keeps plain values of a single sheet only — formulas, formatting, and any additional sheets are not saved to the .csv file.',
  },
  hu: {
    ...nativeAttachmentLabels.hu,
    ...nativeFileLabels.hu,
    filterSpreadsheets: 'Táblázatok',
    filterXlsx: 'Excel-munkafüzetek',
    filterXlsm: 'Makróbarát Excel-munkafüzetek',
    dlgAddAttachment: 'Mellékletek hozzáadása',
    filterSupported: 'Támogatott fájlok',
    filterAll: 'Minden fájl',
    errUnsupportedExt: 'Nem támogatott fájltípus: .{ext}',
    errTooLarge: 'túllépi a megengedett {mb} MB-os korlátot',
    errParseFailed: 'Nem sikerült feldolgozni a fájlt',
    errImageNoText:
      'A képmellékletek nem tartalmaznak szöveget; a kép a felhasználó üzenetével együtt lesz elküldve',
    errNotImage: 'nem támogatott képtípus',
    errImgAbsPath: 'A kép elérési útjának abszolútnak kell lennie.',
    errImgNotFound: 'A képfájl nem található: {path}',
    errImgTooLarge20: 'A kép túllépi a 20 MB-os korlátot, ezért nem szúrható be.',
    errImgBadType: 'A fájl nem PNG/JPEG/GIF kép.',
    errDiskChanged:
      'A munkafüzet a megnyitása után megváltozott a lemezen — ehelyett használd a Mentés másként parancsot.',
    autosaveDiskNewer:
      'Megjegyzés: a lemezen lévő fájlt a helyreállítási másolat mentése után módosították. A helyreállítás utáni mentés felülírja ezeket az újabb módosításokat.',
    autosaveFoundBody:
      'Az előző munkamenetből elmentetlen módosítások maradtak. Visszaállítod az automatikusan mentett verziót? A visszaállítás utáni mentés felülírja az eredeti fájlt.',
    menuOpenWorkbook: 'Munkafüzet megnyitása…',
    menuExportPdf: 'PDF exportálása…',
    menuQuit: 'Kilépés',
    closeUnsavedMsg: '{count} elmentetlen módosítás',
    closeUnsavedDetail: 'Ha mentés nélkül zárod be, a módosítások elvesznek.',
    btnDontSave: 'Mentés nélkül',
    csvSaveAsNotice:
      'A CSV-fájlok nem őrzik meg a formázást — .xlsx formátumban mentve minden módosításod megmarad.',
    menuExportCsv: 'CSV exportálása…',
    filterCsv: 'CSV (vesszővel tagolt)',
    csvFormulaLossMsg:
      'Ez a munkalap olyan képleteket tartalmaz, amelyeket a CSV nem tud megtartani.',
    csvFormulaLossDetail:
      'A CSV csak a sima értékeket őrzi meg — a képletek az aktuális eredményükre egyszerűsödnek, és a formázás elvész.',
    csvKeepXlsxBtn: 'Mentés .xlsx formátumban',
    csvContinueBtn: 'Folytatás CSV formátumban',
    csvActiveSheetOnlyNotice:
      'A CSV-fájlok egyetlen munkalapot tárolnak — csak az aktív munkalap („{name}”) lesz exportálva.',
    csvKeepFormatMsg: 'Folytatod a mentést CSV formátumban?',
    csvKeepFormatDetail:
      'A CSV csak egyetlen munkalap sima értékeit tartja meg — a képletek, a formázás és az esetleges további munkalapok nem kerülnek elmentésre a .csv fájlba.',
  },
  vi: {
    ...nativeAttachmentLabels.vi,
    ...nativeFileLabels.vi,
    filterSpreadsheets: 'Bảng tính',
    filterXlsx: 'Sổ làm việc Excel',
    filterXlsm: 'Sổ làm việc Excel hỗ trợ Macro',
    dlgAddAttachment: 'Thêm tệp đính kèm',
    filterSupported: 'Các tệp được hỗ trợ',
    filterAll: 'Tất cả các tệp',
    errImageNoText:
      'Tệp đính kèm hình ảnh không có văn bản; hình ảnh được gửi cùng với tin nhắn của người dùng',
    errNotImage: 'loại hình ảnh không được hỗ trợ',
    errImgAbsPath: 'Đường dẫn hình ảnh phải là đường dẫn tuyệt đối.',
    errImgNotFound: 'Không tìm thấy tệp hình ảnh: {path}',
    errImgTooLarge20: 'Hình ảnh vượt quá 20MB và không thể chèn.',
    errImgBadType: 'Tệp không phải là hình ảnh PNG/JPEG/GIF.',
    errDiskChanged: 'Sổ làm việc đã thay đổi trên đĩa sau khi mở — hãy sử dụng Lưu dưới dạng.',
    autosaveDiskNewer:
      'Lưu ý: tệp gốc có thời điểm sửa bằng hoặc mới hơn bản khôi phục này. Lưu sau khi khôi phục sẽ thay thế các thay đổi trên tệp gốc.',
    autosaveFoundBody:
      'Có những thay đổi chưa được lưu từ phiên làm việc trước của bạn. Khôi phục phiên bản đã lưu tự động? Việc lưu sau khi khôi phục sẽ ghi đè lên tệp gốc.',
    menuOpenWorkbook: 'Mở sổ làm việc…',
    menuExportPdf: 'Xuất PDF…',
    menuQuit: 'Thoát',
    closeUnsavedMsg: '{count} thay đổi chưa lưu',
    closeUnsavedDetail: 'Các thay đổi của bạn sẽ bị mất nếu bạn đóng mà không lưu.',
    csvSaveAsNotice:
      'Tệp CSV không thể giữ lại định dạng — lưu dưới dạng .xlsx sẽ giữ lại tất cả các thay đổi của bạn.',
    menuExportCsv: 'Xuất CSV…',
    filterCsv: 'CSV (Phân tách bằng dấu phẩy)',
    csvFormulaLossMsg: 'Trang tính này chứa các công thức mà định dạng CSV không thể lưu giữ.',
    csvFormulaLossDetail:
      'CSV chỉ giữ các giá trị thuần — các công thức được làm phẳng thành kết quả hiện tại của chúng và định dạng sẽ bị mất.',
    csvKeepXlsxBtn: 'Lưu dưới dạng .xlsx',
    csvContinueBtn: 'Tiếp tục dưới dạng CSV',
    csvActiveSheetOnlyNotice:
      'Tệp CSV chỉ chứa một trang tính duy nhất — chỉ trang tính đang hoạt động "{name}" sẽ được xuất.',
    csvKeepFormatMsg: 'Tiếp tục lưu ở định dạng CSV?',
    csvKeepFormatDetail:
      'CSV chỉ giữ các giá trị thuần của một trang tính duy nhất — các công thức, định dạng và mọi trang tính bổ sung sẽ không được lưu vào tệp .csv.',
  },
  ja: {
    ...nativeAttachmentLabels.ja,
    ...nativeFileLabels.ja,
    filterSpreadsheets: 'スプレッドシート',
    filterXlsx: 'Excel ブック',
    filterXlsm: 'Excel マクロ有効ブック',
    dlgAddAttachment: '添付ファイルを追加',
    filterSupported: 'サポートされているファイル',
    filterAll: 'すべてのファイル',
    errImageNoText:
      '画像添付にはテキストがありません。画像はユーザー メッセージと一緒に送信されるため、そのまま画像をご確認ください',
    errNotImage: 'サポートされていない画像形式です',
    errImgAbsPath: '画像パスは絶対パスで指定してください。',
    errImgNotFound: '画像ファイルが見つかりません: {path}',
    errImgTooLarge20: '画像が 20MB を超えているため挿入できません。',
    errImgBadType: 'このファイルは PNG/JPEG/GIF 画像ではありません。',
    errDiskChanged:
      'ブックを開いた後にディスク上で変更されています — 名前を付けて保存を使用してください。',
    autosaveDiskNewer:
      '注意: この回復コピーの保存後にディスク上のファイルが変更されています。復元するとその新しい変更は置き換えられます。',
    autosaveFoundBody:
      '前回のセッションに未保存の変更があります。自動保存版を復元しますか?復元後に保存すると、元のファイルは上書きされます。',
    menuOpenWorkbook: 'ブックを開く…',
    menuExportPdf: 'PDF をエクスポート…',
    menuQuit: '終了',
    menuRedo: 'やり直し',
    closeUnsavedMsg: '未保存の変更が {count} 件あります',
    closeUnsavedDetail: '保存せずに閉じると、これらの変更は失われます。',
    csvSaveAsNotice:
      'CSV 形式は書式を保持できません。.xlsx として保存すると変更をすべて保持できます。',
    menuExportCsv: 'CSV をエクスポート…',
    filterCsv: 'CSV (コンマ区切り)',
    csvFormulaLossMsg: 'このシートには CSV 形式では保持できない数式が含まれています。',
    csvFormulaLossDetail:
      'CSV は値のみを保持します。数式は現在の計算結果に置き換えられ、書式も失われます。',
    csvKeepXlsxBtn: '.xlsx として保存',
    csvContinueBtn: 'CSV のまま保存',
    csvActiveSheetOnlyNotice:
      'CSV ファイルには 1 枚のシートしか含められません — アクティブなシート「{name}」のみがエクスポートされます。',
    csvKeepFormatMsg: 'CSV 形式のまま保存しますか?',
    csvKeepFormatDetail:
      'CSV は 1 枚のシートの値のみを保持します。数式、書式、追加のシートは .csv ファイルには保存されません。',
  },
  ko: {
    ...nativeAttachmentLabels.ko,
    ...nativeFileLabels.ko,
    filterSpreadsheets: '스프레드시트',
    filterXlsx: 'Excel 통합 문서',
    filterXlsm: 'Excel 매크로 사용 통합 문서',
    dlgAddAttachment: '첨부 파일 추가',
    filterSupported: '지원되는 파일',
    filterAll: '모든 파일',
    errParseFailed: '파일을 구문 분석하지 못했습니다',
    errImageNoText:
      '이미지 첨부에는 텍스트가 없습니다. 이미지는 사용자 메시지와 함께 전송되므로 이미지를 직접 확인하세요',
    errNotImage: '지원되는 이미지 형식이 아닙니다',
    errImgAbsPath: '이미지 경로는 절대 경로여야 합니다.',
    errImgNotFound: '이미지 파일을 찾을 수 없습니다: {path}',
    errImgTooLarge20: '이미지가 20MB를 초과하여 삽입할 수 없습니다.',
    errImgBadType: '이 파일은 PNG/JPEG/GIF 이미지가 아닙니다.',
    errDiskChanged:
      '통합 문서가 열린 후 디스크에서 변경되었습니다. 다른 이름으로 저장을 사용하세요.',
    autosaveDiskNewer:
      '참고: 이 복구 사본이 저장된 후 디스크의 파일이 수정되었습니다. 복원하면 그 최신 변경 내용이 대체됩니다.',
    autosaveFoundBody:
      '마지막 세션에 저장되지 않은 변경 내용이 있습니다. 자동 저장 버전을 복원할까요? 복원 후 저장하면 원본 파일을 덮어씁니다.',
    menuOpenWorkbook: '통합 문서 열기…',
    menuExportPdf: 'PDF 내보내기…',
    menuQuit: '끝내기',
    closeUnsavedMsg: '저장하지 않은 변경이 {count}건 있습니다',
    closeUnsavedDetail: '저장하지 않고 닫으면 변경 내용이 손실됩니다.',
    csvSaveAsNotice:
      'CSV 형식은 서식을 저장할 수 없습니다. .xlsx로 저장하면 모든 변경 내용이 유지됩니다.',
    menuExportCsv: 'CSV 내보내기…',
    filterCsv: 'CSV (쉼표로 분리)',
    csvFormulaLossMsg: '현재 시트에 CSV 형식이 유지할 수 없는 수식이 포함되어 있습니다.',
    csvFormulaLossDetail:
      'CSV는 값만 유지합니다 — 수식은 현재 계산 결과로 바뀌고 서식은 손실됩니다.',
    csvKeepXlsxBtn: '.xlsx로 저장',
    csvContinueBtn: 'CSV로 계속 저장',
    csvActiveSheetOnlyNotice:
      'CSV 파일에는 시트 하나만 포함됩니다 — 활성 시트 "{name}"만 내보냅니다.',
    csvKeepFormatMsg: 'CSV 형식으로 계속 저장하시겠습니까?',
    csvKeepFormatDetail:
      'CSV는 시트 하나의 값만 유지합니다 — 수식, 서식, 추가 시트는 .csv 파일에 저장되지 않습니다.',
  },
  fr: {
    ...nativeAttachmentLabels.fr,
    ...nativeFileLabels.fr,
    filterSpreadsheets: 'Feuilles de calcul',
    filterXlsx: 'Classeurs Excel',
    filterXlsm: 'Classeurs Excel prenant en charge les macros',
    dlgAddAttachment: 'Ajouter des pièces jointes',
    filterSupported: 'Fichiers pris en charge',
    filterAll: 'Tous les fichiers',
    errUnsupportedExt: 'Les fichiers .{ext} ne sont pas pris en charge',
    errUnreadable: 'illisible',
    errFileTooLarge: 'Le fichier dépasse la taille limite',
    errImageNoText:
      "Les images jointes n'ont pas de texte ; l'image est envoyée avec le message de l'utilisateur",
    errNotImage: "type d'image non pris en charge",
    errImgAbsPath: "Le chemin de l'image doit être absolu.",
    errImgNotFound: 'Fichier image introuvable : {path}',
    errImgTooLarge20: "L'image dépasse 20 Mo et ne peut pas être insérée.",
    errImgBadType: "Ce fichier n'est pas une image PNG/JPEG/GIF.",
    errDiskChanged:
      'Le classeur a été modifié sur le disque après son ouverture — utilisez Enregistrer sous.',
    autosaveDiskNewer:
      'Remarque : le fichier sur le disque a été modifié après l’enregistrement de cette copie de récupération. La restauration remplacera ces modifications plus récentes.',
    autosaveFoundBody:
      "Des modifications non enregistrées existent. Restaurer la version auto-enregistrée ? Après restauration, l'enregistrement remplacera le fichier d'origine.",
    menuOpenWorkbook: 'Ouvrir un classeur…',
    menuExportPdf: 'Exporter en PDF…',
    menuQuit: 'Quitter',
    closeUnsavedMsg: '{count} modification(s) non enregistrée(s)',
    closeUnsavedDetail: 'Vos modifications seront perdues si vous fermez sans enregistrer.',
    csvSaveAsNotice:
      'Le format CSV ne conserve pas la mise en forme — enregistrez en .xlsx pour conserver toutes vos modifications.',
    menuExportCsv: 'Exporter en CSV…',
    filterCsv: 'CSV (délimité par des virgules)',
    csvFormulaLossMsg:
      'Cette feuille contient des formules que le format CSV ne peut pas conserver.',
    csvFormulaLossDetail:
      'Le CSV ne conserve que les valeurs — les formules sont remplacées par leur résultat actuel et la mise en forme est perdue.',
    csvKeepXlsxBtn: 'Enregistrer en .xlsx',
    csvContinueBtn: 'Continuer en CSV',
    csvActiveSheetOnlyNotice:
      "Les fichiers CSV ne contiennent qu'une seule feuille — seule la feuille active « {name} » sera exportée.",
    csvKeepFormatMsg: 'Continuer à enregistrer au format CSV ?',
    csvKeepFormatDetail:
      "Le CSV ne conserve que les valeurs d'une seule feuille — les formules, la mise en forme et les feuilles supplémentaires ne sont pas enregistrées dans le fichier .csv.",
  },
  de: {
    ...nativeAttachmentLabels.de,
    ...nativeFileLabels.de,
    filterSpreadsheets: 'Tabellenkalkulationen',
    filterXlsx: 'Excel-Arbeitsmappen',
    filterXlsm: 'Excel-Arbeitsmappen mit Makros',
    dlgAddAttachment: 'Anlagen hinzufügen',
    filterSupported: 'Unterstützte Dateien',
    filterAll: 'Alle Dateien',
    errFileTooLarge: 'Datei überschreitet die Größenbeschränkung',
    errImageNoText:
      'Bildanlagen enthalten keinen Text; das Bild wird zusammen mit der Benutzernachricht gesendet',
    errNotImage: 'kein unterstützter Bildtyp',
    errImgAbsPath: 'Der Bildpfad muss absolut sein.',
    errImgNotFound: 'Bilddatei nicht gefunden: {path}',
    errImgTooLarge20: 'Das Bild überschreitet 20 MB und kann nicht eingefügt werden.',
    errImgBadType: 'Die Datei ist kein PNG/JPEG/GIF-Bild.',
    errDiskChanged:
      'Die Arbeitsmappe wurde nach dem Öffnen auf dem Datenträger geändert — verwenden Sie stattdessen „Speichern unter“.',
    autosaveDiskNewer:
      'Hinweis: Die Datei auf dem Datenträger wurde nach dem Speichern dieser Wiederherstellungskopie geändert. Beim Wiederherstellen werden diese neueren Änderungen ersetzt.',
    autosaveFoundBody:
      'Es gibt ungespeicherte Änderungen. Automatisch gespeicherte Version wiederherstellen? Nach der Wiederherstellung überschreibt Speichern die Originaldatei.',
    menuOpenWorkbook: 'Arbeitsmappe öffnen…',
    menuExportPdf: 'PDF exportieren…',
    menuQuit: 'Beenden',
    closeUnsavedMsg: '{count} nicht gespeicherte Änderung(en)',
    closeUnsavedDetail: 'Ihre Änderungen gehen verloren, wenn Sie ohne Speichern schließen.',
    csvSaveAsNotice:
      'CSV-Dateien können keine Formatierung speichern – als .xlsx speichern, um alle Änderungen zu behalten.',
    menuExportCsv: 'CSV exportieren…',
    filterCsv: 'CSV (Trennzeichen-getrennt)',
    csvFormulaLossMsg: 'Dieses Blatt enthält Formeln, die das CSV-Format nicht speichern kann.',
    csvFormulaLossDetail:
      'CSV speichert nur reine Werte – Formeln werden durch ihre aktuellen Ergebnisse ersetzt, und die Formatierung geht verloren.',
    csvKeepXlsxBtn: 'Als .xlsx speichern',
    csvContinueBtn: 'Als CSV fortfahren',
    csvActiveSheetOnlyNotice:
      'CSV-Dateien enthalten nur ein Blatt – nur das aktive Blatt „{name}“ wird exportiert.',
    csvKeepFormatMsg: 'Weiter im CSV-Format speichern?',
    csvKeepFormatDetail:
      'CSV speichert nur die Werte eines einzelnen Blatts – Formeln, Formatierungen und weitere Blätter werden nicht in der .csv-Datei gespeichert.',
  },
  es: {
    ...nativeAttachmentLabels.es,
    ...nativeFileLabels.es,
    filterSpreadsheets: 'Hojas de cálculo',
    filterXlsx: 'Libros de Excel',
    filterXlsm: 'Libros de Excel habilitados para macros',
    dlgAddAttachment: 'Agregar datos adjuntos',
    filterSupported: 'Archivos compatibles',
    filterAll: 'Todos los archivos',
    errUnsupportedExt: 'Los archivos .{ext} no son compatibles',
    errFileTooLarge: 'El archivo supera el límite de tamaño',
    errImageNoText:
      'Las imágenes adjuntas no tienen texto; la imagen se envía junto con el mensaje del usuario',
    errNotImage: 'no es un tipo de imagen compatible',
    errImgAbsPath: 'La ruta de la imagen debe ser absoluta.',
    errImgNotFound: 'No se encontró el archivo de imagen: {path}',
    errImgTooLarge20: 'La imagen supera los 20 MB y no se puede insertar.',
    errImgBadType: 'El archivo no es una imagen PNG/JPEG/GIF.',
    errDiskChanged: 'El libro cambió en el disco después de abrirse; usa Guardar como en su lugar.',
    autosaveDiskNewer:
      'Nota: el archivo en disco se modificó después de guardar esta copia de recuperación. Restaurar reemplazará esos cambios más recientes.',
    autosaveFoundBody:
      'Hay cambios sin guardar de la última sesión. ¿Restaurar la versión autoguardada? Tras restaurar, guardar sobrescribirá el archivo original.',
    menuOpenWorkbook: 'Abrir libro…',
    menuExportPdf: 'Exportar a PDF…',
    menuQuit: 'Salir',
    closeUnsavedMsg: '{count} cambio(s) sin guardar',
    closeUnsavedDetail: 'Los cambios se perderán si cierras sin guardar.',
    csvSaveAsNotice:
      'El formato CSV no conserva el formato: guarda como .xlsx para conservar todos tus cambios.',
    menuExportCsv: 'Exportar a CSV…',
    filterCsv: 'CSV (delimitado por comas)',
    csvFormulaLossMsg: 'Esta hoja contiene fórmulas que el formato CSV no puede conservar.',
    csvFormulaLossDetail:
      'El CSV solo conserva valores: las fórmulas se sustituyen por sus resultados actuales y el formato se pierde.',
    csvKeepXlsxBtn: 'Guardar como .xlsx',
    csvContinueBtn: 'Continuar como CSV',
    csvActiveSheetOnlyNotice:
      'Los archivos CSV solo contienen una hoja: solo se exportará la hoja activa «{name}».',
    csvKeepFormatMsg: '¿Seguir guardando en formato CSV?',
    csvKeepFormatDetail:
      'CSV solo conserva los valores de una única hoja: las fórmulas, el formato y las hojas adicionales no se guardan en el archivo .csv.',
  },
  th: {
    ...nativeAttachmentLabels.th,
    ...nativeFileLabels.th,
    filterSpreadsheets: 'สเปรดชีต',
    filterXlsx: 'เวิร์กบุ๊ก Excel',
    filterXlsm: 'เวิร์กบุ๊ก Excel ที่เปิดใช้งานแมโคร',
    dlgAddAttachment: 'เพิ่มสิ่งที่แนบ',
    filterSupported: 'ไฟล์ที่รองรับ',
    filterAll: 'ไฟล์ทั้งหมด',
    errUnsupportedExt: 'ไม่รองรับไฟล์ชนิด .{ext}',
    errUnreadable: 'อ่านไม่ได้',
    errFileTooLarge: 'ไฟล์มีขนาดเกินขีดจำกัด',
    errImageNoText:
      'รูปภาพแนบไม่มีข้อความ รูปภาพจะถูกส่งไปพร้อมข้อความของผู้ใช้ ให้ดูที่รูปภาพโดยตรง',
    errNotImage: 'ไม่ใช่ชนิดรูปภาพที่รองรับ',
    errImgAbsPath: 'เส้นทางรูปภาพต้องเป็นเส้นทางแบบสัมบูรณ์',
    errImgNotFound: 'ไม่พบไฟล์รูปภาพ: {path}',
    errImgTooLarge20: 'รูปภาพเกิน 20MB ไม่สามารถแทรกได้',
    errImgBadType: 'ไฟล์นี้ไม่ใช่รูปภาพ PNG/JPEG/GIF',
    errDiskChanged: 'เวิร์กบุ๊กถูกเปลี่ยนแปลงบนดิสก์หลังจากเปิด — โปรดใช้บันทึกเป็นแทน',
    autosaveDiskNewer:
      'หมายเหตุ: ไฟล์บนดิสก์ถูกแก้ไขหลังจากบันทึกสำเนากู้คืนนี้ การกู้คืนจะแทนที่การเปลี่ยนแปลงที่ใหม่กว่าเหล่านั้น',
    autosaveFoundBody:
      'มีการเปลี่ยนแปลงที่ยังไม่ได้บันทึกจากครั้งก่อน ต้องการกู้คืนหรือไม่? หลังกู้คืน การบันทึกจะเขียนทับไฟล์ต้นฉบับ',
    menuOpenWorkbook: 'เปิดเวิร์กบุ๊ก…',
    menuExportPdf: 'ส่งออก PDF…',
    menuQuit: 'ออก',
    closeUnsavedMsg: 'มีการเปลี่ยนแปลงที่ยังไม่ได้บันทึก {count} รายการ',
    closeUnsavedDetail: 'หากปิดโดยไม่บันทึก การเปลี่ยนแปลงเหล่านี้จะหายไป',
    csvSaveAsNotice:
      'ไฟล์ CSV ไม่สามารถเก็บการจัดรูปแบบได้ — บันทึกเป็น .xlsx เพื่อเก็บการเปลี่ยนแปลงทั้งหมดของคุณ',
    menuExportCsv: 'ส่งออก CSV…',
    filterCsv: 'CSV (คั่นด้วยเครื่องหมายจุลภาค)',
    csvFormulaLossMsg: 'ชีตนี้มีสูตรที่รูปแบบ CSV เก็บไว้ไม่ได้',
    csvFormulaLossDetail:
      'CSV เก็บเฉพาะค่าเท่านั้น — สูตรจะถูกแทนที่ด้วยผลลัพธ์ปัจจุบัน และการจัดรูปแบบจะหายไป',
    csvKeepXlsxBtn: 'บันทึกเป็น .xlsx',
    csvContinueBtn: 'บันทึกเป็น CSV ต่อไป',
    csvActiveSheetOnlyNotice:
      'ไฟล์ CSV มีได้เพียงชีตเดียว — จะส่งออกเฉพาะชีตที่ใช้งานอยู่ “{name}” เท่านั้น',
    csvKeepFormatMsg: 'บันทึกเป็นรูปแบบ CSV ต่อไปหรือไม่',
    csvKeepFormatDetail:
      'CSV เก็บเฉพาะค่าของชีตเดียวเท่านั้น — สูตร การจัดรูปแบบ และชีตอื่น ๆ จะไม่ถูกบันทึกลงในไฟล์ .csv',
  },
  id: {
    ...nativeAttachmentLabels.id,
    ...nativeFileLabels.id,
    filterSpreadsheets: 'Lembar bentang',
    filterXlsx: 'Buku kerja Excel',
    filterXlsm: 'Buku kerja Excel dengan makro aktif',
    dlgAddAttachment: 'Tambahkan lampiran',
    filterSupported: 'File yang didukung',
    filterAll: 'Semua file',
    errUnsupportedExt: 'File .{ext} tidak didukung',
    errImageNoText: 'Lampiran gambar tidak memiliki teks; gambar dikirim bersama pesan pengguna',
    errNotImage: 'bukan jenis gambar yang didukung',
    errImgAbsPath: 'Jalur gambar harus berupa jalur absolut.',
    errImgNotFound: 'File gambar tidak ditemukan: {path}',
    errImgTooLarge20: 'Gambar melebihi 20MB dan tidak dapat disisipkan.',
    errImgBadType: 'File ini bukan gambar PNG/JPEG/GIF.',
    errDiskChanged: 'Buku kerja berubah di disk setelah dibuka — gunakan Simpan Sebagai.',
    autosaveDiskNewer:
      'Catatan: file di disk diubah setelah salinan pemulihan ini disimpan. Memulihkan akan menggantikan perubahan yang lebih baru tersebut.',
    autosaveFoundBody:
      'Ada perubahan yang belum disimpan dari sesi terakhir. Pulihkan versi tersimpan otomatis? Setelah dipulihkan, menyimpan akan menimpa file asli.',
    menuOpenWorkbook: 'Buka Buku Kerja…',
    menuExportPdf: 'Ekspor PDF…',
    menuQuit: 'Keluar',
    closeUnsavedMsg: '{count} perubahan belum disimpan',
    closeUnsavedDetail: 'Perubahan Anda akan hilang jika menutup tanpa menyimpan.',
    csvSaveAsNotice:
      'File CSV tidak dapat menyimpan pemformatan — simpan sebagai .xlsx untuk mempertahankan semua perubahan Anda.',
    menuExportCsv: 'Ekspor CSV…',
    filterCsv: 'CSV (dipisahkan koma)',
    csvFormulaLossMsg: 'Lembar ini berisi rumus yang tidak dapat disimpan dalam format CSV.',
    csvFormulaLossDetail:
      'CSV hanya menyimpan nilai — rumus diganti dengan hasil saat ini, dan pemformatan akan hilang.',
    csvKeepXlsxBtn: 'Simpan sebagai .xlsx',
    csvContinueBtn: 'Lanjutkan sebagai CSV',
    csvActiveSheetOnlyNotice:
      'File CSV hanya memuat satu lembar — hanya lembar aktif “{name}” yang akan diekspor.',
    csvKeepFormatMsg: 'Terus menyimpan dalam format CSV?',
    csvKeepFormatDetail:
      'CSV hanya menyimpan nilai dari satu lembar — rumus, pemformatan, dan lembar tambahan tidak disimpan ke file .csv.',
  },
  ru: {
    ...nativeAttachmentLabels.ru,
    ...nativeFileLabels.ru,
    filterSpreadsheets: 'Электронные таблицы',
    filterXlsx: 'Книги Excel',
    filterXlsm: 'Книги Excel с поддержкой макросов',
    dlgAddAttachment: 'Добавить вложения',
    filterSupported: 'Поддерживаемые файлы',
    filterAll: 'Все файлы',
    errUnsupportedExt: 'Файлы .{ext} не поддерживаются',
    errUnreadable: 'не удаётся прочитать',
    errFileTooLarge: 'Файл превышает предельный размер',
    errImageNoText:
      'Вложенные изображения не содержат текста; изображение отправляется вместе с сообщением пользователя',
    errNotImage: 'неподдерживаемый тип изображения',
    errImgAbsPath: 'Путь к изображению должен быть абсолютным.',
    errImgNotFound: 'Файл изображения не найден: {path}',
    errImgTooLarge20: 'Изображение превышает 20 МБ и не может быть вставлено.',
    errImgBadType: 'Этот файл не является изображением PNG/JPEG/GIF.',
    errDiskChanged: 'Книга была изменена на диске после открытия — используйте «Сохранить как».',
    autosaveDiskNewer:
      'Внимание: файл на диске был изменён после сохранения этой копии восстановления. Восстановление заменит эти более новые изменения.',
    autosaveFoundBody:
      'Есть несохранённые изменения из прошлого сеанса. Восстановить автосохранённую версию? После восстановления сохранение перезапишет исходный файл.',
    menuOpenWorkbook: 'Открыть книгу…',
    menuExportPdf: 'Экспорт в PDF…',
    menuQuit: 'Выход',
    closeUnsavedMsg: 'Несохранённых изменений: {count}',
    closeUnsavedDetail: 'Если закрыть без сохранения, эти изменения будут потеряны.',
    csvSaveAsNotice:
      'Формат CSV не сохраняет форматирование — сохраните в .xlsx, чтобы не потерять изменения.',
    menuExportCsv: 'Экспорт в CSV…',
    filterCsv: 'CSV (разделители — запятые)',
    csvFormulaLossMsg: 'Этот лист содержит формулы, которые формат CSV не сохраняет.',
    csvFormulaLossDetail:
      'CSV сохраняет только значения — формулы заменяются текущими результатами, а форматирование теряется.',
    csvKeepXlsxBtn: 'Сохранить как .xlsx',
    csvContinueBtn: 'Продолжить в CSV',
    csvActiveSheetOnlyNotice:
      'Файлы CSV содержат только один лист — будет экспортирован только активный лист «{name}».',
    csvKeepFormatMsg: 'Продолжить сохранение в формате CSV?',
    csvKeepFormatDetail:
      'CSV сохраняет только значения одного листа — формулы, форматирование и дополнительные листы не сохраняются в файле .csv.',
  },
  ar: {
    ...nativeAttachmentLabels.ar,
    ...nativeFileLabels.ar,
    filterSpreadsheets: 'جداول البيانات',
    filterXlsx: 'مصنفات Excel',
    filterXlsm: 'مصنفات Excel ممكّنة بوحدات الماكرو',
    dlgAddAttachment: 'إضافة مرفقات',
    filterSupported: 'الملفات المدعومة',
    filterAll: 'كل الملفات',
    errTooLarge: 'يتجاوز الحد البالغ {mb} ميغابايت',
    errImageTooLarge: 'الصورة تتجاوز الحد البالغ 5 ميغابايت',
    errUnreadable: 'تعذّرت قراءته',
    errFileTooLarge: 'الملف يتجاوز حد الحجم',
    errImageNoText: 'مرفقات الصور لا تحتوي على نص؛ تُرسل الصورة مع رسالة المستخدم',
    errNotImage: 'نوع صورة غير مدعوم',
    errImgAbsPath: 'يجب أن يكون مسار الصورة مسارًا مطلقًا.',
    errImgNotFound: 'لم يتم العثور على ملف الصورة: {path}',
    errImgTooLarge20: 'الصورة تتجاوز 20 ميغابايت ولا يمكن إدراجها.',
    errImgBadType: 'هذا الملف ليس صورة PNG/JPEG/GIF.',
    errDiskChanged: 'تم تغيير المصنف على القرص بعد فتحه — استخدم «حفظ باسم» بدلاً من ذلك.',
    autosaveDiskNewer:
      'ملاحظة: تم تعديل الملف على القرص بعد حفظ نسخة الاسترداد هذه. ستؤدي الاستعادة إلى استبدال تلك التغييرات الأحدث.',
    autosaveFoundBody:
      'توجد تغييرات غير محفوظة من الجلسة الأخيرة. هل تريد استعادة النسخة المحفوظة تلقائيًا؟ بعد الاستعادة، سيؤدي الحفظ إلى استبدال الملف الأصلي.',
    menuOpenWorkbook: 'فتح مصنف…',
    menuExportPdf: 'تصدير PDF…',
    menuQuit: 'إنهاء',
    closeUnsavedMsg: 'يوجد {count} من التغييرات غير المحفوظة',
    closeUnsavedDetail: 'ستفقد هذه التغييرات إذا أغلقت دون حفظ.',
    csvSaveAsNotice: 'ملفات CSV لا تحتفظ بالتنسيق — احفظ بصيغة ‎.xlsx للاحتفاظ بجميع تغييراتك.',
    menuExportCsv: 'تصدير CSV…',
    filterCsv: 'CSV (محدد بفواصل)',
    csvFormulaLossMsg: 'تحتوي هذه الورقة على صيغ لا يمكن لتنسيق CSV الاحتفاظ بها.',
    csvFormulaLossDetail: 'يحتفظ CSV بالقيم فقط — تُستبدل الصيغ بنتائجها الحالية ويُفقد التنسيق.',
    csvKeepXlsxBtn: 'حفظ بصيغة .xlsx',
    csvContinueBtn: 'المتابعة بتنسيق CSV',
    csvActiveSheetOnlyNotice:
      'ملفات CSV تحتوي على ورقة واحدة فقط — سيتم تصدير الورقة النشطة «{name}» فقط.',
    csvKeepFormatMsg: 'هل تريد متابعة الحفظ بتنسيق CSV؟',
    csvKeepFormatDetail:
      'يحتفظ CSV بقيم ورقة واحدة فقط — لا تُحفظ الصيغ والتنسيق والأوراق الإضافية في ملف .csv.',
  },
  pt: {
    ...nativeAttachmentLabels.pt,
    ...nativeFileLabels.pt,
    filterSpreadsheets: 'Planilhas',
    filterXlsx: 'Pastas de Trabalho do Excel',
    filterXlsm: 'Pastas de Trabalho Habilitadas para Macro do Excel',
    dlgAddAttachment: 'Adicionar Anexos',
    filterSupported: 'Arquivos Compatíveis',
    filterAll: 'Todos os Arquivos',
    errImageNoText:
      'Anexos de imagem não têm texto; a imagem é enviada junto com a mensagem do usuário',
    errNotImage: 'não é um tipo de imagem suportado',
    errImgAbsPath: 'O caminho da imagem deve ser absoluto.',
    errImgNotFound: 'Arquivo de imagem não encontrado: {path}',
    errImgTooLarge20: 'A imagem excede 20MB e não pode ser inserida.',
    errImgBadType: 'O arquivo não é uma imagem PNG/JPEG/GIF.',
    errDiskChanged: 'A pasta de trabalho foi alterada no disco após ser aberta — use Salvar Como.',
    autosaveDiskNewer:
      'Nota: o arquivo no disco foi modificado depois que esta cópia de recuperação foi salva. Restaurar substituirá essas alterações mais recentes.',
    autosaveFoundBody:
      'Há alterações não salvas da sua última sessão. Restaurar a versão salva automaticamente? Após restaurar, salvar sobrescreverá o arquivo original.',
    menuOpenWorkbook: 'Abrir Pasta de Trabalho…',
    menuExportPdf: 'Exportar PDF…',
    menuQuit: 'Sair',
    closeUnsavedMsg: '{count} alteração(ões) não salva(s)',
    closeUnsavedDetail: 'Suas alterações serão perdidas se você fechar sem salvar.',
    csvSaveAsNotice:
      'Arquivos CSV não mantêm a formatação — salve como .xlsx para manter todas as suas alterações.',
    menuExportCsv: 'Exportar CSV…',
    filterCsv: 'CSV (separado por vírgulas)',
    csvFormulaLossMsg: 'Esta planilha contém fórmulas que o formato CSV não pode manter.',
    csvFormulaLossDetail:
      'O CSV mantém apenas valores — as fórmulas são substituídas pelos resultados atuais e a formatação é perdida.',
    csvKeepXlsxBtn: 'Salvar como .xlsx',
    csvContinueBtn: 'Continuar como CSV',
    csvActiveSheetOnlyNotice:
      'Arquivos CSV contêm apenas uma planilha — apenas a planilha ativa “{name}” será exportada.',
    csvKeepFormatMsg: 'Continuar salvando no formato CSV?',
    csvKeepFormatDetail:
      'O CSV mantém apenas os valores de uma única planilha — fórmulas, formatação e planilhas adicionais não são salvas no arquivo .csv.',
  },
  it: {
    ...nativeAttachmentLabels.it,
    ...nativeFileLabels.it,
    filterSpreadsheets: 'Fogli di calcolo',
    filterXlsx: 'Cartelle di lavoro di Excel',
    filterXlsm: 'Cartelle di lavoro di Excel con attivazione macro',
    dlgAddAttachment: 'Aggiungi allegati',
    filterSupported: 'File supportati',
    filterAll: 'Tutti i file',
    errImageNoText:
      "Gli allegati immagine non hanno testo; l'immagine viene inviata insieme al messaggio dell'utente",
    errNotImage: 'tipo di immagine non supportato',
    errImgAbsPath: "Il percorso dell'immagine deve essere assoluto.",
    errImgNotFound: 'File immagine non trovato: {path}',
    errImgTooLarge20: "L'immagine supera i 20 MB e non può essere inserita.",
    errImgBadType: "Il file non è un'immagine PNG/JPEG/GIF.",
    errDiskChanged:
      "La cartella di lavoro è stata modificata sul disco dopo l'apertura — usa Salva con nome.",
    autosaveDiskNewer:
      'Nota: il file su disco è stato modificato dopo il salvataggio di questa copia di ripristino. Il ripristino sostituirà tali modifiche più recenti.',
    autosaveFoundBody:
      "Ci sono modifiche non salvate dall'ultima sessione. Ripristinare la versione salvata automaticamente? Dopo il ripristino, il salvataggio sovrascriverà il file originale.",
    menuOpenWorkbook: 'Apri cartella di lavoro…',
    menuExportPdf: 'Esporta PDF…',
    menuQuit: 'Esci',
    closeUnsavedMsg: '{count} modifica/e non salvata/e',
    closeUnsavedDetail: 'Le modifiche andranno perse se chiudi senza salvare.',
    csvSaveAsNotice:
      'I file CSV non conservano la formattazione: salva come .xlsx per mantenere tutte le modifiche.',
    menuExportCsv: 'Esporta CSV…',
    filterCsv: 'CSV (delimitato da virgole)',
    csvFormulaLossMsg: 'Questo foglio contiene formule che il formato CSV non può conservare.',
    csvFormulaLossDetail:
      'Il CSV conserva solo i valori: le formule vengono sostituite dai risultati attuali e la formattazione viene persa.',
    csvKeepXlsxBtn: 'Salva come .xlsx',
    csvContinueBtn: 'Continua come CSV',
    csvActiveSheetOnlyNotice:
      'I file CSV contengono un solo foglio: verrà esportato solo il foglio attivo “{name}”.',
    csvKeepFormatMsg: 'Continuare a salvare in formato CSV?',
    csvKeepFormatDetail:
      'Il CSV conserva solo i valori di un singolo foglio: formule, formattazione e fogli aggiuntivi non vengono salvati nel file .csv.',
  },
  pl: {
    ...nativeAttachmentLabels.pl,
    ...nativeFileLabels.pl,
    filterSpreadsheets: 'Arkusze kalkulacyjne',
    filterXlsx: 'Skoroszyty programu Excel',
    filterXlsm: 'Skoroszyty programu Excel z obsługą makr',
    dlgAddAttachment: 'Dodaj załączniki',
    filterSupported: 'Obsługiwane pliki',
    filterAll: 'Wszystkie pliki',
    errImageNoText:
      'Załączniki graficzne nie zawierają tekstu; obraz jest wysyłany razem z wiadomością użytkownika',
    errNotImage: 'nieobsługiwany typ obrazu',
    errImgAbsPath: 'Ścieżka obrazu musi być bezwzględna.',
    errImgNotFound: 'Nie znaleziono pliku obrazu: {path}',
    errImgTooLarge20: 'Obraz przekracza 20 MB i nie może zostać wstawiony.',
    errImgBadType: 'Plik nie jest obrazem PNG/JPEG/GIF.',
    errDiskChanged: 'Skoroszyt został zmieniony na dysku po otwarciu — użyj polecenia Zapisz jako.',
    autosaveDiskNewer:
      'Uwaga: plik na dysku został zmodyfikowany po zapisaniu tej kopii odzyskiwania. Przywrócenie zastąpi te nowsze zmiany.',
    autosaveFoundBody:
      'Istnieją niezapisane zmiany z ostatniej sesji. Przywrócić wersję zapisaną automatycznie? Po przywróceniu zapisanie nadpisze oryginalny plik.',
    menuOpenWorkbook: 'Otwórz skoroszyt…',
    menuExportPdf: 'Eksportuj PDF…',
    menuQuit: 'Zakończ',
    closeUnsavedMsg: 'Niezapisane zmiany: {count}',
    closeUnsavedDetail: 'Zmiany zostaną utracone, jeśli zamkniesz bez zapisywania.',
    csvSaveAsNotice:
      'Pliki CSV nie zachowują formatowania — zapisz jako .xlsx, aby zachować wszystkie zmiany.',
    menuExportCsv: 'Eksportuj CSV…',
    filterCsv: 'CSV (rozdzielany przecinkami)',
    csvFormulaLossMsg: 'Ten arkusz zawiera formuły, których format CSV nie zachowuje.',
    csvFormulaLossDetail:
      'CSV zachowuje tylko wartości — formuły są zastępowane bieżącymi wynikami, a formatowanie jest tracone.',
    csvKeepXlsxBtn: 'Zapisz jako .xlsx',
    csvContinueBtn: 'Kontynuuj jako CSV',
    csvActiveSheetOnlyNotice:
      'Pliki CSV zawierają tylko jeden arkusz — wyeksportowany zostanie tylko aktywny arkusz „{name}”.',
    csvKeepFormatMsg: 'Kontynuować zapisywanie w formacie CSV?',
    csvKeepFormatDetail:
      'CSV zachowuje tylko wartości jednego arkusza — formuły, formatowanie i dodatkowe arkusze nie są zapisywane w pliku .csv.',
  },
  cs: {
    ...nativeAttachmentLabels.cs,
    ...nativeFileLabels.cs,
    filterSpreadsheets: 'Tabulky',
    filterXlsx: 'Sešity Excelu',
    filterXlsm: 'Sešity Excelu s podporou maker',
    dlgAddAttachment: 'Přidat přílohy',
    filterSupported: 'Podporované soubory',
    filterAll: 'Všechny soubory',
    errImageNoText:
      'Obrázkové přílohy neobsahují text; obrázek se odesílá spolu se zprávou uživatele',
    errNotImage: 'nepodporovaný typ obrázku',
    errImgAbsPath: 'Cesta k obrázku musí být absolutní.',
    errImgNotFound: 'Soubor obrázku nebyl nalezen: {path}',
    errImgTooLarge20: 'Obrázek překračuje 20 MB a nelze ho vložit.',
    errImgBadType: 'Soubor není obrázek PNG/JPEG/GIF.',
    errDiskChanged: 'Sešit byl po otevření změněn na disku — použijte místo toho Uložit jako.',
    autosaveDiskNewer:
      'Poznámka: soubor na disku byl změněn po uložení této kopie pro obnovení. Obnovení tyto novější změny nahradí.',
    autosaveFoundBody:
      'Z poslední relace existují neuložené změny. Obnovit automaticky uloženou verzi? Uložení po obnovení přepíše původní soubor.',
    menuOpenWorkbook: 'Otevřít sešit…',
    menuExportPdf: 'Exportovat PDF…',
    menuQuit: 'Ukončit',
    closeUnsavedMsg: 'Neuložené změny: {count}',
    closeUnsavedDetail: 'Pokud zavřete bez uložení, změny budou ztraceny.',
    csvSaveAsNotice:
      'Soubory CSV nezachovávají formátování — uložením jako .xlsx zachováte všechny změny.',
    menuExportCsv: 'Exportovat CSV…',
    filterCsv: 'CSV (oddělený čárkami)',
    csvFormulaLossMsg: 'Tento list obsahuje vzorce, které formát CSV nezachová.',
    csvFormulaLossDetail:
      'CSV zachovává pouze hodnoty — vzorce se nahradí aktuálními výsledky a formátování se ztratí.',
    csvKeepXlsxBtn: 'Uložit jako .xlsx',
    csvContinueBtn: 'Pokračovat jako CSV',
    csvActiveSheetOnlyNotice:
      'Soubory CSV obsahují jen jeden list — exportován bude pouze aktivní list „{name}“.',
    csvKeepFormatMsg: 'Pokračovat v ukládání ve formátu CSV?',
    csvKeepFormatDetail:
      'CSV zachovává pouze hodnoty jednoho listu — vzorce, formátování a další listy se do souboru .csv neuloží.',
  },
  nl: {
    ...nativeAttachmentLabels.nl,
    ...nativeFileLabels.nl,
    filterSpreadsheets: 'Spreadsheets',
    filterXlsx: 'Excel-werkmappen',
    filterXlsm: "Excel-werkmappen met macro's",
    dlgAddAttachment: 'Bijlagen toevoegen',
    filterSupported: 'Ondersteunde bestanden',
    filterAll: 'Alle bestanden',
    errImageNoText:
      'Afbeeldingsbijlagen bevatten geen tekst; de afbeelding wordt samen met het gebruikersbericht verzonden',
    errNotImage: 'geen ondersteund afbeeldingstype',
    errImgAbsPath: 'Het afbeeldingspad moet absoluut zijn.',
    errImgNotFound: 'Afbeeldingsbestand niet gevonden: {path}',
    errImgTooLarge20: 'De afbeelding is groter dan 20 MB en kan niet worden ingevoegd.',
    errImgBadType: 'Het bestand is geen PNG/JPEG/GIF-afbeelding.',
    errDiskChanged:
      'De werkmap is op de schijf gewijzigd nadat deze was geopend — gebruik Opslaan als.',
    autosaveDiskNewer:
      'Let op: het bestand op schijf is gewijzigd nadat deze herstelkopie is opgeslagen. Herstellen vervangt die nieuwere wijzigingen.',
    autosaveFoundBody:
      'Er zijn niet-opgeslagen wijzigingen van uw laatste sessie. De automatisch opgeslagen versie herstellen? Na herstel overschrijft opslaan het originele bestand.',
    menuOpenWorkbook: 'Werkmap openen…',
    menuExportPdf: 'PDF exporteren…',
    menuQuit: 'Stoppen',
    closeUnsavedMsg: '{count} niet-opgeslagen wijziging(en)',
    closeUnsavedDetail: 'Uw wijzigingen gaan verloren als u sluit zonder op te slaan.',
    csvSaveAsNotice:
      'CSV-bestanden bewaren geen opmaak — sla op als .xlsx om al uw wijzigingen te behouden.',
    menuExportCsv: 'CSV exporteren…',
    filterCsv: 'CSV (kommagescheiden)',
    csvFormulaLossMsg: 'Dit blad bevat formules die het CSV-formaat niet kan bewaren.',
    csvFormulaLossDetail:
      'CSV bewaart alleen waarden — formules worden vervangen door hun huidige resultaten en opmaak gaat verloren.',
    csvKeepXlsxBtn: 'Opslaan als .xlsx',
    csvContinueBtn: 'Doorgaan als CSV',
    csvActiveSheetOnlyNotice:
      'CSV-bestanden bevatten slechts één blad — alleen het actieve blad “{name}” wordt geëxporteerd.',
    csvKeepFormatMsg: 'Doorgaan met opslaan in CSV-indeling?',
    csvKeepFormatDetail:
      'CSV bewaart alleen de waarden van één blad — formules, opmaak en extra bladen worden niet in het .csv-bestand opgeslagen.',
  },
  ms: {
    ...nativeAttachmentLabels.ms,
    ...nativeFileLabels.ms,
    filterSpreadsheets: 'Hamparan',
    filterXlsx: 'Buku Kerja Excel',
    filterXlsm: 'Buku Kerja Excel Didayakan Makro',
    dlgAddAttachment: 'Tambah Lampiran',
    filterSupported: 'Fail yang Disokong',
    filterAll: 'Semua Fail',
    errImageNoText: 'Lampiran imej tiada teks; imej dihantar bersama mesej pengguna',
    errNotImage: 'bukan jenis imej yang disokong',
    errImgAbsPath: 'Laluan imej mestilah laluan mutlak.',
    errImgNotFound: 'Fail imej tidak ditemui: {path}',
    errImgTooLarge20: 'Imej melebihi 20MB dan tidak boleh disisipkan.',
    errImgBadType: 'Fail ini bukan imej PNG/JPEG/GIF.',
    errDiskChanged: 'Buku kerja telah diubah pada cakera selepas dibuka — gunakan Simpan Sebagai.',
    autosaveDiskNewer:
      'Nota: fail pada cakera telah diubah suai selepas salinan pemulihan ini disimpan. Memulihkan akan menggantikan perubahan yang lebih baharu itu.',
    autosaveFoundBody:
      'Terdapat perubahan yang belum disimpan daripada sesi terakhir anda. Pulihkan versi yang disimpan secara automatik? Selepas pemulihan, menyimpan akan menulis ganti fail asal.',
    menuOpenWorkbook: 'Buka Buku Kerja…',
    menuExportPdf: 'Eksport PDF…',
    menuQuit: 'Keluar',
    closeUnsavedMsg: '{count} perubahan belum disimpan',
    closeUnsavedDetail: 'Perubahan anda akan hilang jika anda menutup tanpa menyimpan.',
    csvSaveAsNotice:
      'Fail CSV tidak dapat menyimpan pemformatan — simpan sebagai .xlsx untuk mengekalkan semua perubahan anda.',
    menuExportCsv: 'Eksport CSV…',
    filterCsv: 'CSV (dipisahkan koma)',
    csvFormulaLossMsg:
      'Helaian ini mengandungi formula yang tidak dapat disimpan dalam format CSV.',
    csvFormulaLossDetail:
      'CSV hanya menyimpan nilai — formula digantikan dengan hasil semasa, dan pemformatan akan hilang.',
    csvKeepXlsxBtn: 'Simpan sebagai .xlsx',
    csvContinueBtn: 'Teruskan sebagai CSV',
    csvActiveSheetOnlyNotice:
      'Fail CSV hanya mengandungi satu helaian — hanya helaian aktif “{name}” akan dieksport.',
    csvKeepFormatMsg: 'Terus simpan dalam format CSV?',
    csvKeepFormatDetail:
      'CSV hanya menyimpan nilai satu helaian — formula, pemformatan dan helaian tambahan tidak disimpan ke fail .csv.',
  },
  he: {
    ...nativeAttachmentLabels.he,
    ...nativeFileLabels.he,
    filterSpreadsheets: 'גיליונות אלקטרוניים',
    filterXlsx: 'חוברות עבודה של Excel',
    filterXlsm: 'חוברות עבודה של Excel מותאמות מאקרו',
    dlgAddAttachment: 'הוספת קבצים מצורפים',
    filterSupported: 'קבצים נתמכים',
    filterAll: 'כל הקבצים',
    errImageNoText: 'קבצים מצורפים מסוג תמונה אינם מכילים טקסט; התמונה נשלחת יחד עם הודעת המשתמש',
    errNotImage: 'סוג תמונה שאינו נתמך',
    errImgAbsPath: 'נתיב התמונה חייב להיות מוחלט.',
    errImgNotFound: 'קובץ התמונה לא נמצא: {path}',
    errImgTooLarge20: 'התמונה חורגת מ-20MB ולא ניתן להוסיף אותה.',
    errImgBadType: 'הקובץ אינו תמונת PNG/JPEG/GIF.',
    errDiskChanged: 'חוברת העבודה השתנתה בדיסק לאחר פתיחתה — השתמש בשמירה בשם.',
    autosaveDiskNewer:
      'שים לב: הקובץ בדיסק שונה לאחר שמירת עותק השחזור הזה. שחזור יחליף את השינויים החדשים יותר.',
    autosaveFoundBody:
      'קיימים שינויים שלא נשמרו מהפעלה הקודמת. לשחזר את הגרסה שנשמרה אוטומטית? לאחר השחזור, שמירה תדרוס את הקובץ המקורי.',
    menuOpenWorkbook: 'פתיחת חוברת עבודה…',
    menuExportPdf: 'ייצוא PDF…',
    menuQuit: 'יציאה',
    closeUnsavedMsg: '{count} שינויים שלא נשמרו',
    closeUnsavedDetail: 'השינויים שלך יאבדו אם תסגור בלי לשמור.',
    csvSaveAsNotice: 'קובצי CSV אינם שומרים עיצוב — שמרו כ‑.xlsx כדי לשמור על כל השינויים.',
    menuExportCsv: 'ייצוא CSV…',
    filterCsv: 'CSV (מופרד באמצעות פסיקים)',
    csvFormulaLossMsg: 'גיליון זה מכיל נוסחאות שתבנית CSV אינה יכולה לשמור.',
    csvFormulaLossDetail:
      'CSV שומר ערכים בלבד — נוסחאות מוחלפות בתוצאות הנוכחיות שלהן, והעיצוב אובד.',
    csvKeepXlsxBtn: 'שמירה כ-.xlsx',
    csvContinueBtn: 'המשך שמירה כ-CSV',
    csvActiveSheetOnlyNotice: 'קובצי CSV מכילים גיליון אחד בלבד — רק הגיליון הפעיל "{name}" ייוצא.',
    csvKeepFormatMsg: 'להמשיך לשמור בתבנית CSV?',
    csvKeepFormatDetail:
      'CSV שומר רק את הערכים של גיליון אחד — נוסחאות, עיצוב וגיליונות נוספים אינם נשמרים בקובץ ה-.csv.',
  },
  hi: {
    ...nativeAttachmentLabels.hi,
    ...nativeFileLabels.hi,
    filterSpreadsheets: 'स्प्रेडशीट',
    filterXlsx: 'Excel कार्यपुस्तिकाएँ',
    filterXlsm: 'Excel मैक्रो-सक्षम कार्यपुस्तिकाएँ',
    dlgAddAttachment: 'अनुलग्नक जोड़ें',
    filterSupported: 'समर्थित फ़ाइलें',
    filterAll: 'सभी फ़ाइलें',
    errImageNoText: 'छवि अनुलग्नक में टेक्स्ट नहीं होता; छवि उपयोगकर्ता संदेश के साथ भेजी जाती है',
    errNotImage: 'समर्थित छवि प्रकार नहीं है',
    errImgAbsPath: 'छवि पथ निरपेक्ष होना चाहिए।',
    errImgNotFound: 'छवि फ़ाइल नहीं मिली: {path}',
    errImgTooLarge20: 'छवि 20MB से अधिक है और सम्मिलित नहीं की जा सकती।',
    errImgBadType: 'यह फ़ाइल PNG/JPEG/GIF छवि नहीं है।',
    errDiskChanged:
      'खोले जाने के बाद कार्यपुस्तिका डिस्क पर बदल गई — इसके बजाय इस रूप में सहेजें का उपयोग करें।',
    autosaveDiskNewer:
      'ध्यान दें: यह पुनर्प्राप्ति प्रति सहेजे जाने के बाद डिस्क पर फ़ाइल में बदलाव किया गया है। पुनर्स्थापित करने पर वे नए बदलाव बदल दिए जाएँगे।',
    autosaveFoundBody:
      'आपके पिछले सत्र से सहेजे नहीं गए परिवर्तन हैं। स्वतः सहेजा गया संस्करण पुनर्स्थापित करें? पुनर्स्थापना के बाद, सहेजने पर मूल फ़ाइल अधिलेखित हो जाएगी।',
    menuOpenWorkbook: 'कार्यपुस्तिका खोलें…',
    menuExportPdf: 'PDF निर्यात करें…',
    menuQuit: 'बाहर निकलें',
    closeUnsavedMsg: '{count} सहेजे नहीं गए परिवर्तन',
    closeUnsavedDetail: 'यदि आप बिना सहेजे बंद करते हैं तो आपके परिवर्तन खो जाएँगे।',
    csvSaveAsNotice:
      'CSV फ़ाइलें फ़ॉर्मेटिंग सहेज नहीं सकतीं — सभी बदलाव बनाए रखने के लिए .xlsx के रूप में सहेजें।',
    menuExportCsv: 'CSV निर्यात करें…',
    filterCsv: 'CSV (अल्पविराम द्वारा सीमांकित)',
    csvFormulaLossMsg: 'इस शीट में ऐसे सूत्र हैं जिन्हें CSV प्रारूप सहेज नहीं सकता।',
    csvFormulaLossDetail:
      'CSV केवल मान रखता है — सूत्र उनके वर्तमान परिणामों से बदल दिए जाते हैं और फ़ॉर्मेटिंग खो जाती है।',
    csvKeepXlsxBtn: '.xlsx के रूप में सहेजें',
    csvContinueBtn: 'CSV के रूप में जारी रखें',
    csvActiveSheetOnlyNotice:
      'CSV फ़ाइलों में केवल एक शीट होती है — केवल सक्रिय शीट “{name}” निर्यात की जाएगी।',
    csvKeepFormatMsg: 'CSV प्रारूप में सहेजना जारी रखें?',
    csvKeepFormatDetail:
      'CSV केवल एक शीट के मान रखता है — सूत्र, स्वरूपण और अतिरिक्त शीट .csv फ़ाइल में सहेजे नहीं जाते।',
  },
  'zh-TW': {
    ...nativeAttachmentLabels['zh-TW'],
    ...nativeFileLabels['zh-TW'],
    filterSpreadsheets: '電子試算表',
    filterXlsx: 'Excel 活頁簿',
    filterXlsm: 'Excel 啟用巨集的活頁簿',
    dlgAddAttachment: '新增附件',
    filterSupported: '支援的檔案',
    filterAll: '所有檔案',
    errImageNoText: '圖片附件不提供文字,已作為影像隨使用者訊息傳送,直接看圖即可',
    errNotImage: '不是支援的圖片類型',
    errImgAbsPath: '圖片路徑必須是絕對路徑。',
    errImgNotFound: '找不到圖片檔案: {path}',
    errImgTooLarge20: '圖片超過 20MB,不支援插入。',
    errImgBadType: '該檔案不是 PNG/JPEG/GIF 圖片。',
    errDiskChanged: '活頁簿在開啟後被磁碟上的變更覆蓋——請改用另存新檔。',
    autosaveDiskNewer: '注意：此復原副本儲存後，磁碟上的檔案又被修改過。復原將取代這些較新的變更。',
    autosaveFoundBody:
      '上次工作階段有未儲存的變更。要復原自動儲存的版本嗎?復原後,儲存將直接覆寫原檔案。',
    menuOpenWorkbook: '開啟活頁簿…',
    menuExportPdf: '匯出 PDF…',
    menuQuit: '結束',
    closeUnsavedMsg: '有 {count} 處未儲存的修改',
    closeUnsavedDetail: '不儲存直接關閉,這些修改將遺失。',
    csvSaveAsNotice: 'CSV 格式不保留樣式等格式修改——另存為 .xlsx 可保留全部內容。',
    menuExportCsv: '匯出 CSV…',
    filterCsv: 'CSV (逗號分隔)',
    csvFormulaLossMsg: '目前工作表包含公式,CSV 格式無法保留。',
    csvFormulaLossDetail: 'CSV 只保留純文字值——公式會被取代為目前計算結果,格式也會遺失。',
    csvKeepXlsxBtn: '另存為 .xlsx',
    csvContinueBtn: '繼續儲存為 CSV',
    csvActiveSheetOnlyNotice: 'CSV 檔案只包含一張工作表——只會匯出目前工作表「{name}」。',
    csvKeepFormatMsg: '要繼續以 CSV 格式儲存嗎?',
    csvKeepFormatDetail: 'CSV 只保留單張工作表的純值——公式、格式和其他工作表不會存入 .csv 檔案。',
  },
})
const tm = (key: Parameters<typeof tMain>[1], params?: Parameters<typeof tMain>[2]) =>
  tMain(getUiLang(), key, params)

const SUITE_OPENS = /\.(docx|docm|dotx|xlsx|xlsm|xltx|pptx|pptm|ppsx|potx)$/i

// the sidecar hands out no part above this either
const MAX_EMBEDDED_FILE_BYTES = 500 * 1024 * 1024

const oleObjectInfoSchema = z.object({
  source: z.enum(['embedded', 'linked', 'none']),
  part: z.string().optional(),
  path: z.string().optional(),
  progId: z.string(),
})

interface SessionInfo {
  readonly path: string
  /// Byte-for-byte copy of the file as it was opened (in the OS temp dir).
  /// Saves patch this snapshot rather than the live path, so an external
  /// overwrite of the file can never corrupt the save base — and Save As
  /// stays usable after one. Removed when the session closes.
  readonly snapshotPath: string
  /// Present only for a workbook with a password to open; saves encrypt the
  /// patched OOXML package with this password before replacing the source. For
  /// an imported .xls, the first save writes such a package.
  readonly password?: string
  /// Digest of the file as this session last knew it: at open time, or as
  /// written by a save that kept the session.
  readonly sha256: string
  readonly sheetNames: ReadonlyMap<string, string>
  readonly automaticRecoveryDisabled: boolean
  /// Set when the session opened a converted copy (.xls import): the
  /// first save routes through Save As, defaulting to this .xlsx path.
  readonly suggestSaveAs?: string
  /// The shell's "New spreadsheet" backing file in a temp directory: like an
  /// import the first Save is a Save As, but AutoSave and the recovery copy
  /// keep running (keyed on suggestSaveAs), and a quiet save writes in place.
  readonly unsavedNew?: boolean
  /// The backing file of an unsaved new workbook holds work: an AutoSave wrote
  /// it, or a crash copy was restored. The journal is empty then, but closing
  /// the tab still discards that work.
  readonly unsavedWork?: boolean
  /// The converted copy came from a CSV: the Save As dialog explains that
  /// formatting requires .xlsx (CSV keeps values only).
  readonly csvImport?: boolean
  /// CSV session: the original .csv on disk. Save keeps the CSV identity —
  /// the xlsx save lands on the temp copy and the serialized csvContent is
  /// written back here.
  readonly csvSourcePath?: string
  /// Digest of the original .csv at open/save time — guards the write-back
  /// against external modification, like restoreTargetSha.
  readonly csvSourceSha?: string
  /// App-owned directory containing the converted CSV/XLS copy. Removed only
  /// after the sidecar session and its independent snapshot are closed.
  readonly importTempDir?: string
  /// Set when the session opened a restored crash-recovery copy: the restore
  /// prompt was the user's confirmation, so a plain Save silently writes back
  /// to this original path (no Save As detour).
  readonly restoreTarget?: string
  /// Digest of the original file at restore time — guards the silent
  /// write-back against external modification, mirroring the sha256 check on
  /// the session's own path.
  readonly restoreTargetSha?: string
  /// The opened file was 0 bytes: the session runs on a blank archive in the
  /// temp dir and restoreTarget is the empty original. Unlike a restored
  /// recovery copy, this session still needs its own crash-recovery copy,
  /// keyed by the original.
  readonly emptySource?: boolean
}

// ---- runtime configuration (paths differ when bundled into the shell) ----

/** AI create_document content the sheets app cannot build itself — the shell
 * routes it into the docs-owned creation flow (docx opens a fresh docs tab). */
export interface SheetsAiHostDocumentRequest {
  type: 'docx' | 'pdf' | 'md' | 'html'
  title: string
  content: string
}

interface SheetsRuntimeConfig {
  /** absolute path to the sheets preload bundle */
  preloadPath: string
  /** dev-server URL for the sheets renderer (wins over rendererFile) */
  rendererUrl?: string | undefined
  /** absolute path to the built sheets renderer index.html */
  rendererFile: string
  /** absolute path to the Rust xlsx-sidecar binary */
  sidecarPath?: string | undefined
  /** Shell router used to open exported/AI-generated files in a new UniWork Office tab. */
  openGeneratedPath?: (path: string) => boolean
  /** Host-owned cross-app document creator (the shell routes docx/pdf/md into Docs). */
  createDocument?: (request: SheetsAiHostDocumentRequest) => Promise<WorkbookCreateDocumentResult>
}

let runtime: SheetsRuntimeConfig = {
  preloadPath: join(__dirname, '../preload/index.js'),
  rendererUrl: process.env.ELECTRON_RENDERER_URL,
  rendererFile: join(__dirname, '../renderer/index.html'),
  createDocument: createStandaloneSheetsDocument,
}

export function configureSheetsRuntime(config: SheetsRuntimeConfig): void {
  runtime = config
}

/** After writing an exported/AI-generated file: open it in the right tab
 * (shell) or reveal it in the folder (standalone). Tab-opening failure must
 * not report the write itself as failed — the file is already persisted. */
function openGeneratedFile(path: string): void {
  // Headless export must stay silent: no tab, no file-manager window
  // (same guard as markdown-main's openExportedPdf, genoffice#1815).
  if (isHeadlessMode()) return
  try {
    if (runtime.openGeneratedPath?.(path)) return
  } catch (err) {
    console.warn('[sheets] Failed to open generated file:', err)
  }
  shell.showItemInFolder(path)
}

/** Pick a safe file-name stem for an AI-created file (mirrors docs' sanitizeAiDocFileBase). */
export function sanitizeGeneratedFileBase(title: string): string {
  const cleaned = String(title ?? '')
    // eslint-disable-next-line no-control-regex -- generated file names must reject controls
    .replace(/[/\\:*?"<>|\u0000-\u001f]/g, '_')
    .trim()
    .slice(0, 80)
    .trim()
  return cleaned && cleaned !== '.' && cleaned !== '..' ? cleaned : 'Untitled'
}

/** Standalone-window fallback for AI docx/pdf/md/html creation (mirrors pdf-main's
 * createStandaloneDocument): pdf renders in a hidden sandboxed window, md/html
 * write the source as-is; docx needs the Docs app and is refused. */
async function createStandaloneSheetsDocument(
  request: SheetsAiHostDocumentRequest,
): Promise<WorkbookCreateDocumentResult> {
  if (request.type === 'docx') {
    return {
      ok: false,
      error: 'Creating DOCX files requires the UniWork Office shell or Docs app.',
    }
  }
  const title = sanitizeGeneratedFileBase(request.title)
  try {
    if (request.type === 'pdf') {
      const bytes = await printHtmlToPdf(
        buildPrintableHtml(title, request.content),
        () =>
          new BrowserWindow({ show: false, webPreferences: { sandbox: true, javascript: false } }),
      )
      const path = uniquePathIn(configuredDefaultSaveDir(app), `${title}.pdf`)
      await writeFile(path, bytes)
      openGeneratedFile(path)
      return { ok: true, path }
    }
    const path = uniquePathIn(configuredDefaultSaveDir(app), `${title}.${request.type}`)
    await writeFile(path, request.content, 'utf8')
    openGeneratedFile(path)
    return { ok: true, path }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

let mainWindow: BrowserWindow | null = null
let sidecar: XlsxSidecarClient | null = null

/** the single real BrowserWindow hosting the tab strip, used as dialog parent in tab mode */
let sheetsShellWindow: BrowserWindow | null = null
export function setSheetsShellWindow(win: BrowserWindow | null): void {
  sheetsShellWindow = win
}

/** the window hosting a tab's WebContentsView when BrowserWindow.fromWebContents
 *  cannot tell (detached "Open in New Window" editors) */
let hostWindowHook: ((wc: WebContents) => BrowserWindow | undefined) | null = null
export function setSheetsHostWindowHook(
  fn: ((wc: WebContents) => BrowserWindow | undefined) | null,
): void {
  hostWindowHook = fn
}

/// The shell registers how to bring a tab (by webContents id) to the front —
/// the cross-workbook picker re-activates the editing tab after a pick.
let activateTabHook: ((wcId: number) => void) | null = null
export function setSheetsActivateTabHook(fn: ((wcId: number) => void) | null): void {
  activateTabHook = fn
}

function hostWindowFor(wc: WebContents): BrowserWindow | undefined {
  const own = hostWindowHook?.(wc) ?? BrowserWindow.fromWebContents(wc)
  if (own && !own.isDestroyed()) return own
  return sheetsShellWindow && !sheetsShellWindow.isDestroyed() ? sheetsShellWindow : undefined
}

/**
 * A Save opened the file it wrote beside the session it saved. The renderer goes on
 * with one of them and closes the other, which ends the Save: UniWork hears of it
 * then, once, however many writes it took. Going on with the written file is the
 * only end that leaves nothing unsaved; every other one is behind the workbook.
 */
interface HeldSave {
  kept: string
  /** what the renderer calls the workbook until it has the answer of this save */
  readonly knownAs: string
  readonly next: string
  readonly origin: ReturnType<typeof uniworkRequestOrigin> | undefined
  /** the path UniWork is told of */
  readonly notify: string | undefined
  /** another write of the same Save is announced */
  more: boolean
  /** a write of the same Save is running: it alone ends the Save, whatever is closed meanwhile */
  writing: boolean
}

function heldSaveOf(entry: SheetsTabSession, sessionId: string): HeldSave | undefined {
  return [...entry.heldSaves].find((held) => held.kept === sessionId || held.next === sessionId)
}

/** the shell hears of the user's own Save, or of the one it asked for */
function reportSave(path: string, origin: HeldSave['origin'], behind: boolean): void {
  if (origin === 'capture') notifyUniworkCaptured(path, behind)
  else notifyUniworkUserSave(path, behind)
}

function endHeldSave(entry: SheetsTabSession, held: HeldSave, behind: boolean): void {
  if (!entry.heldSaves.delete(held)) return
  if (held.notify !== undefined) reportSave(held.notify, held.origin, behind)
}

/** What a save wrote, by the digests of its own bytes; a file is never read back for them. */
interface WrittenFile {
  readonly path: string
  readonly sha256: string
  readonly csvSha: string | undefined
}

/** The session wrote this itself: it is no outside change to its next save. */
function knowWrittenFile(
  entry: SheetsTabSession,
  sessionId: string | undefined,
  written: WrittenFile,
): void {
  const session = sessionId === undefined ? undefined : entry.sessions.get(sessionId)
  if (session === undefined) return
  const { path, sha256, csvSha } = written
  entry.sessions.set(sessionId!, {
    ...session,
    ...(session.path === path ? { sha256 } : {}),
    ...(session.restoreTarget === path ? { restoreTargetSha: sha256 } : {}),
    ...(session.csvSourcePath !== undefined && csvSha !== undefined
      ? { csvSourceSha: csvSha }
      : {}),
  })
}

/**
 * The kept session is the same workbook still, now saved as the file of `nextId`:
 * only what it reads and saves from is its own.
 */
function adoptSavedFile(
  entry: SheetsTabSession,
  keptId: string,
  nextId: string,
  sharesTempDir: boolean,
): void {
  const kept = entry.sessions.get(keptId)
  const next = entry.sessions.get(nextId)
  if (next === undefined) return
  const importTempDir = kept?.importTempDir
  const tempDir = importTempDir === undefined ? {} : { importTempDir }
  if (sharesTempDir) entry.sessions.set(nextId, { ...next, ...tempDir })
  if (kept === undefined) return
  const { snapshotPath, sheetNames, automaticRecoveryDisabled } = kept
  entry.sessions.set(keptId, {
    ...next,
    snapshotPath,
    sheetNames,
    automaticRecoveryDisabled,
    ...tempDir,
  })
}

interface SheetsTabSession {
  /** its unsaved work was given up and the tab is closed: no recovery copy may be written any more */
  workDropped?: boolean
  /** the Saves whose workbook is not settled yet: what was open, and the file it wrote */
  readonly heldSaves: Set<HeldSave>
  /** the last save, password change or recovery of this tab: the next one waits for its end */
  turn: Promise<unknown> | null
  /** sessions of an engine that died, and the ones that go on for them */
  readonly recoveredAs: Map<string, string>
  /** counts the workbooks opened over another one; a save and a recovery leave it */
  workbook: number
  /** the would-be path of the new workbook that a quiet save is swapping: it has no session meanwhile */
  swappingNew?: string
  readonly webContents: WebContents
  readonly client: XlsxSidecarClient
  readonly sessions: Map<string, SessionInfo>
  /// The workbook session the tab shows. `sessions` also holds auxiliary
  /// merge-source sessions, so no position in the map identifies it; the
  /// lock-follow state queries answer for this one (EL-1(b) fix10).
  displayedSessionId: string | null
  readonly aiStreams: Map<string, AbortController>
  /// Chunked uploads of large saves' cell edits, pending their save request.
  readonly saveTransfers: SaveEditsTransferStore
  /** Local sources chosen for the displayed managed workbook; cleared on document changes. */
  readonly pickedLinkSources: Set<string>
  /** One Save As dialog result for the workbook being exported. */
  csvSaveAs?: { sessionId: string; path: string }
  pendingPasswordPath?: string
}

/**
 * A save, a password change and a recovery each read the session, wait, and write it
 * back. One after the other, so that the next one always starts from what the last left.
 */
function inTurn<T>(entry: SheetsTabSession, run: () => Promise<T>): Promise<T> {
  const mine = entry.turn === null ? run() : entry.turn.then(run)
  const ended: Promise<void> = mine.then(
    () => over(),
    () => over(),
  )
  const over = (): void => {
    if (entry.turn === ended) entry.turn = null
  }
  entry.turn = ended
  return mine
}

/** The session an id stands for now: a request can be older than the recovery it waited for. */
function liveSessionId(entry: SheetsTabSession, id: string): string {
  let live = id
  while (!entry.sessions.has(live) && entry.recoveredAs.has(live))
    live = entry.recoveredAs.get(live)!
  return live
}

/** per-tab session state, keyed by webContents.id — replaces the old single-window closures
 * that `registerIpcHandlers`/`validateSender` used to capture, which broke as soon as a second
 * tab (or a closed-then-reopened tab) registered and overwrote the previous closure. */
// the .csv/.tsv ceiling lives with the numbers it describes (the gateway's
// csv-limits, exposed through csv-import-limit)

/**
 * The delimited import (a .csv/.tsv opened as a workbook) that is running for
 * a tab, so the renderer can cancel it: a 250 MB file takes a while, and the
 * user should not have to wait it out.
 */
const pendingImports = new ImportRegistry()

const sheetsTabs = new Map<number, SheetsTabSession>()
let activeSheetsWebContents: WebContents | null = null
let pastedTempCleanupStarted = false

function startPastedTempCleanup(): void {
  if (pastedTempCleanupStarted) return
  pastedTempCleanupStarted = true
  void cleanupExpiredPastedFiles(app.getPath('temp'))
}

/** The tab's displayed workbook session, never an auxiliary merge source. */
function displayedSession(entry: SheetsTabSession): SessionInfo | undefined {
  return entry.displayedSessionId === null
    ? undefined
    : entry.sessions.get(entry.displayedSessionId)
}

function sessionFor(event: IpcMainInvokeEvent): SheetsTabSession {
  const entry = sheetsTabs.get(event.sender.id)
  if (!entry) throw new Error('Untrusted IPC sender.')
  return entry
}

/**
 * G5-03a: a document this tab holds was locked (the server revoked or deleted
 * it while it is open): the tab's export / Save As / print write nothing - the
 * data of a revoked document may not leave the app, merged sheets included.
 */
function tabHoldsLockedDocument(entry: SheetsTabSession): boolean {
  for (const session of entry.sessions.values()) {
    if (uniworkIsLocked(sessionDocumentPath(session))) return true
  }
  return false
}

/**
 * Local media roots for a sheets renderer: the directories of the workbooks its
 * tab has open, plus the directory sheets stages pasted images in. A tab can
 * hold several workbook sessions, so every open one contributes its directory —
 * a tool call naming a file the user put next to the workbook they are editing
 * is the legitimate case, and nothing else is readable.
 */
function sheetsMediaRoots(wcId: number): string[] {
  const tab = sheetsTabs.get(wcId)
  const workbookDirs = tab
    ? [...tab.sessions.values()].flatMap((s) => {
        const path = sessionDocumentPath(s)
        return path && !uniworkIsBound(path) ? [dirname(path)] : []
      })
    : []
  return localMediaRoots(...workbookDirs, join(app.getPath('temp'), 'genoffice-pasted'))
}

/// A save request referencing a chunked edit transfer gets the accumulated
/// edits spliced back in; the transfer is consumed either way.
function resolveTransferredEdits(
  entry: SheetsTabSession,
  request: WorkbookSaveRequest,
): WorkbookSaveRequest {
  if (request.editsTransferId === undefined) return request
  if (request.edits.length > 0) throw new Error('Save request mixes inline and transferred edits.')
  const edits = entry.saveTransfers.take(request.editsTransferId, request.sessionId)
  return { ...request, edits }
}

function dialogParent(event: IpcMainInvokeEvent): BrowserWindow | undefined {
  return hostWindowFor(event.sender)
}

async function openFileDialog(event: IpcMainInvokeEvent, options: OpenDialogOptions) {
  return showOpenDialogWithMemory(dialog, dialogParent(event), options)
}

async function saveFileDialog(event: IpcMainInvokeEvent, options: SaveDialogOptions) {
  // before any pick is remembered, bare-name suggestions anchor in the
  // configurable default save folder instead of Electron's Downloads pin
  return showSaveDialogWithMemory(
    dialog,
    dialogParent(event),
    options,
    configuredDefaultSaveDir(app),
  )
}

/** Workbook file extensions the native sidecar pipeline accepts (merge sources,
 *  encrypted open, and crash re-open). .ods/.ots are picker-only until converted
 *  through the shell's converter route into a temp .xlsx. */
const WORKBOOK_EXTS = new Set(['xlsx', 'xlsm', 'xls', 'csv', 'tsv'])
const WORKBOOK_FILTER_EXTENSIONS = [...WORKBOOK_EXTS]
const WORKBOOK_OPEN_PICKER_EXTENSIONS = [...WORKBOOK_FILTER_EXTENSIONS, 'ods', 'ots']
/** register a tab's webContents/client pair and wire up cleanup on teardown */
/** Clients whose process-death notification is already wired. A sidecar client
 *  is shared by every tab (the `sidecar ?? new XlsxSidecarClient(...)` reuse),
 *  so the wiring is per client and the crash is broadcast to the tabs using
 *  it — not attached once per tab, which would notify N times over. */
const crashNotifiedClients = new WeakSet<XlsxSidecarClient>()

/** Tell every live tab that the sidecar died, so it can re-open its workbook
 *  and adopt a live session. Positive signal: a workbook the app closed on
 *  purpose (closeWorkbook) or swapped during Save never reaches the client,
 *  because those only send a `close` command down the live pipe. */
function broadcastSidecarCrash(client: XlsxSidecarClient): void {
  for (const entry of sheetsTabs.values()) {
    if (entry.client !== client) continue
    if (entry.webContents.isDestroyed()) continue
    entry.webContents.send(IPC_CHANNELS.sidecarCrashed)
  }
}

function registerSheetsSession(webContents: WebContents, client: XlsxSidecarClient): void {
  startPastedTempCleanup()
  if (!crashNotifiedClients.has(client)) {
    crashNotifiedClients.add(client)
    client.onProcessExit(() => broadcastSidecarCrash(client))
  }
  sheetsTabs.set(webContents.id, {
    webContents,
    client,
    sessions: new Map(),
    heldSaves: new Set(),
    turn: null,
    recoveredAs: new Map(),
    workbook: 0,
    displayedSessionId: null,
    aiStreams: new Map(),
    saveTransfers: new SaveEditsTransferStore(),
    pickedLinkSources: new Set(),
  })
  activeSheetsWebContents = webContents
  webContents.once('destroyed', () => {
    dropGivenUpWork(webContents.id)
    pendingImports.cancel(webContents.id)
    const entry = sheetsTabs.get(webContents.id)
    sheetsTabs.delete(webContents.id)
    recoveryToDropOnOpen.delete(webContents.id)
    if (entry) {
      // Free pending chunked-save uploads with the tab (the sweep timer's
      // closure would otherwise keep them reachable until the idle expiry).
      entry.saveTransfers.dispose()
      for (const held of entry.heldSaves) if (!held.writing) endHeldSave(entry, held, true)
      void closeAllSessions(entry)
    }
    if (activeSheetsWebContents === webContents) activeSheetsWebContents = null
  })
}

export function getSheetsWindow(): BrowserWindow | null {
  return mainWindow
}

/** the webContents of whichever sheets tab most recently registered or activated */
export function getActiveSheetsWebContents(): WebContents | null {
  return activeSheetsWebContents
}

/** shell tab switching keeps menu actions routed at the visible sheets tab */
export function setActiveSheetsWebContents(wc: WebContents | null): void {
  activeSheetsWebContents = wc
}

/** Shell notification: an open view's file was renamed on disk (renamed in the
 *  Home list) — sync the matching session's path in that tab (later saves write
 *  the new file) and push the renderer to update the title-bar file name. */
export function sheetsFileRenamed(wc: WebContents, oldPath: string, newPath: string): void {
  // A user-chosen name always wins: the file no longer qualifies for auto-rename.
  // A move that keeps the untitled name (folder tree), including the "(2)"
  // suffix a keep-both move adds, does not count as choosing one.
  const stem = (p: string) => basename(p).replace(/ \(\d+\)(?=\.[^.]+$)/, '')
  if (untitledWorkbookPaths.delete(oldPath) && stem(newPath) === stem(oldPath)) {
    untitledWorkbookPaths.add(newPath)
  }
  const entry = sheetsTabs.get(wc.id)
  if (!entry) return
  let matched = false
  let adoptedByUniwork = false
  for (const [id, session] of entry.sessions) {
    // Converted copies (.csv / .xls / .tsv) and restored recovery copies keep
    // the user's file in a side field, not in `path`; move those too, or the
    // next Save recreates the file under the old name.
    let renamed = sessionAfterRename(session, oldPath, newPath)
    if (renamed === null) continue
    // An unsaved new workbook's tab renames its hidden backing file; the name
    // the user typed is what the first Save As should offer, and the crash copy
    // is keyed on that name.
    if (
      session.unsavedNew &&
      session.path === oldPath &&
      session.suggestSaveAs !== undefined &&
      !uniworkIsBound(newPath)
    ) {
      const suggested = join(dirname(session.suggestSaveAs), basename(newPath))
      if (
        suggested !== session.suggestSaveAs &&
        !existsSync(suggested) &&
        !sheetsSuggestedPathTaken(suggested) &&
        retargetUnsavedNewRecovery(session.suggestSaveAs, suggested)
      )
        renamed = { ...renamed, suggestSaveAs: suggested }
    }
    // The UniWork first save moved an unsaved new workbook (a converted copy, a
    // "New spreadsheet") into its working copy: the live session adopts the bound
    // path and drops the never-saved state, so the next Save is a plain Save of it
    if (session.unsavedNew && session.path === oldPath && uniworkIsBound(newPath)) {
      if (session.suggestSaveAs !== undefined) forgetUnsavedNewRecovery(session.suggestSaveAs)
      renamed = withoutUnsavedNew(renamed)
      adoptedByUniwork = true
    }
    // a saved local workbook moved into UniWork while open: its renderer has to hear it too
    if (session.path === oldPath && uniworkIsBound(newPath) && !uniworkIsBound(oldPath)) {
      adoptedByUniwork = true
    }
    entry.sessions.set(id, renamed)
    matched = true
  }
  if (matched) wc.send(IPC_CHANNELS.workbookRenamed, basename(newPath))
  // the renderer still names the workbook by its old path: ping that path so it re-queries the
  // (now bound) state, drops its never-saved flags and takes the working copy as its file path
  if (adoptedByUniwork) wc.send('uniwork:doc-state-changed', { path: oldPath, newPath })
}

/**
 * Workbooks the shell pre-created on disk with the localized untitled name
 * ("New Spreadsheet"). Only these ever qualify for the content-derived
 * auto-rename after an AI run; any manual rename removes the mark.
 */
const untitledWorkbookPaths = new Set<string>()
export function markSheetsUntitledPath(path: string): void {
  untitledWorkbookPaths.add(path)
}

/**
 * Backing workbooks the shell created in a temp directory for "New
 * spreadsheet". The user has no file yet — it only comes into existence at the
 * first Save, which this routes through Save As — and a tab closed without
 * saving discards the temp directory with it. Same shape as an .xls/.tsv
 * import: the file the session edits is not the user's file.
 */
const unsavedNewWorkbooks = new Map<string, { suggestSaveAs: string; tempDir: string }>()

/**
 * shell: a would-be path already promised to another unsaved new workbook (open
 * tab, tab about to open, or a crash copy waiting to be re-offered). The file
 * itself does not exist yet, so uniqueness on disk is not enough.
 */
export function sheetsSuggestedPathTaken(path: string): boolean {
  for (const pending of unsavedNewWorkbooks.values())
    if (pending.suggestSaveAs === path) return true
  for (const tab of sheetsTabs.values()) {
    if (tab.swappingNew === path) return true
    for (const session of tab.sessions.values()) if (session.suggestSaveAs === path) return true
  }
  return readUnsavedNewIndex().includes(path)
}

/** shell: mark a backing workbook it just created as not-yet-saved (see above) */
export function markSheetsUnsavedNew(
  openPath: string,
  suggestSaveAs: string,
  tempDir: string,
): void {
  unsavedNewWorkbooks.set(openPath, { suggestSaveAs, tempDir })
}

/** shell: the backing workbook could not be written, release its name */
export function unmarkSheetsUnsavedNew(openPath: string): void {
  unsavedNewWorkbooks.delete(openPath)
}

const mcpWritablePaths = new Map<number, Set<string>>()

/** MCP save_session: the shell resolved this path for the tab, so a dialog-free save may write it */
export function authorizeMcpSheetWrite(wcId: number, filePath: string): void {
  const set = mcpWritablePaths.get(wcId) ?? new Set<string>()
  set.add(filePath)
  mcpWritablePaths.set(wcId, set)
}

function canMcpSheetWrite(wcId: number, filePath: string): boolean {
  return mcpWritablePaths.get(wcId)?.has(filePath) === true
}

/** Sanitize an AI-provided sheet name into a safe filename base: strip illegal path chars, collapse whitespace, cap length; null if invalid. (Mirrors slides' draft naming.) */
function sanitizeAutoRenameBase(raw: string): string | null {
  const cleaned = raw
    // eslint-disable-next-line no-control-regex -- stripping control chars is the point here
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+|\.+$/g, '')
    .trim()
  if (!cleaned) return null
  return cleaned.length > 40 ? cleaned.slice(0, 40).trim() : cleaned
}

/** shell hook: a tab opened a workbook (dialog or queued path) — used for tab titles/dedupe */
let workbookOpenedHook: ((wc: WebContents, path: string) => void) | null = null
export function setSheetsWorkbookOpenedHook(
  fn: ((wc: WebContents, path: string) => void) | null,
): void {
  workbookOpenedHook = fn
}

/**
 * shell hook: a legacy .xls picked in Sheets' own File > Open. The shell converts it with its
 * bundled converter and opens the result (every other open route does), so the values-only
 * calamine preparation here is never the first choice. true = the shell took the file.
 */
let legacyOpenHook: ((path: string) => boolean) | null = null
export function setSheetsLegacyOpenHook(fn: ((path: string) => boolean) | null): void {
  legacyOpenHook = fn
}

/** forward an application-menu File command into the sheets renderer */
export function sendSheetsMenuAction(
  action:
    | 'open'
    | 'save'
    | 'save-as'
    | 'print'
    | 'export-pdf'
    | 'export-csv'
    | 'undo'
    | 'redo'
    | 'select-all',
): void {
  activeSheetsWebContents?.send(IPC_CHANNELS.menuAction, action)
}

/** An already-mounted renderer polled for its queued workbook before one existed. */
export function nudgeQueuedWorkbook(contents: WebContents): void {
  contents.send(IPC_CHANNELS.menuAction, 'open')
}

// ---- AI settings persistence (main process avoids renderer CORS for the chat/stream proxy) ----

function userDataPath(...parts: string[]): string {
  return join(app.getPath('userData'), ...parts)
}

// ── Crash recovery ──────────────────────────────────────────
// A dirty renderer asks for a recovery copy every 30s; it is written through the
// normal save pipeline (writeWorkbookTo) to a userData path, so it is a real .xlsx.
// A successful save removes it; opening a file whose copy is newer offers Restore.
const recoveryDir = () => userDataPath('sheets-autosave')
const recoveryPathFor = (filePath: string) =>
  join(recoveryDir(), `${createHash('sha1').update(filePath).digest('hex').slice(0, 16)}.xlsx`)

/** mtime of a surviving crash copy, or null; read-only (Desk lists it, opening offers the restore). */
export function recoveryCopyMtime(filePath: string): number | null {
  return recoveryCopyInfo(recoveryPathFor(filePath), filePath)?.savedAtMs ?? null
}

export function clearWorkbookRecovery(filePath: string): void {
  clearRecoveryFile(filePath, recoveryPathFor(filePath))
}

// An unsaved new workbook has no file for pendingRecoveryFor to compare
// against, so the would-be paths of its recovery copies are listed here and
// the shell re-offers them at launch (and "New spreadsheet" reuses the name).
const unsavedNewIndexPath = () => join(recoveryDir(), 'unsaved-new.json')

function readUnsavedNewIndex(): string[] {
  const list = readJson<unknown>(unsavedNewIndexPath(), [])
  return Array.isArray(list) ? list.filter((p): p is string => typeof p === 'string') : []
}

function writeUnsavedNewIndex(list: string[]): void {
  try {
    mkdirSync(recoveryDir(), { recursive: true })
    writeFileSync(unsavedNewIndexPath(), JSON.stringify(list))
  } catch (error) {
    console.warn('[sheets] unsaved-new index write failed:', error)
  }
}

function rememberUnsavedNewRecovery(suggestSaveAs: string): void {
  const list = readUnsavedNewIndex()
  if (!list.includes(suggestSaveAs)) writeUnsavedNewIndex([...list, suggestSaveAs])
}

function forgetUnsavedNewRecovery(suggestSaveAs: string): void {
  clearWorkbookRecovery(suggestSaveAs)
  const list = readUnsavedNewIndex()
  if (list.includes(suggestSaveAs)) writeUnsavedNewIndex(list.filter((p) => p !== suggestSaveAs))
}

/** shell, at launch: would-be paths of new workbooks whose recovery copy survived a crash */
export function pendingUnsavedNewRecoveries(): string[] {
  const live = readUnsavedNewIndex().filter((p) => existsSync(recoveryPathFor(p)))
  writeUnsavedNewIndex(live)
  return live
}

/**
 * A new workbook's recovery copy is only found again through the index, so the name is listed
 * before the copy is written: a crash right after the write must not orphan it. A listed name
 * with no copy is dropped by the next launch's read.
 */
async function writeNewWorkbookRecovery(
  name: string,
  target: string,
  write: () => Promise<unknown>,
): Promise<boolean> {
  const listed = readUnsavedNewIndex().includes(name)
  rememberUnsavedNewRecovery(name)
  let kept = false
  try {
    kept = await writeRecoveryFile(name, target, write)
    return kept
  } finally {
    if (!kept && !listed && !existsSync(target))
      writeUnsavedNewIndex(readUnsavedNewIndex().filter((p) => p !== name))
  }
}

/** the would-be name changed: the crash copy keyed on it follows (false = copy stays under the old key) */
function retargetUnsavedNewRecovery(from: string, to: string): boolean {
  if (!pendingUnsavedNewRecoveryFor(from)) return true
  try {
    renameSync(recoveryPathFor(from), recoveryPathFor(to))
    rememberUnsavedNewRecovery(to)
    forgetUnsavedNewRecovery(from)
    return true
  } catch (err) {
    console.warn('[sheets] recovery copy rename failed:', err)
    return false
  }
}

/** the recovery copy is what a crash restores from, so it tracks the bytes a quiet save wrote */
async function copyToNewWorkbookRecovery(
  entry: SheetsTabSession,
  session: SessionInfo,
  savedPath: string,
): Promise<void> {
  const name = session.suggestSaveAs
  // Don't Save was carried out while this save ran: its copy would be offered at the next launch
  if (name === undefined || entry.workDropped) return
  try {
    const target = recoveryPathFor(name)
    await writeNewWorkbookRecovery(name, target, () => copyFile(savedPath, target))
  } catch (error) {
    console.warn('[sheets] recovery copy of an unsaved new workbook failed:', error)
  }
}

function pendingUnsavedNewRecoveryFor(suggestSaveAs: string): string | null {
  const copy = recoveryPathFor(suggestSaveAs)
  return readUnsavedNewIndex().includes(suggestSaveAs) && existsSync(copy) ? copy : null
}

/// Restore/Discard choice for a pending recovery copy. Rendered as a styled
/// in-app dialog by the renderer (the native message box looks dated,
/// especially on Windows); strings ship pre-localized in the payload.
/// 'dismissed' (renderer gone before answering) opens the original file and
/// keeps the copy, so the offer repeats on the next open.
type RecoveryChoice = 'restore' | 'discard' | 'dismissed'

const recoveryPromptWaiters = new Map<number, (choice: RecoveryChoice) => void>()

function promptRecoveryRestore(
  contents: WebContents,
  filePath: string,
  recoveryPath: string,
  onDisk = true,
): Promise<RecoveryChoice> {
  return new Promise((resolve) => {
    let savedAtMs = Date.now()
    try {
      savedAtMs = statSync(recoveryPath).mtimeMs
    } catch {
      /* copy vanished: the prompt still works, just without a precise time */
    }
    const settle = (choice: RecoveryChoice): void => {
      recoveryPromptWaiters.delete(contents.id)
      contents.removeListener('destroyed', onDestroyed)
      resolve(choice)
    }
    const onDestroyed = (): void => settle('dismissed')
    recoveryPromptWaiters.set(contents.id, settle)
    contents.once('destroyed', onDestroyed)
    contents.send(IPC_CHANNELS.recoveryPrompt, {
      title: tm('autosaveFoundTitle'),
      body: recoveryPromptBody(filePath, recoveryPath, onDisk),
      restoreLabel: tm('autosaveRestore'),
      discardLabel: tm('autosaveDiscard'),
      fileName: basename(filePath),
      savedAtMs,
    })
  })
}

/** Native message-box fallback for the rare open with no live renderer to draw the prompt. */
async function promptRecoveryRestoreNative(
  filePath: string,
  recoveryPath: string,
  parent?: BrowserWindow | undefined,
  onDisk = true,
): Promise<RecoveryChoice> {
  const options = {
    type: 'question' as const,
    buttons: [tm('autosaveRestore'), tm('autosaveDiscard')],
    defaultId: 0,
    cancelId: 1,
    message: tm('autosaveFoundTitle'),
    detail: recoveryPromptBody(filePath, recoveryPath, onDisk),
  }
  const answer = parent
    ? await dialog.showMessageBox(parent, options)
    : await dialog.showMessageBox(options)
  return answer.response === 0 ? 'restore' : 'discard'
}

/** A surviving copy remains a recovery choice even when the original is newer. */
function pendingRecoveryFor(filePath: string): string | null {
  const copy = recoveryPathFor(filePath)
  return recoveryCopyInfo(copy) ? copy : null
}

function recoveryPromptBody(filePath: string, recoveryPath: string, onDisk: boolean): string {
  const body = tm('autosaveFoundBody')
  // A new workbook's suggested filename is not an existing file it will overwrite.
  return onDisk && recoveryCopyInfo(recoveryPath, filePath)?.diskNewer
    ? `${body}\n\n${tm('autosaveDiskNewer')}`
    : body
}

function readJson<T>(path: string, fallback: T): T {
  try {
    if (existsSync(path)) return JSON.parse(readFileSync(path, 'utf-8')) as T
  } catch {
    /* corrupted state file: fall back to defaults */
  }
  return fallback
}

const SETTINGS_PATH = () => userDataPath('ai-settings.json')

// Dev-only automation hooks: a fixed CDP port for driving the app from test
// scripts, and a workbook path that bypasses the native file dialog.
const debugPort = app.isPackaged ? undefined : process.env.XLSX_DEBUG_PORT
if (debugPort) app.commandLine.appendSwitch('remote-debugging-port', debugPort)
let forcedWorkbookPath = app.isPackaged ? undefined : process.env.XLSX_OPEN_PATH
/** shell-queued workbook paths keyed by tab webContents id: a multi-select Open
 * creates several sheets tabs at once, so the path must be bound to its own tab
 * (a single global would be overwritten by the next iteration). One-shot, unlike
 * the sticky dev env/capture-server path above. */
const queuedWorkbookPaths = new Map<number, string>()
/** the last opened path per tab (shell-queued or picked), kept after the open
 * consumed it: the opening screen's Retry queues it again */
const lastOpenedWorkbookPaths = createOpenRetryPaths()

/** remember the workbook a tab opens (shell queue or picker) for Retry */
function rememberOpenedWorkbook(contents: WebContents, path: string): void {
  lastOpenedWorkbookPaths.remember(contents.id, path, () =>
    contents.once('destroyed', () => {
      queuedWorkbookPaths.delete(contents.id)
      lastOpenedWorkbookPaths.forget(contents.id)
    }),
  )
}

/** queue a workbook this tab's first selectWorkbook call opens without a dialog (shell routing) */
export function queueWorkbookForView(contents: WebContents, path: string): void {
  queuedWorkbookPaths.set(contents.id, path)
  rememberOpenedWorkbook(contents, path)
}

/** is the active tab still waiting for the renderer to consume a shell-queued workbook? */
export function hasActiveQueuedWorkbook(): boolean {
  return activeSheetsWebContents !== null && queuedWorkbookPaths.has(activeSheetsWebContents.id)
}

/** set by shell for home:new-sheet: renderer opens blank workbook instead of demo */
let pendingNewBlank = false

/** signal the next sheets renderer to open a new blank workbook (shell mode only) */
export function setSheetsNewBlank(): void {
  pendingNewBlank = true
}

export interface SheetsAiPresetPayload {
  text: string
  autoRun?: boolean
  displayText?: string
}

/** Home / My AI preset waiting for a sheets tab */
const pendingSheetsAiPresets = new Map<number, SheetsAiPresetPayload>()

export function queueSheetsAiPreset(wcId: number, preset: SheetsAiPresetPayload): void {
  pendingSheetsAiPresets.set(wcId, preset)
}

// capturePage forces a renderer frame even when the window is occluded or on
// another Space, unlike CDP Page.captureScreenshot / macOS screencapture.
function startCaptureServer(): void {
  if (!debugPort) return
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1')
    if (url.pathname === '/open') {
      forcedWorkbookPath = url.searchParams.get('path') ?? undefined
      response.writeHead(200)
      response.end('ok')
      return
    }
    // Drives the File menu from test scripts: CDP input can't reach native
    // menu accelerators, and osascript focus-stealing is flaky.
    if (url.pathname === '/menu') {
      const action = url.searchParams.get('action')
      if (
        action === 'open' ||
        action === 'save' ||
        action === 'save-as' ||
        action === 'print' ||
        action === 'export-pdf' ||
        action === 'export-csv' ||
        action === 'undo' ||
        action === 'redo' ||
        action === 'select-all'
      ) {
        sendSheetsMenuAction(action)
        response.writeHead(200)
        response.end('ok')
      } else {
        response.writeHead(400)
        response.end('unknown action')
      }
      return
    }
    const webContents = getActiveSheetsWebContents()
    if (url.pathname !== '/capture' || !webContents) {
      response.writeHead(404)
      response.end()
      return
    }
    webContents
      .capturePage()
      .then((image) => {
        response.writeHead(200, { 'Content-Type': 'image/png' })
        response.end(image.toPNG())
      })
      .catch((error: unknown) => {
        response.writeHead(500)
        response.end(String(error))
      })
  })
  server.listen(Number(debugPort) + 1, '127.0.0.1')
}

const sidecarOpenResultSchema = workbookFileSchema.omit({
  sha256: true,
  readOnly: true,
})

export async function createSheetsWindow(
  options: { includeAiHandlers?: boolean } = {},
): Promise<BrowserWindow> {
  await getSessionSnapshotDirectory()
  const client = sidecar ?? new XlsxSidecarClient(resolveSidecarPath())
  sidecar = client
  client.start()
  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 720,
    minHeight: 550,
    show: false,
    title: 'UniWork Sheets',
    // Traffic lights sit inside the toolbar row.
    ...(process.platform === 'darwin' ? { titleBarStyle: 'hiddenInset' as const } : {}),
    webPreferences: {
      preload: runtime.preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  })
  mainWindow = window
  registerSheetsIpc()
  if (options.includeAiHandlers ?? true) registerSheetsAiIpc()
  if (options.includeAiHandlers ?? true) registerProjectIpc()
  registerSheetsSession(window.webContents, client)
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  if (!app.isPackaged) {
    window.webContents.on('console-message', (details) => {
      process.stderr.write(`[renderer:${details.level}] ${details.message}\n`)
    })
  }
  window.once('ready-to-show', () => window.show())
  window.on('close', (event) => {
    if (sheetsPendingEditCount(window.webContents.id) === 0) return
    event.preventDefault()
    void requestSheetsClose(window.webContents, window).then((proceed) => {
      // destroy() skips this handler on the way out (close() would re-enter
      // with the count possibly still non-zero after a discard).
      if (!proceed) {
        // vetoes any quit that was in flight
        resetSheetsShuttingDown()
        return
      }
      if (!window.isDestroyed()) window.destroy()
      // asking cancelled the quit; elsewhere the last window to go quits the app
      if (shutdownLatch.active && process.platform === 'darwin') app.quit()
    })
  })
  window.on('closed', () => {
    mainWindow = null
  })

  await window.loadURL(rendererUrl(runtime.rendererUrl, 'sheets'))
  return window
}

/** hidden export windows: webContents id -> the PDF path the renderer must write */
const headlessExportTargets = new Map<number, string>()
/** settled by 'sheets:headless-export-done' (or by the renderer dying) */
const headlessExportWaiters = new Map<number, (result: HeadlessSheetsReport) => void>()

interface HeadlessSheetsReport {
  ok: boolean
  error?: string
}

/** End a headless run early (a failure the renderer can never observe). */
function failHeadlessExport(wcId: number, message: string): void {
  const settle = headlessExportWaiters.get(wcId)
  if (!settle) return
  headlessExportWaiters.delete(wcId)
  settle({ ok: false, error: message })
}

/**
 * Render `input` to `outPath` with no visible window: a hidden sheets
 * renderer opens the workbook through the normal queued-open path, lays the
 * active sheet out with its Page Layout settings and prints via the existing
 * hidden print window (main/pdf-export.ts).
 */
export async function exportSheetsPdfHeadless(
  input: string,
  outPath: string,
  timeoutMs = 600_000,
): Promise<void> {
  const client = sidecar ?? new XlsxSidecarClient(resolveSidecarPath())
  sidecar = client
  client.start()
  const win = new BrowserWindow({
    show: false,
    width: 1440,
    height: 900,
    webPreferences: {
      preload: runtime.preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  })
  registerSheetsIpc()
  registerSheetsSession(win.webContents, client)
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event) => event.preventDefault())
  const wcId = win.webContents.id
  queueWorkbookForView(win.webContents, input)
  headlessExportTargets.set(wcId, outPath)
  setHiddenExport(wcId, true)
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const report = await new Promise<HeadlessSheetsReport>((resolve) => {
      headlessExportWaiters.set(wcId, resolve)
      win.webContents.on('render-process-gone', (_event, details) =>
        resolve({ ok: false, error: `sheets renderer stopped (${details.reason})` }),
      )
      timer = setTimeout(
        () => resolve({ ok: false, error: `sheets export timed out after ${timeoutMs}ms` }),
        timeoutMs,
      )
      void win.webContents.loadURL(rendererUrl(runtime.rendererUrl, 'sheets'))
    })
    if (!report.ok) throw new Error(report.error ?? 'sheets export failed')
  } finally {
    if (timer) clearTimeout(timer)
    headlessExportWaiters.delete(wcId)
    headlessExportTargets.delete(wcId)
    setHiddenExport(wcId, false)
    if (!win.isDestroyed()) win.destroy()
  }
}

/** tab-mode equivalent of createSheetsWindow: same runtime/IPC wiring, no BrowserWindow of its own. */
export function createSheetsView(
  options: { includeAiHandlers?: boolean; openingWorkbook?: boolean } = {},
): WebContentsView {
  const client = sidecar ?? new XlsxSidecarClient(resolveSidecarPath())
  sidecar = client
  client.start()
  const view = new WebContentsView({
    webPreferences: {
      preload: runtime.preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  })
  paintThemeSurfaceWhileLoading(view)
  registerSheetsIpc()
  if (options.includeAiHandlers ?? true) registerSheetsAiIpc()
  registerSheetsSession(view.webContents, client)
  view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  view.webContents.on('will-navigate', (event) => event.preventDefault())
  if (!app.isPackaged) {
    view.webContents.on('console-message', (details) => {
      process.stderr.write(`[renderer:${details.level}] ${details.message}\n`)
    })
  }
  // mode=tab: the shell's tab strip owns the traffic lights / caption buttons,
  // so the ribbon must not reserve space for them
  void view.webContents.loadURL(
    rendererUrl(runtime.rendererUrl, 'sheets', {
      mode: 'tab',
      ...(options.openingWorkbook ? { openingWorkbook: '1' } : {}),
    }),
  )
  return view
}

// ---- Chat attachments: local files parsed and fed to the agent (copied from
// the apps/docs docs-main attachment pipeline) ----

const {
  extensions: ATTACHMENT_EXTS,
  collectAttachments,
  extractAttachmentText,
} = createEditorAttachments(ATTACHMENT_IMAGE_EXTS, tm, parseFileToText)

const ATTACHMENT_IMAGE_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
}

/** Persists clipboard-pasted image bytes to a temp file (screenshots/bitmaps
 * without a local path); returns null for non-images or empty data */
let pastedImageSeq = 0
function savePastedImage(data: unknown, ext: unknown): string | null {
  const cleanExt = typeof ext === 'string' ? ext.toLowerCase() : ''
  if (!ATTACHMENT_IMAGE_EXTS.has(cleanExt)) return null
  const bytes =
    data instanceof ArrayBuffer
      ? Buffer.from(data)
      : ArrayBuffer.isView(data)
        ? Buffer.from(data.buffer, data.byteOffset, data.byteLength)
        : null
  if (!bytes || bytes.byteLength === 0) return null
  const dir = join(app.getPath('temp'), 'genoffice-pasted')
  mkdirSync(dir, { recursive: true })
  const stamp = new Date().toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-')
  const filePath = join(dir, `pasted-${stamp}-${++pastedImageSeq}.${cleanExt}`)
  writeFileSync(filePath, bytes)
  return filePath
}

// Close guard: the renderer mirrors its pending-save count here, used to show a
// save confirmation before closing the window/tab.
const pendingEditCounts = new Map<number, number>()
const closeSaveWaiters = new Map<number, (ok: boolean) => void>()
const trackedEditSenders = new Set<number>()
/** the renderer's own edit revision: it moves with every edit, also one that leaves the count as it is */
const editVersions = new Map<number, number>()
/** answered Don't Save: their recovery copy goes once they are closed, for the close can still be called off */
const givenUp = new Set<number>()

/** The close of these workbooks was called off: what was given up stays, with its recovery copy. */
export function keepSheetsWork(webContentsIds: readonly number[]): void {
  for (const id of webContentsIds) givenUp.delete(id)
}

/** An answer given about an older version does not cover the edits made since. */
export function sheetsEditVersion(webContentsId: number): number {
  return editVersions.get(webContentsId) ?? 0
}

/**
 * A quiet AutoSave leaves an unsaved new workbook's journal empty, but its work
 * still sits on no user-visible path: closing it is discarding it, so it counts.
 */
export function sheetsPendingEditCount(webContentsId: number): number {
  const pending = pendingEditCounts.get(webContentsId) ?? 0
  return pending > 0 ? pending : newWorkbooksWithWork(webContentsId).length
}

/** The tab's unsaved new workbooks that hold work outside the journal, by their would-be path. */
function newWorkbooksWithWork(webContentsId: number): string[] {
  return [...(sheetsTabs.get(webContentsId)?.sessions.values() ?? [])].flatMap((s) =>
    s.unsavedNew &&
    s.suggestSaveAs !== undefined &&
    (s.unsavedWork || pendingUnsavedNewRecoveryFor(s.suggestSaveAs))
      ? [s.suggestSaveAs]
      : [],
  )
}

/** Recovery copies File > Open was told not to save, by tab, kept until the picked workbook opens. */
const recoveryToDropOnOpen = new Map<number, { picked: string; copies: string[] }>()

/**
 * The work of a new workbook is given up (Don't Save, or an agent's discard):
 * drop its recovery copy, or the next launch opens the workbook and offers it.
 */
export function discardSheetsRecovery(contents: WebContents): void {
  dropNewWorkbookRecoveries(contents.id)
}

/** also those without a copy yet: one that is being written is then undone */
function dropNewWorkbookRecoveries(webContentsId: number): void {
  const entry = sheetsTabs.get(webContentsId)
  for (const s of entry?.sessions.values() ?? [])
    if (s.unsavedNew && s.suggestSaveAs !== undefined) forgetUnsavedNewRecovery(s.suggestSaveAs)
  if (entry?.swappingNew !== undefined) forgetUnsavedNewRecovery(entry.swappingNew)
}

/** The workbooks are closed for good: carries out a Don't Save. */
function dropGivenUpWork(webContentsId: number): void {
  if (!givenUp.delete(webContentsId)) return
  const entry = sheetsTabs.get(webContentsId)
  if (entry) entry.workDropped = true
  dropNewWorkbookRecoveries(webContentsId)
}

// On a quit the views are destroyed after this event, when the process may end first: a copy
// left then would stay, and the next launch would offer what the user gave up. Nothing can call
// the quit off any more here.
app.on('quit', () => [...givenUp].forEach(dropGivenUpWork))

/**
 * The app is quitting (quit menu, an update, SIGTERM from a restart/installer/killall,
 * SIGINT from a terminal). The close prompt then falls back to Cancel, never to Save
 * (see closePromptDefault).
 */
const shutdownLatch = new ShutdownLatch()

export function markSheetsShuttingDown(): void {
  shutdownLatch.mark()
}

/** The quit was vetoed: later closes are ordinary ones again. */
export function resetSheetsShuttingDown(): void {
  shutdownLatch.reset()
}

app.on('before-quit', markSheetsShuttingDown)
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    shutdownLatch.mark()
    app.quit()
  })
}

/**
 * Close guard for a sheets renderer: true means proceed with the close.
 * Clean → true; dirty → Save/Don't Save/Cancel dialog, during a quit too. Save asks the
 * renderer to run its journal save and waits for the outcome — a failed or canceled save
 * keeps the window open (the renderer already surfaced the error).
 */
export async function requestSheetsClose(
  contents: WebContents,
  parent?: BrowserWindow | null,
  /** called when the window may close with changes left unsaved */
  onDiscard?: () => void,
): Promise<boolean> {
  const count = sheetsPendingEditCount(contents.id)
  const decision = closeGuardDecision({
    pendingEdits: count,
    destroyed: contents.isDestroyed(),
  })
  if (decision === 'proceed') {
    // the renderer is gone: this yes leaves the edits unsaved, it is not "Save"
    if (count > 0) onDiscard?.()
    return true
  }
  // a tab and its window can close at once: one question, and its answer holds for both
  let answer = closeAnswers.get(contents.id)
  if (!answer) {
    answer = askSheetsClose(contents, parent, count).finally(() => closeAnswers.delete(contents.id))
    closeAnswers.set(contents.id, answer)
  }
  const result = await answer
  if (result === 'discard') onDiscard?.()
  return result !== 'stay'
}

type CloseAnswer = 'saved' | 'discard' | 'stay'
const closeAnswers = new Map<number, Promise<CloseAnswer>>()

async function askSheetsClose(
  contents: WebContents,
  parent: BrowserWindow | null | undefined,
  count: number,
): Promise<CloseAnswer> {
  givenUp.delete(contents.id)
  for (;;) {
    const quitting = shutdownLatch.active
    const quits = shutdownLatch.count
    const options = {
      // On macOS 'warning' shows the system warning triangle + app-icon badge
      type: 'warning' as const,
      message: tm('closeUnsavedMsg', { count }),
      detail: tm('closeUnsavedDetail'),
      buttons: [tm('menuSave'), tm('btnDontSave'), tm('btnCancel')],
      defaultId: closePromptDefault(quitting),
      cancelId: CLOSE_CANCEL,
      noLink: true,
    }
    const { response } =
      parent && !parent.isDestroyed()
        ? await dialog.showMessageBox(parent, options)
        : await dialog.showMessageBox(options)
    if (response === CLOSE_DISCARD) {
      givenUp.add(contents.id)
      return 'discard'
    }
    // a dialog the system took down can answer with no button at all: that is not "Save"
    if (response !== CLOSE_SAVE) return 'stay'
    // The window went away while the prompt was up: nothing is left to save from
    if (contents.isDestroyed()) return 'discard'
    // A quit came while Save was the default, called off since or not: it may have
    // answered for the person
    if (quitting || shutdownLatch.count === quits) break
  }
  return await new Promise<CloseAnswer>((resolve) => {
    const timer = setTimeout(() => {
      closeSaveWaiters.delete(contents.id)
      resolve('stay')
    }, 120_000)
    closeSaveWaiters.set(contents.id, (ok) => {
      clearTimeout(timer)
      resolve(ok ? 'saved' : 'stay')
    })
    contents.send(IPC_CHANNELS.closeSaveRequest)
  })
}

let coreIpcRegistered = false

export function registerSheetsIpc(): void {
  if (coreIpcRegistered) return
  coreIpcRegistered = true

  // G8-02: the author written into new threaded comments. The shell's single
  // source answers with the signed-in account's display name for a bound
  // workbook and the neutral constant otherwise — never the OS account name.
  // The renderer names its open workbook session, so the answer follows that
  // session's user-visible file through Save As / reopen / CSV import.
  ipcMain.handle(IPC_CHANNELS.userDisplayName, (event, sessionId: unknown): string =>
    workbookCommentAuthor(sessionFor(event).sessions, sessionId),
  )

  // EL-1(b) fix6 (VEL-2 / Addendum 1): bound / read-only state of the sender's
  // open workbook session so the renderer can re-query on the lock ping.
  ipcMain.handle(IPC_CHANNELS.uniworkState, (event) => {
    const entry = sheetsTabs.get(event.sender.id)
    const session = entry ? displayedSession(entry) : undefined
    const path = session ? sessionDocumentPath(session) : null
    return {
      bound: uniworkIsBound(path),
      readOnly: uniworkCaptureReadOnly(path),
      ...uniworkDocOrg(path),
    }
  })

  // EL-1(b) fix6 (VEL-1): explicit Save on a read-only bound workbook asks the
  // shell to explain the lock / view-only state (never writes, never fires hook).
  ipcMain.handle(IPC_CHANNELS.uniworkReadOnlySave, (event, filePath?: unknown) => {
    const entry = sheetsTabs.get(event.sender.id)
    if (!entry) return
    const shown = displayedSession(entry)
    const displayedPath = shown ? sessionDocumentPath(shown) : null
    const paths = [...entry.sessions.values()]
      .map((s) => sessionDocumentPath(s))
      .filter((p): p is string => typeof p === 'string' && p.length > 0)
    if (typeof filePath === 'string' && filePath.length > 0) {
      const matched = paths.find((p) => p === filePath || uniworkSamePath(p, filePath))
      if (!matched) return
      uniworkReadOnlySave(matched)
      return
    }
    if (displayedPath) uniworkReadOnlySave(displayedPath)
  })

  // Registered here (not in registerSheetsAiIpc, skipped in shell mode):
  // slides' ai:generate-image only exists once a slides view opens, so sheets
  // owns its channel the way pdf does.
  ipcMain.handle(
    IPC_CHANNELS.aiGenerateImage,
    (event, op: { prompt?: unknown; aspectRatio?: unknown }) =>
      generateImageTool(
        SETTINGS_PATH(),
        {
          prompt: String(op?.prompt ?? ''),
          ...(op?.aspectRatio ? { aspectRatio: String(op.aspectRatio) } : {}),
        },
        { mediaRoots: sheetsMediaRoots(event.sender.id) },
      ),
  )

  ipcMain.on(IPC_CHANNELS.recoveryPromptReply, (event, restore: unknown) => {
    recoveryPromptWaiters.get(event.sender.id)?.(restore === true ? 'restore' : 'discard')
  })

  ipcMain.on(IPC_CHANNELS.pendingEditsChanged, (event, count: unknown, revision: unknown) => {
    if (typeof count !== 'number' || !Number.isFinite(count) || count < 0) return
    const senderId = event.sender.id
    if (typeof revision === 'number' && revision !== sheetsEditVersion(senderId)) {
      editVersions.set(senderId, revision)
      givenUp.delete(senderId)
    }
    pendingEditCounts.set(senderId, Math.floor(count))
    if (!trackedEditSenders.has(senderId)) {
      trackedEditSenders.add(senderId)
      event.sender.once('destroyed', () => {
        trackedEditSenders.delete(senderId)
        pendingEditCounts.delete(senderId)
        editVersions.delete(senderId)
        closeSaveWaiters.get(senderId)?.(false)
        closeSaveWaiters.delete(senderId)
      })
    }
  })

  ipcMain.on(IPC_CHANNELS.closeSaveResult, (event, ok: unknown) => {
    const waiter = closeSaveWaiters.get(event.sender.id)
    if (!waiter) return
    closeSaveWaiters.delete(event.sender.id)
    waiter(ok === true)
  })

  // shared with the other editor modules — last (identical) registration wins
  ipcMain.removeHandler('app:get-language')
  ipcMain.handle('app:get-language', () => getUiLang())
  // number separators follow the OS region like Excel; a headless export is
  // read by scripts, so it keeps canonical notation on every machine
  ipcMain.removeHandler('sheets:get-number-locale')
  ipcMain.handle(
    'sheets:get-number-locale',
    () =>
      process.env.GENOFFICE_NUMBER_LOCALE ?? (isHeadlessMode() ? 'en-US' : app.getSystemLocale()),
  )
  // the same rule for month names, the long date and the default currency
  ipcMain.removeHandler('sheets:is-headless-export')
  ipcMain.handle('sheets:is-headless-export', () => isHeadlessMode())

  /** returns true once when shell opened this tab for a new blank workbook */
  ipcMain.handle('sheets:consume-new-blank', () => {
    if (pendingNewBlank) {
      pendingNewBlank = false
      return true
    }
    return false
  })

  ipcMain.handle('sheets:consume-ai-preset', (event): SheetsAiPresetPayload | null => {
    const preset = pendingSheetsAiPresets.get(event.sender.id) ?? null
    pendingSheetsAiPresets.delete(event.sender.id)
    return preset
  })

  /**
   * Is a shell-queued workbook still waiting to be opened? The shell's 'open'
   * nudge loop gives up after 30s; on slow dev cold starts (vite compiles the
   * renderer on demand) Univer mounts later than that and the queued path
   * would strand the tab as a blank in-memory workbook. The renderer polls
   * this once it is ready and triggers the open itself.
   */
  ipcMain.handle('sheets:has-queued-workbook', (event) => queuedWorkbookPaths.has(event.sender.id))

  /** Retry on a stalled opening screen: queue this tab's workbook again (false: none known) */
  ipcMain.handle('sheets:requeue-workbook', (event) => {
    const path = lastOpenedWorkbookPaths.get(event.sender.id)
    if (path === undefined) return false
    queuedWorkbookPaths.set(event.sender.id, path)
    return true
  })

  // ---- headless export mode (--headless-export) ----

  ipcMain.handle('sheets:consume-headless-export', (event): string | null => {
    const target = headlessExportTargets.get(event.sender.id) ?? null
    headlessExportTargets.delete(event.sender.id)
    return target
  })

  ipcMain.on('sheets:headless-export-done', (event, result: unknown) => {
    const settle = headlessExportWaiters.get(event.sender.id)
    if (!settle) return
    headlessExportWaiters.delete(event.sender.id)
    const state = result as { ok?: unknown; error?: unknown } | null
    settle({
      ok: state?.ok === true,
      ...(typeof state?.error === 'string' ? { error: state.error } : {}),
    })
  })

  /// `explicitPath` opens a known file without the picker or the shell queue.
  const openSelectedWorkbook = async (
    event: IpcMainInvokeEvent,
    explicitPath?: string,
    password?: string,
  ) => {
    const entry = sessionFor(event)
    if (password === undefined) delete entry.pendingPasswordPath
    let path = explicitPath ?? queuedWorkbookPaths.get(event.sender.id) ?? forcedWorkbookPath
    let picked = false
    // consume immediately (before the slow session open) so the shell's
    // retry loop stops re-sending 'open' for the same file
    queuedWorkbookPaths.delete(event.sender.id)
    if (!path) {
      const selection = await openFileDialog(event, {
        properties: ['openFile'],
        filters: [{ name: tm('filterSpreadsheets'), extensions: WORKBOOK_OPEN_PICKER_EXTENSIONS }],
      })
      if (selection.canceled || !selection.filePaths[0]) return null
      path = selection.filePaths[0]
      // a picked legacy .xls or OpenDocument .ods/.ots goes to the shell's converter route; only a
      // missing converter falls back (shell side) to the values-only open of an .xls
      if (/\.xls$/i.test(path) && legacyOpenHook?.(path)) return null
      picked = true
    }
    if (/\.(ods|ots)$/i.test(path)) {
      if (legacyOpenHook?.(path)) return null
      const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase()
      throw new Error(`Unsupported workbook: ${ext}`)
    }
    // Password first, recovery prompt second: the prompt's Restore/Discard
    // choice is consumed by prepareWorkbookForOpen, so asking for the
    // password (or rejecting a wrong one) must happen before it runs.
    // G5-04g: a locked working copy is refused before any byte of it is read.
    if (uniworkRefusesOpen(path)) return null
    // The workbook replaces the open one, so ask about unsaved edits first. A
    // call with a password is the second one for the same file.
    // Don't Save gives the open workbook up only once the picked one has
    // replaced it: a cancelled password prompt or a failed open leaves it open.
    const owner = event.sender.id
    if (password === undefined) {
      recoveryToDropOnOpen.delete(owner)
      const dontSave = (): void => {
        recoveryToDropOnOpen.set(owner, { picked: path, copies: newWorkbooksWithWork(owner) })
      }
      if (!(await requestSheetsClose(event.sender, dialogParent(event), dontSave))) return null
    }
    // Retry on a stalled open restarts this pick, not an earlier shell open
    if (picked) rememberOpenedWorkbook(event.sender, path)
    if (await isCfbWorkbookFile(path)) {
      const bytes = await readFile(path)
      if (isEncryptedOoxml(bytes)) {
        if (password === undefined) {
          entry.pendingPasswordPath = path
          return { passwordRequired: true as const, path }
        }
        await decryptOoxml(bytes, password)
      }
    }
    // A delimited import can take a while on a big file, so the renderer
    // watches its progress and can cancel it.
    // a superseded import may have left its bar standing; this open owns the
    // tab now, whether or not it will report anything itself
    const superseded = pendingImports.controllerFor(owner) !== undefined
    const importController = pendingImports.start(owner)
    if (superseded && !event.sender.isDestroyed())
      event.sender.send(IPC_CHANNELS.importProgress, null)
    // only a delimited import reports progress; a plain .xlsx never does,
    // and there is no bar to take down for it
    let reported = false
    const reportProgress = (progress: CsvImportProgress | null): void => {
      if (event.sender.isDestroyed()) return
      // an import that was replaced no longer owns the bar
      if (pendingImports.controllerFor(owner) !== importController) return
      if (progress === null) {
        if (!reported) return
        reported = false
      } else {
        reported = true
      }
      event.sender.send(IPC_CHANNELS.importProgress, progress)
    }
    let prepared: Awaited<ReturnType<typeof prepareWorkbookForOpen>>
    try {
      prepared = await prepareWorkbookForOpen(
        entry.client,
        path,
        event.sender,
        dialogParent(event),
        {
          // an export window must never ask about, or discard, crash recovery (it exports the saved file)
          skipRecoveryPrompt: headlessExportWaiters.has(event.sender.id),
          password,
          import: {
            onProgress: reportProgress,
            signal: importController.signal,
          },
        },
      )
    } catch (error) {
      // The user stopped the import: nothing opens, and it is not a failure
      // to report. The renderer already knows it asked for this.
      if (pendingImports.wasCancelled(importController)) return null
      if (password === undefined && error instanceof WorkbookPasswordError) {
        entry.pendingPasswordPath = path
        return { passwordRequired: true as const, path }
      }
      throw error
    } finally {
      // the import is over (done, failed or cancelled): the bar must not
      // stand into the next open; reportProgress drops this for a
      // superseded import, so finish comes after
      reportProgress(null)
      pendingImports.finish(owner, importController)
    }
    // G5-04g / declined import: a locked working copy or a declined .ods
    // conversion opens nothing
    if (prepared === null) return null
    // The recovery prompt (or the file dialog / import conversion) can outlive
    // the tab: once the renderer is destroyed, its 'destroyed' handler has
    // already run closeAllSessions and dropped the tab entry, so a session
    // opened now would never be closed and its snapshot would leak.
    if (event.sender.isDestroyed()) {
      await discardPreparedOpen(prepared)
      return null
    }
    let result: WorkbookFile | null
    try {
      result = await openWorkbookSession(entry.client, prepared.openPath, entry.sessions, {
        suggestSaveAs: prepared.suggestSaveAs,
        csvImport: prepared.csvImport,
        csvSourcePath: prepared.csvSourcePath,
        emptyCsv: prepared.emptyCsv,
        importTempDir: prepared.importTempDir,
        restoreTarget: prepared.restoreTarget,
        emptySource: prepared.emptySource,
        unsavedNew: prepared.unsavedNew,
        unsavedWork: prepared.unsavedWork,
        password,
        progressive: true,
      })
    } catch (error) {
      await discardPreparedOpen(prepared)
      if (password === undefined && error instanceof WorkbookPasswordError) {
        entry.pendingPasswordPath = path
        return { passwordRequired: true as const, path }
      }
      throw error
    }
    // G5-04g: a refused working copy never opened a session; report it as such
    if (result === null) return null
    // The sidecar open itself can also outlive the tab after the pre-open
    // check. Close the newly registered session instead of stranding it in
    // the detached entry map.
    if (event.sender.isDestroyed()) {
      const session = entry.sessions.get(result.sessionId)
      entry.sessions.delete(result.sessionId)
      if (session !== undefined) {
        await cleanupSessionResources({
          tempRoot: app.getPath('temp'),
          snapshotPath: session.snapshotPath,
          importTempDir: session.importTempDir,
          closeSidecar: () => entry.client.close(result.sessionId),
        })
      }
      return null
    }
    // only the open that was asked about: another file leaves the copies of a
    // workbook that is still open
    const dropped = recoveryToDropOnOpen.get(owner)
    if (dropped?.picked === path) {
      dropped.copies.forEach(forgetUnsavedNewRecovery)
      recoveryToDropOnOpen.delete(owner)
    }
    delete entry.pendingPasswordPath
    entry.pickedLinkSources.clear()
    entry.displayedSessionId = result.sessionId
    entry.workbook += 1
    // an unsaved new workbook's tab already shows the untitled name; its temp
    // backing path must not become a recent file
    if (!prepared.unsavedNew) workbookOpenedHook?.(event.sender, path)
    return result
  }

  // The renderer cancels a delimited import that is taking too long; the
  // conversion throws and nothing opens.
  ipcMain.handle(IPC_CHANNELS.cancelImport, (event) => {
    pendingImports.cancel(event.sender.id)
  })

  ipcMain.handle(IPC_CHANNELS.selectWorkbook, async (event) => {
    try {
      const result = await openSelectedWorkbook(event)
      if (result !== null && 'passwordRequired' in result) {
        failHeadlessExport(event.sender.id, 'the input workbook is password-protected')
      }
      return result
    } catch (err) {
      // A headless export has no dialog to report a failed open through, and
      // its renderer would poll to the deadline waiting for a workbook that
      // will never arrive — settle the run with the real reason instead.
      failHeadlessExport(event.sender.id, `the input workbook did not open (${String(err)})`)
      throw err
    }
  })

  ipcMain.handle(IPC_CHANNELS.openEncryptedWorkbook, async (event, input: unknown) => {
    const { path, password } = z
      .object({ path: z.string().min(1), password: z.string().min(1) })
      .parse(input)
    if (sessionFor(event).pendingPasswordPath !== path)
      throw new Error('No password prompt for this file.')
    if (!existsSync(path)) return { failure: 'missing' as const }
    const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase()
    if (!WORKBOOK_EXTS.has(ext)) throw new Error(`Unsupported workbook: ${ext}`)
    try {
      return await openSelectedWorkbook(event, path, password)
    } catch (error) {
      console.warn('encrypted workbook did not open', error)
      return encryptedOpenProblem(error)
    }
  })

  ipcMain.handle(IPC_CHANNELS.updateWorkbookPassword, async (event, input: unknown) => {
    const request = z
      .object({
        sessionId: z.string().uuid(),
        newPassword: z.string().min(1).max(1024),
      })
      .strict()
      .parse(input)
    const entry = sessionFor(event)
    return inTurn(entry, () => changePassword(entry, request))
  })

  const changePassword = async (
    entry: SheetsTabSession,
    { sessionId: requested, newPassword }: { sessionId: string; newPassword: string },
  ) => {
    const sessionId = liveSessionId(entry, requested)
    const session = entry.sessions.get(sessionId)
    if (!session) throw new Error('Unknown workbook session.')
    if (session.password === undefined) {
      throw new Error('This workbook is not protected by an open password.')
    }
    const documentPath = sessionDocumentPath(session)
    if (uniworkIsReadOnly(documentPath)) throw new Error(PASSWORD_CHANGE_READ_ONLY_REFUSED)
    if (uniworkIsBound(documentPath)) throw new Error(PASSWORD_CHANGE_UNIWORK_REFUSED)
    // session.path is the recovery copy here; the original would keep the old password
    if (session.restoreTarget !== undefined) throw new Error(PASSWORD_CHANGE_RESTORED_REFUSED)

    const currentSha = await hashIfPresent(session.path)
    if (currentSha !== undefined && currentSha !== session.sha256) {
      return { failure: 'changed-on-disk' as const }
    }

    const encryptedBytes = encryptOoxml(await readFile(session.snapshotPath), newPassword)
    await atomicWriteFile(session.path, encryptedBytes)
    const sha256 = createHash('sha256').update(encryptedBytes).digest('hex')
    // closed meanwhile, or read from another copy: only what was written here is new
    const current = entry.sessions.get(sessionId)
    if (current) entry.sessions.set(sessionId, { ...current, password: newPassword, sha256 })
    clearWorkbookRecovery(session.path)
    return { sha256, fileBytes: encryptedBytes.byteLength, passwordProtected: true as const }
  }

  /** Opens `prior` again after the engine died, as the same kind of session. */
  const reopenWorkingCopy = async (
    event: Electron.IpcMainInvokeEvent,
    prior: SessionInfo,
  ): Promise<WorkbookFile | null> => {
    const entry = sessionFor(event)
    const priorId = entry.displayedSessionId!
    if (!existsSync(prior.path)) throw new Error('Workbook file not found.')
    // importTempDir stays out of the options: a failed open removes it, and it
    // holds the only copy the user's unsaved work can still be opened from
    const result = await openWorkbookSession(entry.client, prior.path, entry.sessions, {
      // Its own bytes again: the unsaved edits were made on these. The file may hold
      // them already, written by a save that the workbook has gone on from.
      snapshot: prior,
      progressive: prior.suggestSaveAs === undefined && prior.csvSourcePath === undefined,
      suggestSaveAs: prior.suggestSaveAs,
      csvImport: prior.csvImport,
      csvSourcePath: prior.csvSourcePath,
      restoreTarget: prior.restoreTarget,
      emptySource: prior.emptySource,
      unsavedNew: prior.unsavedNew,
      unsavedWork: prior.unsavedWork,
      password: prior.password,
    })
    if (result === null) return null
    const reopened = entry.sessions.get(result.sessionId)
    // closed, or another workbook opened in its place, while this one was read: it is
    // nobody's. Its directory went with the prior session, or goes with the tab.
    const live = entry.sessions.get(priorId)
    if (
      reopened === undefined ||
      live === undefined ||
      entry.displayedSessionId !== priorId ||
      event.sender.isDestroyed()
    ) {
      entry.sessions.delete(result.sessionId)
      if (reopened === undefined) return null
      await cleanupSessionResources({
        tempRoot: app.getPath('temp'),
        snapshotPath: reopened.snapshotPath,
        importTempDir: event.sender.isDestroyed() ? prior.importTempDir : undefined,
        closeSidecar: () => entry.client.close(result.sessionId),
      })
      return null
    }
    // The live session says what the workbook is: where it saves to, and by which
    // digests the next save notices an outside change. Only the copy it reads from is new.
    entry.sessions.set(result.sessionId, { ...live, snapshotPath: reopened.snapshotPath })
    // The new session stands in for the dead one, which would otherwise count as
    // another unsaved workbook of this tab. The directory and the recovery copy
    // now belong to the new session, all of it before the next wait.
    const held = heldSaveOf(entry, priorId)
    if (held?.kept === priorId) held.kept = result.sessionId
    // a save that is still sent under the old id finds its session, and its cells
    entry.recoveredAs.set(priorId, result.sessionId)
    entry.sessions.delete(priorId)
    entry.displayedSessionId = result.sessionId
    await cleanupSessionResources({
      tempRoot: app.getPath('temp'),
      snapshotPath: live.snapshotPath,
      importTempDir: undefined,
      closeSidecar: () => entry.client.close(priorId),
    })
    return result
  }

  ipcMain.handle(IPC_CHANNELS.reopenWorkbook, async (event, path: unknown) => {
    const validated = z.string().min(1).parse(path)
    // A crash re-open targets the file the user already has open, so a
    // missing/deleted file is a real failure rather than a reason to pop the
    // picker at someone who did not ask to open anything.
    const entry = sessionFor(event)
    const priorId = entry.displayedSessionId
    const priorSession = displayedSession(entry)
    // a crash re-open reopens THIS view's own workbook — the path was issued
    // by main at open time; anything else is an arbitrary open attempt
    if (
      priorId === null ||
      !priorSession ||
      ![
        priorSession.path,
        priorSession.restoreTarget,
        heldSaveOf(entry, priorId)?.knownAs,
      ].includes(validated)
    )
      throw new Error('Workbook is not open in this view.')
    return inTurn(entry, async () => {
      // a save that ran first may have given it another place, or closed it
      const current = displayedSession(entry)
      if (current === undefined || entry.displayedSessionId !== priorId) return null
      return reopenWorkingCopy(event, current)
    })
  })

  // Merge sources: same open pipeline as selectWorkbook, but multi-select,
  // never consuming the shell's queued open path and never retitling the tab
  // (workbookOpenedHook) — these sessions exist only to be read from and
  // closed by the renderer's merge routine.
  /** Open the given spreadsheet paths as merge-source sessions; cleans up
   *  everything already opened when a later file fails or the tab dies. */
  const openMergeSources = async (
    event: Electron.IpcMainInvokeEvent,
    paths: readonly string[],
  ): Promise<unknown[] | null> => {
    const entry = sessionFor(event)
    const opened: { sessionId: string }[] = []
    const closeOpened = async () => {
      for (const { sessionId } of opened) {
        const session = entry.sessions.get(sessionId)
        entry.sessions.delete(sessionId)
        if (session !== undefined) {
          await cleanupSessionResources({
            tempRoot: app.getPath('temp'),
            snapshotPath: session.snapshotPath,
            importTempDir: session.importTempDir,
            closeSidecar: () => entry.client.close(sessionId),
          })
        }
      }
    }
    try {
      for (const path of paths) {
        const prepared = await prepareWorkbookForOpen(
          entry.client,
          path,
          event.sender,
          dialogParent(event),
          { skipRecoveryPrompt: true },
        )
        // G5-04g: a refused merge source is skipped, like a refused open
        if (prepared === null) continue
        if (event.sender.isDestroyed()) {
          await discardPreparedOpen(prepared)
          break
        }
        const result = await openWorkbookSession(entry.client, prepared.openPath, entry.sessions, {
          suggestSaveAs: prepared.suggestSaveAs,
          csvImport: prepared.csvImport,
          csvSourcePath: prepared.csvSourcePath,
          importTempDir: prepared.importTempDir,
          restoreTarget: prepared.restoreTarget,
          emptySource: prepared.emptySource,
          unsavedNew: prepared.unsavedNew,
        })
        // G5-04g: a refused merge source opened no session; skip it rather than
        // register a phantom entry
        if (result === null) continue
        opened.push(result)
        if (event.sender.isDestroyed()) break
      }
    } catch (error) {
      // a later file failing must not strand the sessions already opened
      await closeOpened()
      throw error
    }
    if (event.sender.isDestroyed()) {
      await closeOpened()
      return null
    }
    return opened.length > 0 ? opened : null
  }

  ipcMain.handle(IPC_CHANNELS.selectWorkbooksForMerge, async (event) => {
    const selection = await openFileDialog(event, {
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: tm('filterSpreadsheets'), extensions: WORKBOOK_FILTER_EXTENSIONS }],
    })
    if (selection.canceled || selection.filePaths.length === 0) return null
    return openMergeSources(event, selection.filePaths)
  })

  const MERGE_SOURCE_EXTS = WORKBOOK_EXTS
  ipcMain.handle(IPC_CHANNELS.openWorkbooksForMerge, async (event, input: unknown) => {
    const paths = z.array(z.string().min(1)).min(1).max(20).parse(input)
    // merge sources arrive as this view's chat attachments (pick/drop/paste —
    // all ledger-recorded); a path outside the ledger is not a merge source
    // this view's user put in front of the app
    for (const path of paths) {
      if (!viewHasFile(event.sender, path))
        throw new Error('Merge source is not attached to this view.')
    }
    for (const path of paths) {
      const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase()
      if (!MERGE_SOURCE_EXTS.has(ext)) throw new Error(`Unsupported merge source: ${ext}`)
      if (!existsSync(path)) throw new Error('Merge source not found.')
    }
    // Mind reads what it merges, and the copied cells lose their marks: no file is
    // opened when one of them hides a cell or cannot be read
    for (const path of paths) {
      if (/\.[ct]sv$/i.test(path)) continue
      if (await mayHideCells(await readFile(path)).catch(() => true))
        throw new Error(
          `"${basename(path)}" has cells hidden from the AI, or it cannot be told whether it has, so none of the workbooks was merged.`,
        )
    }
    return openMergeSources(event, paths)
  })

  ipcMain.handle(IPC_CHANNELS.readWorkbookRange, async (event, input: unknown) => {
    const entry = sessionFor(event)
    const request = workbookRangeRequestSchema.parse(input)
    if (!entry.sessions.has(request.sessionId)) throw new Error('Unknown workbook session.')
    const result = await entry.client.readRange(request)
    return workbookRangeResultSchema.parse(result)
  })

  ipcMain.handle(IPC_CHANNELS.readWorkbookFormulas, async (event, input: unknown) => {
    const entry = sessionFor(event)
    const request = workbookFormulaCellsRequestSchema.parse(input)
    if (!entry.sessions.has(request.sessionId)) throw new Error('Unknown workbook session.')
    const result = await entry.client.readFormulaCells(request)
    return workbookFormulaCellsResultSchema.parse(result)
  })

  ipcMain.handle(IPC_CHANNELS.filterWorkbookRows, async (event, input: unknown) => {
    const entry = sessionFor(event)
    const request = workbookFilterRequestSchema.parse(input)
    if (!entry.sessions.has(request.sessionId)) throw new Error('Unknown workbook session.')
    return workbookFilterResultSchema.parse(await entry.client.filterRows(request))
  })

  ipcMain.handle(IPC_CHANNELS.findWorkbookCells, async (event, input: unknown) => {
    const entry = sessionFor(event)
    const request = workbookFindCellsRequestSchema.parse(input)
    if (!entry.sessions.has(request.sessionId)) throw new Error('Unknown workbook session.')
    const result = await entry.client.findCells(request)
    return workbookFindCellsResultSchema.parse(result)
  })

  ipcMain.handle(IPC_CHANNELS.readWorkbookRowOutline, async (event, input: unknown) => {
    const entry = sessionFor(event)
    const request = workbookFormulaCellsRequestSchema.parse(input)
    if (!entry.sessions.has(request.sessionId)) throw new Error('Unknown workbook session.')
    const result = await entry.client.readRowOutline(request)
    return workbookRowOutlineResultSchema.parse(result)
  })

  // IronCalc recalculation: sheet ids resolve through the session's file
  // sheet names, so the renderer never sees paths and sheets added this
  // session (no file part) fail closed before reaching the engine.
  const sidecarRecalcResultSchema = z
    .object({
      cells: z.array(
        z
          .object({
            sheet: z.string(),
            row: z.number().int().nonnegative(),
            column: z.number().int().nonnegative(),
            formatted: z.string(),
            number: z.number().optional(),
            boolean: z.boolean().optional(),
            isError: z.boolean().optional(),
            isFormula: z.boolean(),
          })
          .strict(),
      ),
      cached: z.boolean().optional(),
    })
    .strict()
  // Resolve the renderer's session against the displayed workbook and its
  // current policy, including after asynchronous query and external-link reads.
  const activeWorkbookSession = (
    entry: SheetsTabSession,
    id: string,
    write = false,
  ): SessionInfo => {
    const session = displayedSession(entry)
    if (!session || entry.displayedSessionId !== id)
      throw new Error('Workbook is no longer displayed.')
    const path = sessionDocumentPath(session)
    if (uniworkIsLocked(path) || (write && uniworkIsReadOnly(path)))
      throw new Error('Workbook is not available for this operation.')
    return session
  }
  const sourceAllowed = (entry: SheetsTabSession, session: SessionInfo, path: string): boolean =>
    !uniworkIsBound(path) &&
    !uniworkRefusesOpen(path) &&
    (!uniworkIsBound(sessionDocumentPath(session)) ||
      [...entry.pickedLinkSources].some((p) => uniworkSamePath(p, path)))
  const pickPath = (entry?: SheetsTabSession): string | null => {
    if (!entry || entry.webContents.isDestroyed()) return null
    const session = displayedSession(entry)
    const path = session && sessionDocumentPath(session)
    return path && !uniworkIsBound(path) && !uniworkIsLocked(path) ? path : null
  }
  ipcMain.handle(IPC_CHANNELS.listExternalLinks, async (event, input: unknown) => {
    const entry = sessionFor(event)
    const request = externalLinksRequestSchema.parse(input)
    const session = activeWorkbookSession(entry, request.sessionId)
    const result = await entry.client.listExternalLinks({ path: session.path })
    return externalLinksResultSchema.parse(result)
  })
  ipcMain.handle(IPC_CHANNELS.updateExternalLinks, async (event, input: unknown) => {
    const entry = sessionFor(event)
    const request = externalLinksRequestSchema.parse(input)
    const session = activeWorkbookSession(entry, request.sessionId, true)
    // The saved file is what the update must read: the panel saves before it
    // asks, so the on-disk bytes match the grid the values are applied to.
    const listing = await entry.client.listExternalLinks({ path: session.path })
    const allowedSources = await approvedLinkSources(listing.links, (p) =>
      sourceAllowed(entry, session, p),
    )
    activeWorkbookSession(entry, request.sessionId, true)
    const result = await entry.client.updateExternalLinks({ path: session.path, allowedSources })
    activeWorkbookSession(entry, request.sessionId, true)
    return externalLinksUpdateResultSchema.parse(result)
  })
  // The formula cells referencing each [n] link, with the value a Break would
  // freeze them at: the file-level usage scan, not the model's view.
  ipcMain.handle(IPC_CHANNELS.readExternalLinkUsage, async (event, input: unknown) => {
    const entry = sessionFor(event)
    const request = externalLinksRequestSchema.parse(input)
    const session = activeWorkbookSession(entry, request.sessionId, true)
    return entry.client.readExternalLinkUsage({ path: session.path })
  })
  // Change Source's file picker: the host picks the new source file itself, the
  // renderer only names the link it belongs to.
  ipcMain.handle(IPC_CHANNELS.selectExternalLinkSource, async (event) => {
    const entry = sessionFor(event)
    const id = entry.displayedSessionId
    if (!id) return null
    activeWorkbookSession(entry, id, true)
    const workbook = entry.workbook
    const selection = await openFileDialog(event, {
      properties: ['openFile'],
      filters: [{ name: tm('filterSpreadsheets'), extensions: WORKBOOK_FILTER_EXTENSIONS }],
    })
    if (selection.canceled || selection.filePaths.length === 0) return null
    // a save meanwhile gives the same workbook another session
    if (entry.workbook !== workbook || !entry.displayedSessionId) return null
    activeWorkbookSession(entry, entry.displayedSessionId, true)
    const picked = selection.filePaths[0]
    if (!picked || uniworkIsBound(picked) || uniworkRefusesOpen(picked)) return null
    entry.pickedLinkSources.add(picked)
    return picked
  })
  // ── cross-workbook range picking (genoffice#2109) ──────────────────────
  // One pick armed at a time: the tab editing a formula arms it, the user
  // clicks a range in another workbook's tab, that tab reports the
  // selection, and main relays it back and re-activates the editor.
  let pendingWorkbookPick: {
    pickId: string
    sourceWcId: number
    targetWcId: number
    sourceSession: string
    targetSession: string
  } | null = null
  const broadcastPickCancelled = (pickId: string, exceptWcId: number): void => {
    for (const entry of sheetsTabs.values()) {
      if (entry.webContents.id === exceptWcId || entry.webContents.isDestroyed()) continue
      entry.webContents.send(IPC_CHANNELS.workbookPickCancelled, { pickId })
    }
  }
  ipcMain.handle(IPC_CHANNELS.listWorkbookTabs, async (event) => {
    const owner = sessionFor(event)
    const session = displayedSession(owner)
    if (!session || !pickPath(owner)) return { tabs: [] }
    const { links } = await owner.client.listExternalLinks({ path: session.path })
    if (displayedSession(owner) !== session || !pickPath(owner)) return { tabs: [] }
    return {
      tabs: [...sheetsTabs.values()].flatMap((entry) => {
        const path = pickPath(entry)
        return entry !== owner && path && links.some((link) => uniworkSamePath(link.source, path))
          ? [{ wcId: entry.webContents.id, name: basename(path), path }]
          : []
      }),
    }
  })
  ipcMain.handle(IPC_CHANNELS.armWorkbookPick, async (event, input: unknown) => {
    const { wcId } = z.object({ wcId: z.number().int() }).strict().parse(input)
    const owner = sessionFor(event)
    const target = sheetsTabs.get(wcId)
    const left = displayedSession(owner)
    const right = target && displayedSession(target)
    const path = pickPath(target)
    if (!left || !right || !path || owner === target || !pickPath(owner))
      throw new Error('Workbook tab unavailable.')
    const { links } = await owner.client.listExternalLinks({ path: left.path })
    if (
      !links.some((link) => uniworkSamePath(link.source, path)) ||
      displayedSession(owner) !== left ||
      !target ||
      displayedSession(target) !== right ||
      !pickPath(owner) ||
      !pickPath(target)
    )
      throw new Error('Linked workbook is no longer available.')
    const pickId = 'pick-' + randomUUID()
    if (pendingWorkbookPick) broadcastPickCancelled(pendingWorkbookPick.pickId, event.sender.id)
    pendingWorkbookPick = {
      pickId,
      sourceWcId: event.sender.id,
      targetWcId: wcId,
      sourceSession: owner.displayedSessionId!,
      targetSession: target.displayedSessionId!,
    }
    // only the tab holding the selected link's source workbook is armed
    if (target && wcId !== event.sender.id && !target.webContents.isDestroyed()) {
      target.webContents.send(IPC_CHANNELS.workbookPickArmed, { pickId })
    }
    return { pickId }
  })
  ipcMain.handle(IPC_CHANNELS.sendWorkbookPickSelection, (event, input: unknown) => {
    const selection = workbookPickSelectionSchema.parse(input)
    const pending = pendingWorkbookPick
    // only the tab the pick was armed against answers
    if (!pending || pending.pickId !== selection.pickId || event.sender.id !== pending.targetWcId)
      return
    pendingWorkbookPick = null
    const source = sheetsTabs.get(pending.sourceWcId)
    const target = sheetsTabs.get(pending.targetWcId)
    if (
      !pickPath(target) ||
      target?.displayedSessionId !== pending.targetSession ||
      !pickPath(source) ||
      source?.displayedSessionId !== pending.sourceSession
    ) {
      broadcastPickCancelled(pending.pickId, -1)
      return
    }
    if (source && !source.webContents.isDestroyed()) {
      source.webContents.send(IPC_CHANNELS.workbookPickSelected, selection)
    }
    broadcastPickCancelled(pending.pickId, pending.sourceWcId)
    activateTabHook?.(pending.sourceWcId)
  })
  ipcMain.handle(IPC_CHANNELS.cancelWorkbookPick, (event, input: unknown) => {
    const { pickId } = z
      .object({ pickId: z.string().min(1) })
      .strict()
      .parse(input)
    if (
      !pendingWorkbookPick ||
      pendingWorkbookPick.pickId !== pickId ||
      ![pendingWorkbookPick.sourceWcId, pendingWorkbookPick.targetWcId].includes(event.sender.id)
    )
      return
    pendingWorkbookPick = null
    broadcastPickCancelled(pickId, event.sender.id)
  })
  // The preload sends this one (fire-and-forget): handle() would make the
  // renderer's send() a no-op. The renderer names a link index of its session,
  // never a path, so Locate resolves the source from the session's own listing.
  ipcMain.on(IPC_CHANNELS.revealLinkSource, (event, input: unknown) => {
    void (async () => {
      const request = externalLinkRevealRequestSchema.safeParse(input)
      const entry = sheetsTabs.get(event.sender.id)
      if (!request.success || !entry) return
      const session = entry.sessions.get(request.data.sessionId)
      if (!session) return
      try {
        const listing = await entry.client.listExternalLinks({ path: session.path })
        const source = listing.links.find((link) => link.index === request.data.index)?.source
        // Reveal only real files: a missing source is a silent no-op.
        if (
          !source ||
          displayedSession(entry) !== session ||
          uniworkIsLocked(sessionDocumentPath(session))
        )
          return
        const allowed = await approvedLinkSources([{ source }], (p) =>
          sourceAllowed(entry, session, p),
        )
        if (!allowed[source] || displayedSession(entry) !== session) return
        shell.showItemInFolder(source)
      } catch {
        // Locate is best-effort: a sidecar failure changes nothing on disk
      }
    })()
  })
  ipcMain.handle(IPC_CHANNELS.recalcWorkbook, async (event, input: unknown) => {
    const entry = sessionFor(event)
    const request = workbookRecalcRequestSchema.parse(input)
    const session = entry.sessions.get(request.sessionId)
    if (!session) throw new Error('Unknown workbook session.')
    const fileSheetName = (sheetId: string): string => {
      const name = session.sheetNames.get(sheetId)
      if (name === undefined) throw new Error(`Unknown sheet for recalculation: ${sheetId}`)
      return name
    }
    const result = sidecarRecalcResultSchema.parse(
      await entry.client.recalcCells({
        // The snapshot, not the live path: recalculated values are painted on
        // the session's grid (and saved into its formula cells), so they must
        // come from the session's own bytes even if the file changed on disk.
        path: session.snapshotPath,
        edits: request.edits.map((edit) => ({
          sheet: fileSheetName(edit.sheetId),
          row: edit.row,
          column: edit.column,
          input: edit.input,
        })),
        reads: request.reads.map((read) => ({
          sheet: fileSheetName(read.sheetId),
          range: read.range,
        })),
      }),
    )
    const idsByName = new Map([...session.sheetNames].map(([id, name]) => [name, id]))
    return workbookRecalcResultSchema.parse({
      cells: result.cells.flatMap((cell) => {
        const sheetId = idsByName.get(cell.sheet)
        if (sheetId === undefined) return []
        return [
          {
            sheetId,
            row: cell.row,
            column: cell.column,
            formatted: cell.formatted,
            ...(cell.number === undefined ? {} : { number: cell.number }),
            ...(cell.boolean === undefined ? {} : { boolean: cell.boolean }),
            ...(cell.isError ? { isError: true } : {}),
            isFormula: cell.isFormula,
          },
        ]
      }),
    })
  })

  ipcMain.handle(IPC_CHANNELS.readWorkbookMedia, async (event, input: unknown) => {
    const entry = sessionFor(event)
    const request = workbookMediaRequestSchema.parse(input)
    if (!entry.sessions.has(request.sessionId)) throw new Error('Unknown workbook session.')
    const result = await entry.client.readMedia(request)
    return workbookMediaResultSchema.parse(result)
  })

  ipcMain.handle(
    IPC_CHANNELS.openEmbeddedObject,
    async (event, input: unknown): Promise<WorkbookOpenObjectResult> => {
      const entry = sessionFor(event)
      const request = workbookOpenObjectRequestSchema.parse(input)
      if (!entry.sessions.has(request.sessionId)) throw new Error('Unknown workbook session.')
      const tempRoot = app.getPath('temp')
      const staging = join(tempRoot, EMBEDDED_COPIES_DIR, randomUUID())
      try {
        await mkdir(staging, { recursive: true })
        const held = oleObjectInfoSchema.parse(
          await entry.client.oleObject({
            sessionId: request.sessionId,
            visualId: request.visualId,
            outputDir: staging,
          }),
        )
        if (held.source === 'linked') return 'linked'
        if (held.source !== 'embedded' || !held.part || !held.path) return 'unreadable'
        const file = readEmbeddedFile(
          held.part,
          held.progId,
          await readFile(held.path),
          MAX_EMBEDDED_FILE_BYTES,
        )
        if (!file) return 'unreadable'
        const parent = hostWindowFor(event.sender)
        return await openEmbeddedCopy(file, request.labels, {
          tempRoot,
          say: async (options) =>
            (parent
              ? await dialog.showMessageBox(parent, options)
              : await dialog.showMessageBox(options)
            ).response,
          // asked only for what an app here takes: the router answers anything else with a dialog
          openInSuite: (path) =>
            SUITE_OPENS.test(path) &&
            !isHeadlessMode() &&
            runtime.openGeneratedPath?.(path) === true,
          openWithSystem: (path) => shell.openPath(path),
        })
      } catch (error) {
        console.warn('[sheets] Failed to open an embedded object:', error)
        return 'failed'
      } finally {
        await rm(staging, { recursive: true, force: true }).catch(() => undefined)
      }
    },
  )

  function sniffImageType(bytes: Buffer): 'image/png' | 'image/jpeg' | 'image/gif' | null {
    if (
      bytes.length >= 8 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47
    )
      return 'image/png'
    if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      return 'image/jpeg'
    }
    if (bytes.length >= 6 && bytes.subarray(0, 4).toString('latin1') === 'GIF8') return 'image/gif'
    return null
  }

  ipcMain.handle(IPC_CHANNELS.readLocalImage, async (event, input: unknown) => {
    sessionFor(event)
    const request = localImageRequestSchema.parse(input)
    const resolved = request.path.startsWith('~/')
      ? join(app.getPath('home'), request.path.slice(2))
      : request.path
    if (!isAbsolute(resolved)) throw new Error(tm('errImgAbsPath'))
    if (uniworkIsBound(resolved)) throw new Error(tm('errImgNotFound', { path: request.path }))
    // model-supplied add_image paths are bounded to this tab's own media
    // roots (open workbook directories + the pasted-image store — the same
    // roots the analyze/generate tools use) or to attachments the user
    // actually attached; anything else is refused
    if (
      !isLocalMediaPathAllowed(resolved, sheetsMediaRoots(event.sender.id)) &&
      !viewHasFile(event.sender, resolved)
    ) {
      throw new Error(tm('errImgNotFound', { path: request.path }))
    }
    const info = await stat(resolved).catch(() => null)
    if (!info?.isFile()) throw new Error(tm('errImgNotFound', { path: request.path }))
    if (info.size > 20 * 1024 * 1024) throw new Error(tm('errImgTooLarge20'))
    const bytes = await readFile(resolved)
    const mediaType = sniffImageType(bytes)
    if (mediaType === null) {
      throw new Error(tm('errImgBadType'))
    }
    return localImageResultSchema.parse({ mediaType, base64: bytes.toString('base64') })
  })

  ipcMain.handle(IPC_CHANNELS.captureScreenSources, async (event) => {
    sessionFor(event)
    return screenSourcesResultSchema.parse(
      await listScreenSources(hostWindowFor(event.sender)?.getMediaSourceId()),
    )
  })

  ipcMain.handle(IPC_CHANNELS.captureScreenSource, async (event, input: unknown) => {
    sessionFor(event)
    const request = screenCaptureRequestSchema.parse(input)
    const captured = await captureScreenSource(request.id)
    return captured && screenCaptureResultSchema.parse(captured)
  })

  ipcMain.handle(IPC_CHANNELS.readPivotDefinition, async (event, input: unknown) => {
    const entry = sessionFor(event)
    const request = workbookPivotRequestSchema.parse(input)
    const session = entry.sessions.get(request.sessionId)
    if (!session) throw new Error('Unknown workbook session.')
    // Read from the session snapshot so the definition matches what the
    // renderer shows even if the file on disk changed since open.
    const [pivotXml, cacheXml] = await Promise.all([
      readArchiveEntryText(entry.client, session.snapshotPath, request.path),
      readArchiveEntryText(entry.client, session.snapshotPath, request.cachePath),
    ])
    return workbookPivotDefinitionSchema.parse(parsePivotDefinition(pivotXml, cacheXml))
  })

  ipcMain.handle(IPC_CHANNELS.readSlicerState, async (event, input: unknown) => {
    const entry = sessionFor(event)
    const request = workbookSlicerStateRequestSchema.parse(input)
    const session = entry.sessions.get(request.sessionId)
    if (!session) throw new Error('Unknown workbook session.')
    // The slicer parts are read from the session snapshot in one sidecar
    // extraction; the gateway parser does the rest.
    const manifest = manifestNamesSchema.parse(
      await entry.client.archiveManifest(session.snapshotPath),
    )
    const names = manifest.entries.map((archiveEntry) => archiveEntry.name)
    const hasSlicerParts = names.some((name) =>
      /^xl\/(?:slicers|timelines)\/[^/]+\.xml$/.test(name),
    )
    if (!hasSlicerParts) return []
    // Worksheet parts and their rels are keys/lookups for the parser (host
    // sheets, pivot binding), so both ride the paths() view; only the XML
    // texts below are actually extracted.
    const wanted = names.filter(
      (name) =>
        name === 'xl/workbook.xml' ||
        name === 'xl/_rels/workbook.xml.rels' ||
        /^xl\/(?:slicers|timelines|slicerCaches|timelineCaches|pivotTables)\/[^/]+\.xml$/.test(
          name,
        ) ||
        /^xl\/pivotCache\/pivotCacheDefinition\d*\.xml$/.test(name) ||
        /^xl\/worksheets\/(?:_rels\/)?[^/]+\.xml(?:\.rels)?$/.test(name),
    )
    const texts = await readArchiveEntriesText(entry.client, session.snapshotPath, wanted)
    return workbookSlicerStateResultSchema.parse(
      await parseSlicerState({
        paths: async () => names,
        readText: async (path) => {
          const text = texts.get(path)
          if (text === undefined) throw new Error(`Workbook is missing ${path}.`)
          return text
        },
      }),
    )
  })
  ipcMain.handle(IPC_CHANNELS.readWorkbookRedactions, async (event, input: unknown) => {
    const entry = sessionFor(event)
    const request = workbookRedactionsRequestSchema.parse(input)
    const session = entry.sessions.get(request.sessionId)
    if (!session) throw new Error('Unknown workbook session.')
    // A damaged part answers `unreadable` rather than an empty list: reporting
    // "nothing is withheld" would hand the model the values it holds.
    return workbookRedactionsResultSchema.parse(
      await readWorkbookRedactionPart(entry.client, session.snapshotPath),
    )
  })

  async function readSessionQueries(entry: SheetsTabSession, session: SessionInfo) {
    const manifest = z
      .object({
        entries: z.array(
          z.object({ name: z.string(), uncompressedSize: z.number().nonnegative() }),
        ),
      })
      .parse(await entry.client.archiveManifest(session.snapshotPath))
    return queriesFromManifest(manifest.entries, (path) =>
      readArchiveEntryText(entry.client, session.snapshotPath, path),
    )
  }
  ipcMain.handle(IPC_CHANNELS.readWorkbookQueries, async (event, input: unknown) => {
    const entry = sessionFor(event)
    const { sessionId } = workbookQueriesRequestSchema.parse(input)
    return workbookQueriesResultSchema.parse(
      await readSessionQueries(entry, activeWorkbookSession(entry, sessionId)),
    )
  })
  ipcMain.handle(IPC_CHANNELS.refreshWorkbookConnection, async (event, input: unknown) => {
    const entry = sessionFor(event)
    const { sessionId, connectionId } = workbookRefreshRequestSchema.parse(input)
    const session = activeWorkbookSession(entry, sessionId, true)
    const connections = (await readSessionQueries(entry, session)).filter(
      (q) => q.refreshId === connectionId,
    )
    const source = connections.length === 1 ? connections[0]?.source : undefined
    if (!source || activeWorkbookSession(entry, sessionId, true) !== session)
      throw new Error('Query is no longer available.')
    const table = await fetchRemoteTable(source)
    if (!table || activeWorkbookSession(entry, sessionId, true) !== session)
      throw new Error('Query refresh failed.')
    return workbookRefreshResultSchema.parse({ headers: table.headers, rows: table.rows })
  })

  ipcMain.handle(IPC_CHANNELS.exportPdf, async (event, input: unknown) => {
    const entry = sessionFor(event)
    // G5-03a: a locked document exports nothing (cancel shape = no UI)
    if (tabHoldsLockedDocument(entry)) return { canceled: true }
    const request = workbookExportPdfRequestSchema.parse(input)
    // asked before the export: a hidden window is unmarked once its run ends
    const hidden = isHiddenExport(event.sender.id)
    const result = await exportPdf(event, request)
    // a job sent in parts has its file once the last part is joined, not before
    const written = !request.part || request.part.index === request.part.count - 1
    if (!hidden && written && !result.canceled && result.path) openGeneratedFile(result.path)
    return result
  })

  ipcMain.handle(IPC_CHANNELS.printWorkbook, async (event, input: unknown) => {
    const entry = sessionFor(event)
    // G5-03a: a locked document prints nothing
    if (tabHoldsLockedDocument(entry)) return { ok: false }
    return printWorkbook(event, workbookExportPdfRequestSchema.parse(input))
  })

  ipcMain.handle(IPC_CHANNELS.listPrinters, async (event) => {
    sessionFor(event)
    const printers = await event.sender.getPrintersAsync()
    return printers.map((printer) =>
      printerInfoSchema.parse({
        name: printer.name,
        displayName: printer.displayName || printer.name,
      }),
    )
  })

  ipcMain.handle(IPC_CHANNELS.exportCsv, async (event, input: unknown) => {
    const entry = sessionFor(event)
    // G5-03a: a locked document exports nothing
    if (tabHoldsLockedDocument(entry)) return { canceled: true }
    const request = workbookExportCsvRequestSchema.parse(input)
    const sessionId = entry.displayedSessionId
    const grant = entry.csvSaveAs
    delete entry.csvSaveAs
    let pickedPath =
      grant && grant.sessionId === sessionId && grant.path === request.targetPath
        ? grant.path
        : undefined
    const parent = dialogParent(event)
    if (request.hasFormulas) {
      // Excel's CSV warning flow: offer keeping the formulas via .xlsx first.
      const options = {
        type: 'warning' as const,
        message: tm('csvFormulaLossMsg'),
        detail: tm('csvFormulaLossDetail'),
        buttons: [tm('csvKeepXlsxBtn'), tm('csvContinueBtn'), tm('btnCancel')],
        defaultId: 0,
        cancelId: 2,
        noLink: true,
      }
      const { response } = parent
        ? await dialog.showMessageBox(parent, options)
        : await dialog.showMessageBox(options)
      if (response === 0) return { canceled: true, saveAsXlsxInstead: true }
      if (response === 2) return { canceled: true }
    }
    if (pickedPath === undefined) {
      const selection = await saveFileDialog(event, {
        defaultPath: request.fileName,
        filters: [{ name: tm('filterCsv'), extensions: ['csv'] }],
        ...(request.activeSheetName
          ? {
              title: tm('csvActiveSheetOnlyNotice', { name: request.activeSheetName }),
              message: tm('csvActiveSheetOnlyNotice', { name: request.activeSheetName }),
            }
          : {}),
      })
      if (selection.canceled || !selection.filePath) return { canceled: true }
      pickedPath = selection.filePath
    }
    if (
      entry.displayedSessionId !== sessionId ||
      tabHoldsLockedDocument(entry) ||
      event.sender.isDestroyed()
    )
      return { canceled: true }
    const targetPath = pickedPath.toLowerCase().endsWith('.csv') ? pickedPath : `${pickedPath}.csv`
    // UTF-8 BOM so Excel decodes the reopened file correctly. Written beside
    // the destination and renamed into place: a plain writeFile creates the
    // (empty) file before the data lands, and anything watching for the
    // export — the e2e retry loop included — can read zero bytes in that
    // window.
    const csvBytes = Buffer.concat([
      Buffer.from([0xef, 0xbb, 0xbf]),
      Buffer.from(request.content, 'utf8'),
    ])
    await atomicWriteFile(targetPath, csvBytes)
    // An export can land on a CSV session's own source file; refresh the
    // digest so the next Save does not read this write as an external change.
    const writtenSha = await sha256File(targetPath).catch(() => undefined)
    if (writtenSha !== undefined) refreshCsvDigest(entry.sessions, targetPath, writtenSha)
    return { canceled: false, path: targetPath }
  })

  // AI create_document: dialog-free — the file lands in the default save
  // folder under a unique sanitized name and opens in a new tab. xlsx/csv
  // write the renderer-serialized worksheet data here (xlsx through the same
  // CSV→xlsx conversion as CSV imports, values only); docx/pdf/md go through
  // the host-owned creator (the shell routes them into the docs flow, #960).
  ipcMain.handle(
    IPC_CHANNELS.createDocument,
    async (event, input: unknown): Promise<WorkbookCreateDocumentResult> => {
      sessionFor(event)
      const request = workbookCreateDocumentRequestSchema.parse(input)
      try {
        if (request.type === 'csv') {
          const filePath = uniquePathIn(
            configuredDefaultSaveDir(app),
            `${sanitizeGeneratedFileBase(request.title)}.csv`,
          )
          // UTF-8 BOM so Excel decodes the reopened file correctly (same as exportCsv)
          await atomicWriteFile(
            filePath,
            Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(request.content, 'utf8')]),
          )
          openGeneratedFile(filePath)
          return { ok: true, path: filePath }
        }
        if (request.type === 'xlsx') {
          const buffer = await sheetCsvToXlsxBuffer(request.content, request.sheetName ?? 'Sheet1')
          const filePath = uniquePathIn(
            configuredDefaultSaveDir(app),
            `${sanitizeGeneratedFileBase(request.title)}.xlsx`,
          )
          await atomicWriteFile(filePath, buffer)
          openGeneratedFile(filePath)
          return { ok: true, path: filePath }
        }
        const create = runtime.createDocument
        if (!create) return { ok: false, error: 'Document creation is unavailable in this host.' }
        return await create({ type: request.type, title: request.title, content: request.content })
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
    },
  )

  // First Save of a CSV session: Excel's "keep this format?" question. The
  // renderer remembers the answer for the file, so it is asked once.
  ipcMain.handle(IPC_CHANNELS.csvSaveConfirm, async (event) => {
    sessionFor(event)
    const options = {
      type: 'warning' as const,
      message: tm('csvKeepFormatMsg'),
      detail: tm('csvKeepFormatDetail'),
      buttons: [tm('csvContinueBtn'), tm('csvKeepXlsxBtn'), tm('btnCancel')],
      defaultId: 0,
      cancelId: 2,
      noLink: true,
    }
    const parent = dialogParent(event)
    const { response } = parent
      ? await dialog.showMessageBox(parent, options)
      : await dialog.showMessageBox(options)
    return response === 0 ? 'csv' : response === 1 ? 'xlsx' : 'cancel'
  })

  ipcMain.handle(IPC_CHANNELS.appendCopyEmf, (event, input: unknown) => {
    if (tabHoldsLockedDocument(sessionFor(event))) return { ok: false }
    return appendCopyEmfToClipboard(input)
  })

  // one cheap lookup per call: the renderer caches the answer and only then
  // builds the O(cells) copy payload (an unanswered call would walk the
  // selection and ship a multi-MB matrix for nothing off Windows)
  ipcMain.handle(IPC_CHANNELS.copyEmfAvailable, (event) => {
    sessionFor(event)
    const helper = resolveClipboardHelperPath()
    return !!helper && existsSync(helper)
  })

  ipcMain.handle(IPC_CHANNELS.saveWorkbook, async (event, input: unknown) => {
    const entry = sessionFor(event)
    const request = resolveTransferredEdits(entry, workbookSaveRequestSchema.parse(input))
    return inTurn(entry, () => settledSave(event, entry, request))
  })

  const settledSave = async (
    event: Electron.IpcMainInvokeEvent,
    entry: SheetsTabSession,
    request: WorkbookSaveRequest,
  ) => {
    const writing = new Set<HeldSave>()
    try {
      const sessionId = liveSessionId(entry, request.sessionId)
      return await saveWorkbook(event, entry, { ...request, sessionId }, writing)
    } finally {
      // refused or failed: the renderer ends the Save, and a tab that is gone cannot
      for (const held of writing) {
        held.writing = false
        held.more = false
        if (sheetsTabs.get(event.sender.id) !== entry) endHeldSave(entry, held, true)
      }
    }
  }

  const saveWorkbook = async (
    event: Electron.IpcMainInvokeEvent,
    entry: SheetsTabSession,
    request: WorkbookSaveRequest,
    writing: Set<HeldSave>,
  ) => {
    const client = entry.client
    const session = entry.sessions.get(request.sessionId)
    if (!session) throw new Error('Unknown workbook session.')
    // G5-03a: a Save As out of a locked document is refused before any dialog
    if (request.mode === 'save-as' && tabHoldsLockedDocument(entry)) return { canceled: true }

    // A CSV session's plain Save keeps the CSV identity: the xlsx save lands
    // on the temp copy and the serialized csvContent is written back to the
    // original .csv afterwards.
    const csvInPlace = request.mode === 'save' && session.csvSourcePath !== undefined
    // UniWork seam: the file the user knows this workbook as
    const documentPath = sessionDocumentPath(session)
    const mcpSave = request.targetPath !== undefined
    // resolved once: the save is judged twice below, and is reported at the end
    const requestOrigin = uniworkRequestOrigin(request)
    // a following write of a Save that is not settled yet is judged as its first was
    const held = heldSaveOf(entry, request.sessionId)
    const saveOrigin = held
      ? held.origin
      : request.mode === 'save' && !mcpSave
        ? uniworkResolveCapture(
            requestOrigin,
            documentPath ?? (request.inPlace === true ? session.path : null),
          )
        : requestOrigin
    // A plain Save of a read-only document, or AutoSave of a bound one, stops
    // before any guard or dialog: nothing is written, nothing is reported.
    if (
      request.mode === 'save' &&
      !mcpSave &&
      documentPath !== null &&
      !uniworkSaveDecision({
        mode: 'save',
        origin: saveOrigin,
        documentPath,
        targetPath: documentPath,
        mcp: false,
      }).write
    ) {
      return { canceled: true }
    }
    let targetPath = session.path
    // MCP explicit-path save (planning/mcp-server.md): dialog-free Save As to
    // an exact path with a clobber guard — docs:save-to parity. Only the xlsx
    // pipeline is reachable this way (.xlsm/.csv need their interactive flows).
    if (request.targetPath !== undefined) {
      if (request.mode !== 'save-as') throw new Error('An explicit save path needs Save As.')
      if (!isAbsolute(request.targetPath)) throw new Error('Save path must be absolute.')
      targetPath = /\.xlsx$/i.test(request.targetPath)
        ? request.targetPath
        : `${request.targetPath}.xlsx`
      // only a target the MCP layer resolved for this tab may be written without a dialog
      if (!canMcpSheetWrite(event.sender.id, targetPath)) {
        throw new Error('save target was not authorized')
      }
      if (existsSync(targetPath) && request.overwrite !== true) {
        throw new Error(`file already exists: ${targetPath}`)
      }
    } else if (
      request.mode === 'save' &&
      (request.quiet || request.inPlace === true) &&
      session.unsavedNew
    ) {
      // AutoSave / AI-run autosave of a workbook the user has not named yet:
      // no dialog mid-flow, the edits land in the backing temp file and the
      // session stays an unsaved new one (Ctrl+S still asks where to save).
      // The shell's flush for the UniWork first save (inPlace) takes the same
      // branch: it needs the bytes in that file, not a place to put them.
      targetPath = session.path
    } else if (request.mode === 'save-as' || session.suggestSaveAs !== undefined) {
      // .xlsm keeps its extension: untouched archive entries (vbaProject.bin,
      // the macro-enabled content type) round-trip verbatim through the save.
      const macroEnabled = /\.xlsm$/i.test(
        session.suggestSaveAs ?? session.restoreTarget ?? session.path,
      )
      const ext = macroEnabled ? 'xlsm' : 'xlsx'
      const selection = await saveFileDialog(event, {
        defaultPath:
          session.suggestSaveAs ??
          session.csvSourcePath?.replace(/\.[^.]+$/, '.xlsx') ??
          session.restoreTarget ??
          uniworkSaveAsDefault(session.path),
        filters: macroEnabled
          ? [{ name: tm('filterXlsm'), extensions: ['xlsm'] }]
          : [
              { name: tm('filterXlsx'), extensions: ['xlsx'] },
              { name: tm('filterCsv'), extensions: ['csv'] },
            ],
        // CSV import: explain why the save goes through .xlsx (CSV keeps values only)
        ...(session.csvImport
          ? { title: tm('csvSaveAsNotice'), message: tm('csvSaveAsNotice') }
          : {}),
      })
      if (selection.canceled || !selection.filePath) return { canceled: true }
      // A CSV pick can't ride the xlsx pipeline: hand the path back so the
      // renderer serializes the active sheet through the CSV export channel.
      if (!macroEnabled && selection.filePath.toLowerCase().endsWith('.csv')) {
        if (entry.displayedSessionId !== request.sessionId || tabHoldsLockedDocument(entry))
          return { canceled: true }
        entry.csvSaveAs = { sessionId: request.sessionId, path: selection.filePath }
        return { canceled: true, csvSaveAsPath: selection.filePath }
      }
      // a typed .xls/.doc/.ppt answer is refused, never retargeted to `<name>.xls.xlsx`: the
      // chooser's overwrite confirmation covered the path it returned, not that one
      try {
        assertModernSaveTarget(selection.filePath, ext)
      } catch {
        throw new Error(tm('errSaveOriginalFormat', { ext }))
      }
      targetPath = selection.filePath.toLowerCase().endsWith(`.${ext}`)
        ? selection.filePath
        : `${selection.filePath}.${ext}`
    } else if (session.restoreTarget !== undefined) {
      // Restored crash-recovery copy: the restore prompt was the confirmation,
      // so Save writes straight back to the original — unless someone else
      // changed it since the restore.
      const currentSha = await hashIfPresent(session.restoreTarget)
      if (currentSha !== undefined && currentSha !== session.restoreTargetSha) {
        throw new Error(tm('errDiskChanged'))
      }
      targetPath = session.restoreTarget
    } else {
      // Plain in-place save: refuse to silently overwrite a file some other
      // program changed after this session opened it. Save As (above) skips
      // this guard on purpose — it patches the session snapshot, not the live
      // file, and writes to a path the user just confirmed, so it stays
      // usable as the escape hatch this error message points to. A file that
      // was deleted on disk is fine: saving recreates it.
      const currentSha = await hashIfPresent(session.path)
      if (currentSha !== undefined && currentSha !== session.sha256) {
        throw new Error(tm('errDiskChanged'))
      }
    }
    // The CSV write-back gets the same external-change guard as restoreTarget;
    // a deleted .csv is fine — the write recreates it.
    if (csvInPlace && session.csvSourcePath !== undefined) {
      const csvSha = await hashIfPresent(session.csvSourcePath)
      if (csvSha !== undefined && csvSha !== session.csvSourceSha) {
        throw new Error(tm('errDiskChanged'))
      }
    }

    // The resolved target (Save As pick, MCP path) gets the same gate: a
    // read-only UniWork file is never overwritten from here.
    const userTargetPath = (csvInPlace ? session.csvSourcePath : undefined) ?? targetPath
    const uniworkDecision = uniworkSaveDecision({
      mode: request.mode,
      origin: saveOrigin,
      documentPath,
      targetPath: userTargetPath,
      mcp: mcpSave,
    })
    if (!uniworkDecision.write) {
      if (mcpSave) throw new Error('save target is read-only')
      return { canceled: true }
    }

    if (session.password !== undefined && uniworkIsBound(userTargetPath)) {
      throw new Error(ENCRYPTED_UNIWORK_SAVE_REFUSED)
    }

    if (csvInPlace && request.csvContent === undefined) {
      throw new Error('Cannot save the CSV without its serialized content.')
    }
    const holdsSession = request.keepSession !== undefined && request.keepSession !== false
    const keptId = held?.kept ?? request.sessionId
    // the workbook may be closed while this runs: the Save has not ended yet
    if (held) {
      held.writing = true
      writing.add(held)
    }
    const mutation =
      request.targetPath !== undefined && request.overwrite !== true
        ? await writeExclusiveWorkbook(client, session, request, targetPath)
        : await writeWorkbookTo(client, session, request, targetPath)

    let written: WrittenFile = { path: targetPath, sha256: mutation.sha256, csvSha: undefined }
    // from here on a failure leaves a session that can save again, not one that
    // takes its own write for an outside change
    const knowWritten = (): void => {
      knowWrittenFile(entry, keptId, written)
      if (keptId !== request.sessionId) knowWrittenFile(entry, request.sessionId, written)
    }
    knowWritten()
    if (csvInPlace && session.csvSourcePath !== undefined && request.csvContent !== undefined) {
      // UTF-8 BOM so Excel decodes the reopened file correctly.
      const csv = Buffer.concat([
        Buffer.from([0xef, 0xbb, 0xbf]),
        Buffer.from(request.csvContent, 'utf8'),
      ])
      await atomicWriteFile(session.csvSourcePath, csv)
      written = { ...written, csvSha: createHash('sha256').update(csv).digest('hex') }
      knowWritten()
    }

    // An in-place save of cell edits leaves the session as it is: its save
    // base is the snapshot, so the next save replays the same journal and the
    // renderer has nothing to reload. An encrypted workbook is left out, since
    // a password change rewrites the file from the snapshot alone.
    const keepsSession =
      request.keepSession === true &&
      request.mode === 'save' &&
      (!session.unsavedNew || request.quiet === true) &&
      targetPath === session.path &&
      (session.suggestSaveAs === undefined || session.unsavedNew === true) &&
      session.csvSourcePath === undefined &&
      session.restoreTarget === undefined &&
      session.password === undefined
    if (keepsSession) {
      // a tab closed meanwhile has released the session: nothing to refresh
      const current = entry.sessions.get(request.sessionId)
      if (current !== undefined && session.unsavedNew) {
        entry.sessions.set(request.sessionId, { ...current, unsavedWork: true })
        await copyToNewWorkbookRecovery(entry, session, targetPath)
      }
      if (!session.unsavedNew) clearWorkbookRecovery(targetPath)
      return {
        canceled: false,
        sessionKept: true as const,
        touchedEntries: mutation.touchedEntries,
      }
    }

    // The sidecar session still streams the pre-save bytes; swap it for a
    // fresh session over the saved file so future reads match the disk state.
    const quietUnsavedNew = targetPath === session.path && session.unsavedNew === true
    // An explicit Save wrote the file this document already was: the shell is told. Also
    // for the flush the UniWork first save is waiting on: that session has no document
    // path yet, so the gate above never reports it.
    const userSavedPath = quietUnsavedNew
      ? request.inPlace === true
        ? session.path
        : undefined
      : uniworkDecision.fireHook || uniworkDecision.captured
        ? userTargetPath
        : undefined
    if (quietUnsavedNew && session.suggestSaveAs !== undefined)
      entry.swappingNew = session.suggestSaveAs
    // A CSV in-place save keeps saving into the temp copy, and a quiet save of
    // an unsaved new workbook just wrote its backing file — the directory
    // must survive the session swap.
    const keepsTempDir = csvInPlace || quietUnsavedNew
    const release = async (sessionId: string | undefined): Promise<void> => {
      const released = sessionId === undefined ? undefined : entry.sessions.get(sessionId)
      if (sessionId === undefined || (released === undefined && holdsSession)) return
      entry.sessions.delete(sessionId)
      await cleanupSessionResources({
        tempRoot: app.getPath('temp'),
        snapshotPath: (released ?? session).snapshotPath,
        importTempDir: keepsTempDir ? undefined : (released ?? session).importTempDir,
        closeSidecar: () => client.close(sessionId),
      })
    }
    // a failed open removes the directory it was given; the kept session still needs it
    const importTempDir = holdsSession ? undefined : session.importTempDir
    let file: WorkbookFile | null = null
    let failure: unknown
    try {
      if (!holdsSession) await release(request.sessionId)
      file = await openWorkbookSession(client, targetPath, entry.sessions, {
        ...(csvInPlace
          ? {
              csvImport: true,
              csvSourcePath: session.csvSourcePath,
              importTempDir,
            }
          : quietUnsavedNew
            ? {
                suggestSaveAs: session.suggestSaveAs,
                importTempDir,
                unsavedNew: true,
                unsavedWork: true,
              }
            : {}),
        ...(session.password === undefined ? {} : { password: session.password }),
      })
    } catch (error) {
      if (!holdsSession) throw error
      failure = error
    } finally {
      // the new session holds the name again; after a failed swap a copy stays and is offered
      delete entry.swappingNew
    }
    // G5-04g: the save gate above already refused a locked target, so this is
    // unreachable in practice; a null here means the session could not be
    // swapped over the bytes we just wrote.
    if (file === null) {
      const reason =
        failure instanceof Error ? failure.message : 'the saved workbook could not be reopened'
      if (!holdsSession) throw new Error(reason)
      // That it is on disk stays true: the kept session goes on with that said. A held
      // save is ended by the renderer, or by the wrapper above when the tab is gone.
      if (!held && userSavedPath !== undefined) reportSave(userSavedPath, saveOrigin, true)
      return {
        canceled: false,
        sessionKept: true as const,
        notReopened: reason,
        touchedEntries: mutation.touchedEntries,
      }
    }
    const nextId = file.sessionId
    const opened = entry.sessions.get(file.sessionId)
    // another program took the place between the write and the read: the workbook
    // that stays open is not that file, and its next save must not write over it
    if (
      holdsSession &&
      opened !== undefined &&
      (opened.sha256 !== written.sha256 ||
        (written.csvSha !== undefined && opened.csvSourceSha !== written.csvSha))
    ) {
      await release(file.sessionId)
      throw new Error(tm('errDiskChanged'))
    }
    // both are asked right before each use: a tab can be closed, and another workbook
    // opened in it, during every wait below
    const tabGone = (): boolean => sheetsTabs.get(event.sender.id) !== entry
    const shown = (): boolean =>
      !tabGone() &&
      entry.displayedSessionId !== null &&
      [request.sessionId, keptId, held?.next, nextId].includes(entry.displayedSessionId)
    // told here, or once the renderer has settled which of the two sessions goes on
    const report = (path: string | undefined): void => {
      const notify = held ? held.notify : path
      if (held) entry.heldSaves.delete(held)
      if (!holdsSession || tabGone()) {
        if (notify !== undefined) reportSave(notify, saveOrigin, holdsSession)
        return
      }
      entry.heldSaves.add({
        kept: held?.kept ?? keptId,
        knownAs: session.restoreTarget ?? session.path,
        next: nextId,
        origin: saveOrigin,
        notify,
        more: request.keepSession === 'more',
        writing: false,
      })
    }
    if (holdsSession && !tabGone()) {
      await release(held?.next)
      adoptSavedFile(entry, keptId, nextId, keepsTempDir)
    } else if (entry.displayedSessionId === request.sessionId) {
      entry.displayedSessionId = nextId
    }
    // closeAllSessions ran before this one was opened
    if (tabGone() && entry.sessions.has(nextId)) await release(nextId)
    const sessionKept = holdsSession ? { sessionKept: true as const } : {}
    // the swap retargets the tab: a Save As renames the file the picker
    // matches links against
    if (shown() && !uniworkSamePath(sessionDocumentPath(session), targetPath))
      entry.pickedLinkSources.clear()
    if (quietUnsavedNew) {
      // the temp path must not reach the title or recents
      await copyToNewWorkbookRecovery(entry, session, targetPath)
      report(userSavedPath)
      return { canceled: false, file, ...sessionKept, touchedEntries: mutation.touchedEntries }
    }
    // Notify shell (if running) so it can update the tab title and record the
    // saved path in recent files (mirrors the open hook; covers Save As + first
    // save after converting an .xls/.csv import). A CSV session's user-visible
    // file is the original .csv, not the temp copy the xlsx save landed on.
    // the tab may show another workbook by now: its title stays its own
    if (shown())
      workbookOpenedHook?.(
        event.sender,
        (csvInPlace ? session.csvSourcePath : undefined) ?? targetPath,
      )
    // The file on disk now carries these edits
    clearWorkbookRecovery(targetPath)
    if (session.suggestSaveAs !== undefined) {
      if (session.unsavedNew) forgetUnsavedNewRecovery(session.suggestSaveAs)
      else clearWorkbookRecovery(session.suggestSaveAs)
    }
    // Restored session saved (possibly Save As elsewhere): the unsaved work is
    // persisted, so the original's recovery copy must not re-offer it.
    if (session.restoreTarget !== undefined) clearWorkbookRecovery(session.restoreTarget)
    report(userSavedPath)
    return { canceled: false, file, ...sessionKept, touchedEntries: mutation.touchedEntries }
  }

  // Chunked upload for edit sets too large to inline in one save request:
  // the renderer opens a transfer, streams ordered slices, then references
  // the transfer id from the save (or recovery) request that follows.
  ipcMain.handle(IPC_CHANNELS.saveEditsBegin, (event, input: unknown) => {
    const entry = sessionFor(event)
    const request = workbookSaveEditsBeginSchema.parse(input)
    if (!entry.sessions.has(liveSessionId(entry, request.sessionId)))
      throw new Error('Unknown workbook session.')
    entry.saveTransfers.begin(request)
  })

  ipcMain.handle(IPC_CHANNELS.saveEditsChunk, (event, input: unknown) => {
    const entry = sessionFor(event)
    const request = workbookSaveEditsChunkSchema.parse(input)
    // The chunk crosses the bridge and the IPC hop as a flat JSON string;
    // the edits stay untrusted input until they pass the cell-edit schema.
    entry.saveTransfers.addChunk({
      sessionId: request.sessionId,
      transferId: request.transferId,
      seq: request.seq,
      edits: saveEditsChunkArraySchema.parse(JSON.parse(request.editsJson)),
    })
  })

  // Best-effort cleanup from renderer failure paths; a no-op if the transfer
  // was already consumed or expired.
  ipcMain.handle(IPC_CHANNELS.saveEditsAbort, (event, input: unknown) => {
    const entry = sessionFor(event)
    const request = workbookSaveEditsAbortSchema.parse(input)
    entry.saveTransfers.discard(request.transferId, request.sessionId)
  })

  // Crash-recovery copy of a dirty workbook: the same save pipeline with a
  // userData target, no session swap and no dialogs — best-effort, silent on failure.
  ipcMain.handle(IPC_CHANNELS.writeWorkbookRecovery, async (event, input: unknown) => {
    const entry = sessionFor(event)
    const request = resolveTransferredEdits(entry, workbookSaveRequestSchema.parse(input))
    const session = entry.sessions.get(request.sessionId)
    // A converted import has no original file to recover into (and a CSV
    // session's original can't hold the workbook bytes); a restored recovery
    // session is backed by the recovery copy itself — writing over the file
    // the sidecar streams from would corrupt the open session.
    if (
      !session ||
      (session.suggestSaveAs !== undefined && !session.unsavedNew) ||
      session.csvSourcePath !== undefined ||
      (session.restoreTarget !== undefined && !session.emptySource)
    )
      return { ok: false }
    if (session.automaticRecoveryDisabled) return { ok: false }
    // an unsaved new workbook recovers under the name its first save would get;
    // an empty original's session runs on a temp blank and recovers into the file the user opened
    const recoveryKey = session.unsavedNew
      ? session.suggestSaveAs!
      : session.emptySource
        ? (session.restoreTarget ?? session.path)
        : session.path
    try {
      const target = recoveryPathFor(recoveryKey)
      const write = () => writeWorkbookTo(entry.client, session, request, target)
      const kept = session.unsavedNew
        ? await writeNewWorkbookRecovery(recoveryKey, target, write)
        : await writeRecoveryFile(recoveryKey, target, write)
      return { ok: kept }
    } catch (error) {
      console.warn('[sheets] recovery copy failed:', error)
      return { ok: false }
    }
  })

  ipcMain.handle(IPC_CHANNELS.closeWorkbook, async (event, sessionId: unknown) => {
    const entry = sessionFor(event)
    const validatedSessionId = z.string().uuid().parse(sessionId)
    entry.saveTransfers.discardSession(validatedSessionId)
    const session = entry.sessions.get(validatedSessionId)
    if (!entry.sessions.delete(validatedSessionId)) return
    // one of the two sessions of a Save: what they share stays with the other
    const held = heldSaveOf(entry, validatedSessionId)
    const isNext = held?.next === validatedSessionId
    const otherId = isNext ? held?.kept : held?.next
    const other = otherId === undefined ? undefined : entry.sessions.get(otherId)
    const wasShown = entry.displayedSessionId === validatedSessionId
    if (wasShown) entry.displayedSessionId = other === undefined ? null : otherId!
    // The written file takes the place of the kept session: caught up. A kept session
    // that is closed for another workbook leaves the end to the write, or to `next`.
    if (held && !held.writing && (isNext || (wasShown && !held.more)))
      endHeldSave(entry, held, isNext)
    if (session === undefined) return
    if (
      session.unsavedNew &&
      session.suggestSaveAs !== undefined &&
      other?.suggestSaveAs !== session.suggestSaveAs
    )
      forgetUnsavedNewRecovery(session.suggestSaveAs)
    await cleanupSessionResources({
      tempRoot: app.getPath('temp'),
      snapshotPath: session.snapshotPath,
      importTempDir:
        other?.importTempDir === session.importTempDir ? undefined : session.importTempDir,
      closeSidecar: () => entry.client.close(validatedSessionId),
    })
  })

  // Content-derived naming for AI-generated workbooks (sheets' analog of slides'
  // deckName): the renderer proposes a base name after an AI run lands; the file
  // is renamed only while it still carries the shell's auto-created untitled name.
  ipcMain.handle(
    IPC_CHANNELS.autoRenameWorkbook,
    (event, sessionId: unknown, baseName: unknown) => {
      const entry = sessionFor(event)
      const validatedSessionId = z.string().uuid().parse(sessionId)
      const session = entry.sessions.get(validatedSessionId)
      if (!session || !untitledWorkbookPaths.has(session.path)) return { renamed: false }
      const base = sanitizeAutoRenameBase(z.string().min(1).max(100).parse(baseName))
      if (!base) return { renamed: false }
      // An unsaved new workbook has no user-visible file to rename — it sits in
      // a temp directory that closing the tab discards. Retarget the suggested
      // Save As name instead, so the AI-derived name is what the first save
      // offers, and leave the mark in place for a later run. No rename on disk
      // and no open hook: the temp path must not reach the title or recents.
      if (session.suggestSaveAs !== undefined) {
        const suggestDir = dirname(session.suggestSaveAs)
        let suggested = join(suggestDir, `${base}.xlsx`)
        const taken = (p: string) =>
          p !== session.suggestSaveAs && (existsSync(p) || sheetsSuggestedPathTaken(p))
        for (let i = 2; taken(suggested) && i < 100; i++) {
          suggested = join(suggestDir, `${base}-${i}.xlsx`)
        }
        if (suggested === session.suggestSaveAs || taken(suggested)) return { renamed: false }
        // a failed move leaves the copy valid under the old name; a crash can still restore it
        if (session.unsavedNew && !retargetUnsavedNewRecovery(session.suggestSaveAs, suggested))
          return { renamed: false }
        entry.sessions.set(validatedSessionId, { ...session, suggestSaveAs: suggested })
        event.sender.send(IPC_CHANNELS.workbookRenamed, basename(suggested))
        return { renamed: true, name: basename(suggested) }
      }
      const dir = dirname(session.path)
      let target = join(dir, `${base}.xlsx`)
      for (let i = 2; existsSync(target) && i < 100; i++) target = join(dir, `${base}-${i}.xlsx`)
      if (existsSync(target) || target === session.path) return { renamed: false }
      try {
        renameSync(session.path, target)
      } catch (err) {
        console.warn('[sheets] auto-rename failed:', err)
        return { renamed: false }
      }
      untitledWorkbookPaths.delete(session.path)
      entry.sessions.set(validatedSessionId, { ...session, path: target })
      event.sender.send(IPC_CHANNELS.workbookRenamed, basename(target))
      // Same contract as open/save: shell updates the tab title and recents
      workbookOpenedHook?.(event.sender, target)
      return { renamed: true, name: basename(target) }
    },
  )

  ipcMain.handle(IPC_CHANNELS.openExternal, async (event, url: unknown) => {
    sessionFor(event)
    const validatedUrl = safeExternalUrl(url)
    if (!validatedUrl) {
      throw new Error('Only http(s) links can be opened.')
    }
    await shell.openExternal(validatedUrl)
  })

  // ── Chat attachments (same structure as the docs/slides files:* pipeline) ──

  ipcMain.handle(IPC_CHANNELS.filesPick, async (event): Promise<AttachmentAddResult | null> => {
    sessionFor(event)
    const selection = await openFileDialog(event, {
      title: tm('dlgAddAttachment'),
      filters: [
        { name: tm('filterSupported'), extensions: [...ATTACHMENT_EXTS] },
        { name: tm('filterAll'), extensions: ['*'] },
      ],
      properties: ['openFile', 'multiSelections'],
    })
    if (selection.canceled || selection.filePaths.length === 0) return null
    rememberUserFiles(event.sender, selection.filePaths)
    return collectAttachments(selection.filePaths)
  })

  ipcMain.handle(IPC_CHANNELS.filesAdd, (event, paths: unknown): AttachmentAddResult => {
    sessionFor(event)
    const validated = z.array(z.string().min(1).max(1024)).max(50).parse(paths)
    return collectAttachments(validated)
  })

  ipcMain.handle(
    IPC_CHANNELS.filesRead,
    async (
      event,
      filePath: unknown,
      offset: unknown,
      maxChars: unknown,
    ): Promise<AttachmentReadResult> => {
      const entry = sessionFor(event)
      const validatedPath = z.string().min(1).max(1024).parse(filePath)
      const shown = displayedSession(entry)
      if (
        !canReadAttachment(
          event.sender,
          validatedPath,
          shown && sessionDocumentPath(shown),
          uniworkIsBound,
        )
      )
        return { ok: false, error: 'sheets: path not granted to this view' }
      const name = basename(validatedPath)
      const ext = name.split('.').pop()?.toLowerCase() ?? ''
      if (!ATTACHMENT_EXTS.has(ext)) return { ok: false, error: tm('errUnsupportedExt', { ext }) }
      if (ATTACHMENT_IMAGE_EXTS.has(ext)) {
        return { ok: false, error: tm('errImageNoText') }
      }
      try {
        const text = await extractAttachmentText(validatedPath)
        const start = Math.max(0, Math.floor(Number(offset)) || 0)
        const size = Math.min(Math.max(1, Math.floor(Number(maxChars)) || 1), 48_000)
        return {
          ok: true,
          name,
          totalChars: text.length,
          offset: start,
          text: text.slice(start, start + size),
        }
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
    },
  )

  // Image attachments read raw bytes → base64; the renderer puts them into the
  // user message's images for multimodal input
  ipcMain.handle(IPC_CHANNELS.filesReadImage, (event, filePath: unknown): AttachmentImageResult => {
    const entry = sessionFor(event)
    const validatedPath = z.string().min(1).max(1024).parse(filePath)
    const shown = displayedSession(entry)
    if (
      !canReadAttachment(
        event.sender,
        validatedPath,
        shown && sessionDocumentPath(shown),
        uniworkIsBound,
      )
    )
      return { ok: false, error: 'sheets: path not granted to this view' }
    const name = basename(validatedPath)
    const ext = name.split('.').pop()?.toLowerCase() ?? ''
    const mime = ATTACHMENT_IMAGE_MIME[ext]
    if (!mime) return { ok: false, error: `${name}: ${tm('errNotImage')}` }
    try {
      const stat = statSync(validatedPath)
      if (stat.size > ATTACHMENT_IMAGE_MAX_BYTES) {
        return { ok: false, error: `${name}: ${tm('errImageTooLarge')}` }
      }
      return { ok: true, base64: readFileSync(validatedPath).toString('base64'), mime }
    } catch {
      return { ok: false, error: `${name}: ${tm('errUnreadable')}` }
    }
  })

  // Clipboard-pasted images (screenshots and other bitmaps without a local
  // path): persisted to a temp file, then go through the regular attachment flow
  ipcMain.handle(
    IPC_CHANNELS.filesAddPastedImage,
    (event, data: unknown, ext: unknown): AttachmentAddResult => {
      sessionFor(event)
      const filePath = savePastedImage(data, ext)
      if (filePath) rememberUserFiles(event.sender, [filePath])
      return filePath
        ? collectAttachments([filePath])
        : { accepted: [], rejected: [tm('errNotImage')] }
    },
  )
}

let aiIpcRegistered = false

export function registerSheetsAiIpc(): void {
  if (aiIpcRegistered) return
  aiIpcRegistered = true
  scrubAiSettingsFile(SETTINGS_PATH())

  // UniWork AI is the only provider: the file holds just the cloud-tools opt-out
  ipcMain.handle(IPC_CHANNELS.aiGetSettings, (event): AiSettings => {
    sessionFor(event)
    const { gskToolsEnabled } = aiSettingsFileOf(readJson<unknown>(SETTINGS_PATH(), {}))
    return {
      ...defaultAiSettings(),
      ...(gskToolsEnabled === undefined ? {} : { gskToolsEnabled }),
    }
  })

  // UniWork cloud sign-in state (loggedIn = signed in to UniWork + plan
  // includes cloud AI); renderers feed it into the media-tool gates
  ipcMain.handle(
    IPC_CHANNELS.aiGskStatus,
    async (_event, withEmail?: unknown): Promise<GenSparkAccountStatus> => {
      // an AI panel asks when it opens: re-read the plan so a change made since shows at once
      await refreshUniworkCloudStatus()
      if (!hasGskAuth()) return { loggedIn: false }
      if (!withEmail) return { loggedIn: true }
      const info = await gskLoginInfo()
      return info?.email ? { loggedIn: true, email: info.email } : { loggedIn: true }
    },
  )

  ipcMain.handle(IPC_CHANNELS.aiSetSettings, async (event, input: unknown) => {
    sessionFor(event)
    saveAiSettingsFile(SETTINGS_PATH(), aiSettingsInputSchema.parse(input))
    for (const wc of webContents.getAllWebContents())
      if (!wc.isDestroyed()) wc.send(IPC_CHANNELS.aiSettingsChanged)
  })

  ipcMain.handle(IPC_CHANNELS.aiStream, async (event, input: unknown) => {
    sessionFor(event)
    const { requestId } = aiStreamRequestSchema.parse(input)
    // UniWork AI needs the UniWork session of the shell; this standalone module has none
    if (!event.sender.isDestroyed()) {
      event.sender.send(IPC_CHANNELS.aiStreamChunk, {
        requestId,
        type: 'error',
        error: 'Mind is not available here.',
        uniworkCode: 'ai_disabled',
      } satisfies AiStreamChunk)
    }
  })

  ipcMain.handle(IPC_CHANNELS.aiStreamCancel, (event, requestId: unknown) => {
    const entry = sessionFor(event)
    entry.aiStreams.get(z.string().min(1).parse(requestId))?.abort()
  })

  // Shared search tools (content + images): UniWork cloud tools
  // (same source as slides/docs)
  ipcMain.handle('ai:web-search', async (_event, query: unknown, maxResults?: unknown) => {
    try {
      return await webSearchTool(
        SETTINGS_PATH(),
        z.string().parse(query),
        typeof maxResults === 'number' ? maxResults : 6,
      )
    } catch (err) {
      return { results: [], method: 'error', error: String(err) }
    }
  })
  ipcMain.handle('ai:image-search', async (_event, query: unknown, maxResults?: unknown) => {
    try {
      return await imageSearchTool(
        SETTINGS_PATH(),
        z.string().parse(query),
        typeof maxResults === 'number' ? maxResults : 8,
      )
    } catch (err) {
      return { images: [], method: 'error', error: String(err) }
    }
  })

  // AI-supplied URLs are prompt-injectable: SSRF guard + size cap live in
  // ai-fetch-image.ts (tests/g6-12-fetch-image-guard.test.ts pins both)
  ipcMain.handle('ai:fetch-image', (_event, url: unknown) => fetchAiImage(url))
}

// ── project-store IPC (standalone mode) ────────────────────────────────────
// In shell mode docs-main.registerProjectIpc has already registered it
// (idempotency guard).

let sheetsProjectStore: ProjectStore | null = null
let sheetsProjectIpcRegistered = false

function getSheetsProjectStore(): ProjectStore {
  if (!sheetsProjectStore) sheetsProjectStore = new ProjectStore(app.getPath('userData'))
  return sheetsProjectStore
}

export function registerProjectIpc(): void {
  if (sheetsProjectIpcRegistered) return
  sheetsProjectIpcRegistered = true

  ipcMain.handle(
    'project:resolveChat',
    (event, args: { filePath: string | null; tempChatId?: string; sessionId?: string }) => {
      const store = getSheetsProjectStore()
      store.ensureDefaultProject()

      // sheets mode: reverse-look up the file path via sessionId
      let resolvedPath = args.filePath
      if (!resolvedPath && args.sessionId) {
        const tabEntry = sheetsTabs.get(event.sender.id)
        if (tabEntry) {
          resolvedPath = tabEntry.sessions.get(args.sessionId)?.path ?? null
        }
      }

      if (!resolvedPath) {
        return { projectId: 'default', chatId: args.tempChatId ?? `unsaved-${Date.now()}` }
      }
      return store.resolveChatForFile(resolvedPath)
    },
  )

  ipcMain.handle(
    'project:appendChat',
    (
      _event,
      args: {
        projectId: string
        chatId: string
        role: 'user' | 'assistant'
        text: string
        tools?: Array<{
          name: string
          summary: string
          isError?: boolean
          input?: string
          output?: string
        }>
        attachments?: Array<{ name: string; path?: string; ext?: string; sizeBytes?: number }>
        scope?: { label: string; text?: string }
        askedFor?: { account: string; org: string }
      },
    ) => {
      if (args.role !== 'user' && args.role !== 'assistant') {
        throw new Error(`Invalid chat role: ${String(args.role)}`)
      }
      if (typeof args.text !== 'string' || args.text.length > 200_000) {
        throw new Error('Invalid chat text: must be a string up to 200000 chars')
      }
      if (args.tools && !Array.isArray(args.tools)) throw new Error('Invalid chat tools')
      if (args.attachments && !Array.isArray(args.attachments)) {
        throw new Error('Invalid chat attachments')
      }
      const msg: Parameters<ProjectStore['appendChatMessage']>[2] = {
        role: args.role,
        text: args.text,
      }
      if (args.tools) msg.tools = args.tools
      if (args.attachments) msg.attachments = args.attachments
      if (args.scope) msg.scope = args.scope
      if (args.askedFor) msg.askedFor = args.askedFor

      getSheetsProjectStore().appendChatMessage(args.projectId, args.chatId, msg)
    },
  )

  ipcMain.handle(
    'project:loadChat',
    (_event, args: { projectId: string; chatId: string; limit?: number }) => {
      return getSheetsProjectStore().loadChat(args.projectId, args.chatId, args.limit ?? 200)
    },
  )

  ipcMain.handle(
    'project:rebindChat',
    (
      event,
      args: {
        projectId: string
        tempChatId: string
        newChatId?: string
        newFilePath?: string
        sessionId?: string
      },
    ) => {
      const store = getSheetsProjectStore()
      let path = args.newFilePath ?? null
      if (!path && args.sessionId) {
        path = resolveSheetsSessionPath(event.sender.id, args.sessionId)
      }
      if (path) {
        return store.rebindChatToFile(args.projectId, args.tempChatId, path)
      }
      if (args.newChatId) store.rebindChat(args.projectId, args.tempChatId, args.newChatId)
      return { projectId: args.projectId, chatId: args.newChatId ?? args.tempChatId }
    },
  )
}

/**
 * sessionId → workbook file path reverse lookup (injected into docs-main's
 * project:resolveChat in shell mode). In standalone mode the handler registered
 * above queries sheetsTabs directly.
 */
export function resolveSheetsSessionPath(senderId: number, sessionId: string): string | null {
  return sheetsTabs.get(senderId)?.sessions.get(sessionId)?.path ?? null
}

/**
 * Resolve a save request's sheet ops / name mappings and write the workbook through
 * the sidecar. Split out of the save handler so a crash-recovery copy can reuse the
 * exact same pipeline with a different targetPath.
 */
async function writeWorkbookTo(
  client: XlsxSidecarClient,
  session: SessionInfo,
  request: WorkbookSaveRequest,
  targetPath: string,
): Promise<Awaited<ReturnType<typeof saveWorkbookViaSidecar>>> {
  const save = resolveSaveRequest(session.sheetNames, request)
  const encryptedSaveTempDir = session.password
    ? await createSaveDirectory(await getSessionSnapshotDirectory())
    : undefined
  const plainTargetPath = encryptedSaveTempDir
    ? join(encryptedSaveTempDir, 'workbook.xlsx')
    : targetPath
  let mutation: Awaited<ReturnType<typeof saveWorkbookViaSidecar>>
  try {
    mutation = await saveWorkbookViaSidecar({
      client,
      // The snapshot, not the live path: the save base must be the bytes this
      // session's pending edits were made against, regardless of what other
      // programs did to the file since.
      sourcePath: session.snapshotPath,
      targetPath: plainTargetPath,
      edits: save.edits,
      ...save.args,
    })
    if (session.password) {
      const encryptedBytes = encryptOoxml(await readFile(plainTargetPath), session.password)
      await atomicWriteFile(targetPath, encryptedBytes)
      const sha256 = createHash('sha256').update(encryptedBytes).digest('hex')
      mutation = { ...mutation, sha256 }
    }
  } finally {
    if (encryptedSaveTempDir) {
      await rm(encryptedSaveTempDir, { recursive: true, force: true }).catch(() => undefined)
    }
  }
  return mutation
}

// The target can appear while the sidecar packs a new workbook. Publish
// exclusively after packaging; the initial existence check is only a fast path.
async function writeExclusiveWorkbook(
  client: XlsxSidecarClient,
  session: SessionInfo,
  request: WorkbookSaveRequest,
  targetPath: string,
) {
  const dir = await createSaveDirectory(await getSessionSnapshotDirectory())
  const staged = join(dir, 'workbook.xlsx')
  try {
    const mutation = await writeWorkbookTo(client, session, request, staged)
    try {
      await atomicCopyFileExclusive(staged, targetPath)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST')
        throw new Error(`file already exists: ${targetPath}`, { cause: error })
      throw error
    }
    return mutation
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}

// UniWork seam (Q1): encrypted workbooks stay local. The server store keeps
// the plain package, so a password-protected session is never written to a
// UniWork document and its password is never set or changed on a bound or
// view-only one. The renderer localizes these by substring (save-actions.ts).
const ENCRYPTED_UNIWORK_SAVE_REFUSED =
  'A password-protected workbook cannot be saved to a UniWork document. Use Save As to keep an encrypted copy on this computer.'
const PASSWORD_CHANGE_UNIWORK_REFUSED = 'The password of a UniWork document cannot be changed here.'
const PASSWORD_CHANGE_RESTORED_REFUSED =
  'Save the restored workbook first, then change its password.'
const PASSWORD_CHANGE_READ_ONLY_REFUSED =
  'This workbook is view-only, so its password cannot be changed.'

let sessionSnapshotDirectoryPromise: Promise<string> | undefined

/** Create a private per-process snapshot directory and sweep abandoned sessions. */
async function createSessionSnapshotDirectory(): Promise<string> {
  const root = join(app.getPath('temp'), 'genoffice-sheets-sessions')
  await mkdir(root, { recursive: true, mode: 0o700 })
  const directory = join(root, `${process.pid}-${randomUUID()}`)
  await mkdir(directory, { mode: 0o700 })

  const previousDirectories = await readdir(root, { withFileTypes: true })
  await Promise.all(
    previousDirectories.map(async (entry) => {
      if (!entry.isDirectory() || entry.name === directory.slice(root.length + 1)) return
      const match = /^(\d+)-/.exec(entry.name)
      if (!match) return
      const pid = Number(match[1])
      if (pid !== process.pid) {
        try {
          process.kill(pid, 0)
          return
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ESRCH') return
        }
      }
      await rm(join(root, entry.name), { recursive: true, force: true }).catch(() => undefined)
    }),
  )
  return directory
}

async function getSessionSnapshotDirectory(): Promise<string> {
  if (!sessionSnapshotDirectoryPromise) {
    sessionSnapshotDirectoryPromise = createSessionSnapshotDirectory().catch((error: unknown) => {
      sessionSnapshotDirectoryPromise = undefined
      throw error
    })
  }
  return sessionSnapshotDirectoryPromise
}

/** Header sniff only: an encrypted workbook is a CFB container, a plain one a zip. */
async function isCfbWorkbookFile(path: string): Promise<boolean> {
  const handle = await open(path, 'r')
  try {
    const header = Buffer.alloc(8)
    const { bytesRead } = await handle.read(header, 0, header.length, 0)
    return isCfbFile(header.subarray(0, bytesRead))
  } finally {
    await handle.close()
  }
}

/** Snapshot bytes in a private temporary directory; this is the session's
 * save base (see SessionInfo.snapshotPath). */
async function snapshotWorkbook(path: string, bytes?: Buffer): Promise<string> {
  const dir = await getSessionSnapshotDirectory()
  // The directory is created once per process; recreate it if a temp sweep (or a
  // test's cleanup) removed it since.
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const snapshotPath = join(dir, `${randomUUID()}.xlsx`)
  if (bytes) await writeFile(snapshotPath, bytes, { mode: 0o600 })
  else await copyFile(path, snapshotPath)
  return snapshotPath
}

let cachedShortDate: string | undefined

/// Derived from the OS region (not the UI language) and shared with the
/// gateway's save-side numFmtId mapping via setSystemShortDate. The same
/// override as sheets:get-number-locale: one region drives both notations.
function systemShortDate(): string {
  if (cachedShortDate === undefined) {
    cachedShortDate = shortDatePatternForSystemLocale(
      process.env.GENOFFICE_NUMBER_LOCALE ?? app.getSystemLocale(),
    )
    setSystemShortDate(cachedShortDate)
  }
  return cachedShortDate
}

/** the tab died between prepare and open: release the temp copy and any name reserved for it */
async function discardPreparedOpen(prepared: {
  openPath: string
  importTempDir?: string | undefined
}): Promise<void> {
  unsavedNewWorkbooks.delete(prepared.openPath)
  if (prepared.importTempDir !== undefined)
    await cleanupImportTempDirectory(app.getPath('temp'), prepared.importTempDir)
}

async function openWorkbookSession(
  client: XlsxSidecarClient,
  path: string,
  sessions: Map<string, SessionInfo>,
  options?: {
    suggestSaveAs?: string | undefined
    csvImport?: boolean | undefined
    csvSourcePath?: string | undefined
    emptyCsv?: boolean | undefined
    importTempDir?: string | undefined
    restoreTarget?: string | undefined
    emptySource?: boolean | undefined
    unsavedNew?: boolean | undefined
    unsavedWork?: boolean | undefined
    password?: string | undefined
    progressive?: boolean | undefined
    /** the session to open once more from the bytes it was opened with */
    snapshot?: SessionInfo | undefined
  },
): Promise<WorkbookFile | null> {
  // G5-04g: a workbook whose folder declares a store this build does not read
  // is refused before the snapshot copy or any sidecar read (the shell already
  // pushed the S11 lock). null is this pipeline's not-opened result.
  if (uniworkRefusesOpen(path)) return null
  const {
    suggestSaveAs,
    csvImport,
    csvSourcePath,
    emptyCsv,
    importTempDir,
    restoreTarget,
    emptySource,
    unsavedNew,
    unsavedWork,
    password,
    progressive,
    snapshot,
  } = options ?? {}
  const from = snapshot?.snapshotPath ?? path
  // Only a CFB container (the encrypted wrapper) is read into memory; a plain
  // zip package keeps the streamed copy + file digest so large workbooks do
  // not double their footprint at open.
  const sourceBytes = (await isCfbWorkbookFile(from)) ? await readFile(from) : undefined
  const encryptedBytes = sourceBytes && isEncryptedOoxml(sourceBytes) ? sourceBytes : undefined
  const encrypted =
    encryptedBytes !== undefined ||
    (snapshot?.password !== undefined && suggestSaveAs === undefined)
  if (encryptedBytes && password === undefined) {
    throw new WorkbookPasswordError('This workbook is password-protected.')
  }
  const snapshotBytes = encryptedBytes ? await decryptOoxml(encryptedBytes, password!) : undefined
  // Snapshot first, then the sidecar opens the snapshot (not the live path):
  // everything the session serves — cell reads, media, recalc, saves — comes
  // from the same bytes, even if the file on disk changes right after the
  // copy. The digest also describes exactly those bytes.
  const snapshotPath = await snapshotWorkbook(from, snapshotBytes)
  try {
    const [rawOpened, digest, fileBytes, restoreTargetSha, csvSourceSha, calcSettings] =
      await Promise.all([
        client.open(snapshotPath, getUiLang(), systemShortDate(), progressive),
        sourceBytes
          ? createHash('sha256').update(sourceBytes).digest('hex')
          : (snapshot?.sha256 ?? sha256File(snapshotPath)),
        sourceBytes ? sourceBytes.byteLength : stat(snapshotPath).then((s) => s.size),
        // Missing original (deleted since the crash) is fine: the write-back recreates it.
        restoreTarget === undefined
          ? Promise.resolve(undefined)
          : sha256File(restoreTarget).catch(() => undefined),
        csvSourcePath === undefined
          ? Promise.resolve(undefined)
          : sha256File(csvSourcePath).catch(() => undefined),
        // Read out of the snapshot, not the sidecar: the flag lives in the
        // package's workbook part and the sidecar does not surface it.
        readWorkbookCalcSettings(snapshotPath),
      ])
    const opened = sidecarOpenResultSchema.parse(rawOpened)
    const automaticRecoveryDisabled = !allowsAutomaticWorkbookRecovery(opened.sheets)
    sessions.set(opened.sessionId, {
      path,
      snapshotPath,
      sha256: digest,
      sheetNames: new Map(opened.sheets.map((sheet) => [sheet.id, sheet.name])),
      automaticRecoveryDisabled,
      // also for an imported .xls: its .xlsx copy is not encrypted, but a save is
      ...(password === undefined ? {} : { password }),
      ...(suggestSaveAs === undefined ? {} : { suggestSaveAs }),
      ...(csvImport ? { csvImport } : {}),
      ...(csvSourcePath === undefined ? {} : { csvSourcePath }),
      ...(csvSourceSha === undefined ? {} : { csvSourceSha }),
      ...(importTempDir === undefined ? {} : { importTempDir }),
      ...(restoreTarget === undefined ? {} : { restoreTarget }),
      ...(restoreTargetSha === undefined ? {} : { restoreTargetSha }),
      ...(emptySource ? { emptySource } : {}),
      ...(unsavedNew ? { unsavedNew } : {}),
      ...(unsavedWork ? { unsavedWork } : {}),
    })
    unsavedNewWorkbooks.delete(path)
    const uniworkPath = csvSourcePath ?? restoreTarget ?? path
    return workbookFileSchema.parse({
      ...opened,
      // The renderer-facing path is what the user opened: for a restored
      // recovery copy that is the original file, not the copy under userData.
      // The name mirrors it: the sidecar names the session after the private
      // snapshot (a uuid under the session directory), which must not reach
      // the status line, export base names or the skeleton header.
      path: restoreTarget ?? path,
      // The engine names the session after the temp snapshot it opened (a
      // random uuid); every status text must show the file the user opened.
      name: workbookDisplayName({ path, restoreTarget, csvSourcePath }),
      sha256: digest,
      fileBytes,
      ...(calcSettings?.fullCalcOnLoad ? { fullCalcOnLoad: true } : {}),
      // UniWork seam: re-asked on every (re)open, so a Save As to a plain
      // local path comes back unbound and editable.
      readOnly: suggestSaveAs === undefined && uniworkIsReadOnly(uniworkPath),
      ...(suggestSaveAs === undefined && uniworkIsBound(uniworkPath) ? { uniworkBound: true } : {}),
      needsSaveAs: suggestSaveAs !== undefined,
      passwordProtected: encrypted,
      ...(unsavedNew ? { unsavedNew: true } : {}),
      ...(csvSourcePath === undefined ? {} : { csvPath: csvSourcePath }),
      ...(emptyCsv ? { emptyCsv: true } : {}),
      restoredFromRecovery: restoreTarget !== undefined,
      automaticRecoveryDisabled,
    })
  } catch (error) {
    await rm(snapshotPath, { force: true }).catch(() => undefined)
    unsavedNewWorkbooks.delete(path)
    if (importTempDir !== undefined) {
      await cleanupImportTempDirectory(app.getPath('temp'), importTempDir)
    }
    throw error
  }
}

/// A 0-byte .xlsx is an empty workbook, not a corrupt one. The sidecar needs a
/// real archive, so a blank one opens from the temp dir with the original as
/// the write-back target (the restore path: Save writes it even with no edits).
async function openEmptyXlsx(path: string): Promise<{
  openPath: string
  importTempDir: string
  restoreTarget: string
  emptySource: true
}> {
  const directory = join(app.getPath('temp'), 'genoffice-imports', randomUUID())
  await mkdir(directory, { recursive: true })
  const openPath = join(directory, basename(path))
  try {
    await writeFile(openPath, (await csvToXlsxBufferForOpen('', 'Sheet1')).buffer)
  } catch (error) {
    await cleanupImportTempDirectory(app.getPath('temp'), directory)
    throw error
  }
  return { openPath, importTempDir: directory, restoreTarget: path, emptySource: true }
}

/** which legacy charset an Excel CSV most likely uses, judged by the UI language */
function legacyCsvCharset(): string | undefined {
  const byLang: Partial<Record<Lang, string>> = {
    zh: 'gb18030',
    'zh-TW': 'big5',
    ja: 'shift_jis',
    ko: 'euc-kr',
  }
  return byLang[getUiLang()]
}

/// .xls and .tsv open as a converted copy in the temp dir; the session
/// remembers the original's .xlsx sibling as the Save As default. .csv converts
/// the same way but keeps its file identity, so Save writes values back to it.
async function prepareWorkbookForOpen(
  client: XlsxSidecarClient,
  path: string,
  contents?: WebContents | undefined,
  parent?: BrowserWindow | undefined,
  options?: {
    skipRecoveryPrompt?: boolean
    /** the password to open an .xls, for one that has it */
    password?: string | undefined
    /** progress and cancellation for a delimited import */
    import?: {
      readonly onProgress?: (progress: CsvImportProgress) => void
      readonly signal?: AbortSignal
    }
  },
): Promise<{
  openPath: string
  suggestSaveAs?: string
  csvImport?: boolean
  csvSourcePath?: string
  emptyCsv?: boolean
  importTempDir?: string
  restoreTarget?: string
  emptySource?: boolean
  unsavedNew?: boolean
  unsavedWork?: boolean
} | null> {
  // G5-04g: the ORIGINAL user path is refused before this pipeline derives a
  // new one (the recovery-copy and empty-xlsx branches below rewrite openPath),
  // so a locked working copy never reaches a session under a derived path. null
  // is the pipeline's not-opened result; the guard in openWorkbookSession stays
  // as the backstop for the derived path.
  if (uniworkRefusesOpen(path)) return null
  // A shell-created "New spreadsheet" opens from a temp directory and has no
  // user-visible file yet: Save As produces it, and closing unsaved discards
  // the directory. The mark is consumed once the session exists (see
  // openWorkbookSession) so the name stays reserved through the open and a
  // reopened path is a normal file.
  const unsavedNew = unsavedNewWorkbooks.get(path)
  if (unsavedNew !== undefined) {
    const base = {
      suggestSaveAs: unsavedNew.suggestSaveAs,
      importTempDir: unsavedNew.tempDir,
      unsavedNew: true,
    }
    // a crash left work under this would-be name: offer it like a file's
    // recovery copy, opening the copy itself as the (still unsaved) workbook
    const recovery = pendingUnsavedNewRecoveryFor(unsavedNew.suggestSaveAs)
    if (recovery) {
      const choice =
        contents && !contents.isDestroyed()
          ? await promptRecoveryRestore(contents, unsavedNew.suggestSaveAs, recovery, false)
          : await promptRecoveryRestoreNative(unsavedNew.suggestSaveAs, recovery, parent, false)
      // the copy is what the recovery writer keeps overwriting, so the session
      // streams from the backing file, not from the copy
      if (choice === 'restore') {
        try {
          await copyFile(recovery, path)
        } catch (error) {
          await discardPreparedOpen({ openPath: path, importTempDir: unsavedNew.tempDir })
          throw error
        }
        return { openPath: path, ...base, unsavedWork: true }
      } else if (choice === 'discard') forgetUnsavedNewRecovery(unsavedNew.suggestSaveAs)
    }
    return { openPath: path, ...base }
  }
  const extension = path.slice(path.lastIndexOf('.') + 1).toLowerCase()
  if (!WORKBOOK_EXTS.has(extension)) throw new Error(`Unsupported workbook: ${extension}`)
  if (extension !== 'csv' && extension !== 'tsv' && extension !== 'xls') {
    // opens it with restoreTarget pointing back at the original, so a plain
    // Save writes straight back over the file the user opened — the restore
    // prompt (which spells out the overwrite) was the confirmation.
    // Merge sources are read-only picks: never surface (or worse, discard)
    // another workbook's crash recovery from here.
    const recovery = options?.skipRecoveryPrompt ? undefined : pendingRecoveryFor(path)
    if (recovery) {
      const choice =
        contents && !contents.isDestroyed()
          ? await promptRecoveryRestore(contents, path, recovery)
          : await promptRecoveryRestoreNative(path, recovery, parent)
      if (choice === 'restore') return { openPath: recovery, restoreTarget: path }
      if (choice === 'discard') clearWorkbookRecovery(path)
    }
    if (extension === 'xlsx' && (await stat(path)).size === 0) return openEmptyXlsx(path)
    return { openPath: path }
  }
  const stem = basename(path).replace(/\.[^.]+$/, '')
  // The copy of a protected workbook is not encrypted. It goes to the snapshots,
  // which only this user can read and which the next launch removes after a crash.
  const importRoot =
    options?.password === undefined
      ? join(app.getPath('temp'), 'genoffice-imports')
      : await getSessionSnapshotDirectory()
  const directory = join(importRoot, randomUUID())
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const openPath = join(directory, `${stem}.xlsx`)
  let emptyCsv = false
  try {
    if (extension === 'csv' || extension === 'tsv') {
      const csvStat = await stat(path)
      const limitBytes = delimitedImportLimit()
      if (csvStat.size > limitBytes) {
        const limitMb = Math.round(limitBytes / 1024 / 1024)
        const sizeMb = (csvStat.size / 1024 / 1024).toFixed(1)
        throw new Error(`${tm('errTooLarge', { mb: limitMb })} (${sizeMb} MB)`)
      }
      const converted = await csvToXlsxBufferForOpen(
        decodeCsvBuffer(await readFile(path), legacyCsvCharset()),
        'Sheet1',
        // A .tsv's delimiter is declared by its extension, and sniffing by
        // frequency can get it wrong: annotation-heavy exports (gene
        // descriptions, database cross-references) hold comma-separated
        // lists, so a narrow table ends up with more commas than tabs and
        // every row shatters on the comma. A .csv keeps the sniff — the prose
        // guard in resolveImportDelimiter is what that path needs.
        extension === 'tsv' ? '\t' : undefined,
        options?.import,
      )
      options?.import?.signal?.throwIfAborted()
      emptyCsv = converted.empty
      await writeFile(openPath, converted.buffer)
      options?.import?.signal?.throwIfAborted()
    } else {
      const file = await stat(path)
      if (!file.isFile()) throw new Error(tm('errNotFile'))
      if (file.size > MAX_LEGACY_INPUT_BYTES)
        throw new Error(tm('errTooLarge', { mb: MAX_LEGACY_INPUT_BYTES / (1024 * 1024) }))
      await client.convertWorkbook({ path, targetPath: openPath, password: options?.password })
    }
  } catch (error) {
    await cleanupImportTempDirectory(app.getPath('temp'), directory)
    throw error
  }
  // CSV keeps its file identity: Save writes the values back to the original
  // .csv (Excel's behavior), so no Save As detour is suggested. Legacy .xls and
  // view-only .tsv route the first save through Save As to a fresh .xlsx —
  // writing values back to a .tsv would need a tab serializer this path lacks.
  return extension === 'csv'
    ? {
        openPath,
        importTempDir: directory,
        csvImport: true,
        csvSourcePath: path,
        ...(emptyCsv ? { emptyCsv: true } : {}),
      }
    : { openPath, importTempDir: directory, suggestSaveAs: path.replace(/\.[^.]+$/, '.xlsx') }
}

/** shell-injected items appended to the File menu (e.g. Back to Home) */
let extraFileMenuItems: MenuItemConstructorOptions[] = []

export function setSheetsExtraFileMenuItems(items: MenuItemConstructorOptions[]): void {
  extraFileMenuItems = items
}

/** tab mode: closes the sheets tab instead of the whole shell window (Cmd+W / role:'close') */
let closeActiveTabHook: (() => void) | null = null
export function setSheetsCloseTabHook(fn: (() => void) | null): void {
  closeActiveTabHook = fn
}

/// The ribbon has no File tab; file commands live in
/// the application menu and are forwarded to the renderer.
function installApplicationMenu(): void {
  const sendMenuAction = sendSheetsMenuAction
  const labels = appMenuLabels(getUiLang())
  const isMac = process.platform === 'darwin'
  // the menu item's accelerator from the shortcut table (none when its key has no menu form)
  const acc = (item: SheetsMenuShortcut): { accelerator?: string } => {
    const accelerator = sheetsMenuAccelerator(item, isMac ? 'mac' : 'win')
    return accelerator ? { accelerator } : {}
  }
  const appMenu = appMenuTemplate(process.platform, labels, {
    appLabel: app.name,
    extra: [settingsMenuItem(labels)],
  })
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(appMenu ? [appMenu] : []),
      {
        label: tm('menuFile'),
        submenu: [
          {
            label: tm('menuOpenWorkbook'),
            ...acc('open'),
            click: () => sendMenuAction('open'),
          },
          ...(extraFileMenuItems.length > 0
            ? [{ type: 'separator' as const }, ...extraFileMenuItems]
            : []),
          { type: 'separator' },
          {
            label: tm('menuSave'),
            ...acc('save'),
            click: () => sendMenuAction('save'),
          },
          {
            // Excel's F12 / Shift+Cmd+S; the renderer handles the other Save As chords
            label: tm('menuSaveAs'),
            ...acc('saveAs'),
            click: () => sendMenuAction('save-as'),
          },
          { type: 'separator' },
          {
            label: tm('menuPrint'),
            ...acc('print'),
            click: () => sendMenuAction('print'),
          },
          { type: 'separator' },
          {
            label: tm('menuExportPdf'),
            click: () => sendMenuAction('export-pdf'),
          },
          {
            label: tm('menuExportCsv'),
            click: () => sendMenuAction('export-csv'),
          },
          { type: 'separator' },
          // ⌘W / Ctrl+W closes the workbook, as in Excel on both platforms
          // (Ctrl+F4 too: shell-shortcuts.ts in the shell)
          closeActiveTabHook
            ? {
                // closes the tab on every platform (the hook only exists in tab mode)
                label: tm('menuClose'),
                ...acc('close'),
                click: () => closeActiveTabHook?.(),
              }
            : { role: 'close' as const, label: tm('menuClose') },
          { type: 'separator' },
          settingsMenuItem(labels, undefined, { accelerator: isMac }),
        ],
      },
      {
        label: tm('menuEdit'),
        submenu: [
          // role: 'editMenu' would bind ⌘Z to webContents.undo(), a text-editing
          // no-op that starves Univer of the shortcut — forward it instead.
          {
            label: tm('menuUndo'),
            ...acc('undo'),
            click: () => sendMenuAction('undo'),
          },
          {
            // Excel's Ctrl+Y / Cmd+Y; Shift+Ctrl+Z still redoes through the renderer
            label: tm('menuRedo'),
            ...acc('redo'),
            click: () => sendMenuAction('redo'),
          },
          { type: 'separator' },
          { role: 'cut', label: labels.cut },
          { role: 'copy', label: labels.copy },
          { role: 'paste', label: labels.paste },
          { type: 'separator' },
          // the role selects the text of the focused element, which over the
          // grid is its empty hidden input: the renderer picks cells or text
          {
            label: labels.selectAll,
            accelerator: 'CmdOrCtrl+A',
            click: () => sendMenuAction('select-all'),
          },
        ],
      },
      // ⌘R is Fill Right and ⌘0/⌘+/⌘- hide columns / zoom the sheet; menu
      // accelerators would swallow them on macOS.
      viewMenuTemplate(labels, { devItems: !app.isPackaged, pageZoom: false }),
      windowMenuTemplate(process.platform, labels),
      helpMenuTemplate(labels),
    ]),
  )
}

/** stop the Rust sidecar; only once every window has closed, for Save in a close prompt needs it */
export function stopSheetsSidecar(): void {
  sidecar?.stop()
  sidecar = null
}

export {
  installApplicationMenu as installSheetsMenu,
  startCaptureServer as startSheetsCaptureServer,
}

/**
 * Attaches a proxy to the main process's global fetch (same source as
 * slides-main.applyMainProcessProxy): main-process Node fetch (undici) ignores
 * the system proxy by default, so direct connections from mainland networks to
 * overseas endpoints (image search) time out or get rejected by egress region
 * (403 Request not allowed). Only environment variables are read here: the
 * standalone module has no UniWork API host to probe the system proxy against.
 */
async function applyMainProcessProxy(): Promise<void> {
  const setDispatcher = async (proxyUrl: string) => {
    try {
      const { ProxyAgent, setGlobalDispatcher } = await import('undici')
      setGlobalDispatcher(new ProxyAgent(proxyUrl))
      // strip user:pass credentials before logging
      console.log('[proxy] main-process fetch via', proxyUrl.replace(/\/\/[^@/]*@/, '//***@'))
    } catch (e) {
      console.warn('[proxy] failed to set ProxyAgent:', e)
    }
  }
  const envProxy =
    process.env.HTTPS_PROXY ||
    process.env.https_proxy ||
    process.env.HTTP_PROXY ||
    process.env.http_proxy ||
    process.env.ALL_PROXY ||
    process.env.all_proxy
  if (envProxy) {
    await setDispatcher(envProxy)
    return
  }
}

export function startSheetsStandalone(): void {
  // no shell here: answer the renderer's UniWork AI flag pull with "off" instead of an unregistered channel
  observeStandaloneUserFiles(app, () => rendererUrl(runtime.rendererUrl, 'sheets'))
  answerUniworkAiFlagOff(ipcMain)
  answerUniworkCloudStatusOff(ipcMain)
  registerRendererScheme()
  installNavigationGuard(app)
  installContextMenu(app, () => contextMenuLabels(getUiLang()))
  // GENOFFICE_USER_DATA: test drivers point this at a scratch dir so automated
  // instances get their own userData AND single-instance lock (the lock is scoped
  // to userData), allowing parallel instances alongside a normal dev run.
  // Same dev-only hook as apps/slides/src/main/slides-main.ts.
  if (!app.isPackaged && process.env.GENOFFICE_USER_DATA) {
    app.setPath('userData', process.env.GENOFFICE_USER_DATA)
  }
  void applyMainProcessProxy()
  app.whenReady().then(() => {
    installRendererProtocol({ sheets: join(__dirname, '../renderer') })
    setUiLang(normalizeLang(process.env.GENOFFICE_LANG ?? app.getLocale()))
    installApplicationMenu()
    startCaptureServer()
    return createSheetsWindow()
  })
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
  app.on('will-quit', () => {
    stopSheetsSidecar()
  })
  app.on('activate', () => {
    if (!mainWindow) void createSheetsWindow()
  })
}

function resolveSidecarPath(): string {
  const executable = process.platform === 'win32' ? 'xlsx-sidecar.exe' : 'xlsx-sidecar'
  if (runtime.sidecarPath) return runtime.sidecarPath
  if (process.env.XLSX_SIDECAR_PATH) return process.env.XLSX_SIDECAR_PATH
  if (app.isPackaged) return join(process.resourcesPath, 'native', executable)
  return join(app.getAppPath(), 'native', 'xlsx-engine', 'target', 'release', executable)
}

function resolveClipboardHelperPath(): string | null {
  if (process.platform !== 'win32') return null
  const file = 'win-clipboard-helper.exe'
  if (app.isPackaged) return join(process.resourcesPath, 'native', file)
  // Both standalone Sheets and the Office shell host this module in development.
  const appRoot = app.getAppPath()
  const sheetsRoot = basename(appRoot) === 'shell' ? join(appRoot, '..', 'sheets') : appRoot
  return join(sheetsRoot, 'native', 'win-clipboard-helper', 'target', 'release', file)
}

/// Spawns the clipboard helper with the copied range's description. The EMF
/// it appends is an extra clipboard format beside the text the grid already
/// wrote, so every failure here — missing helper, busy clipboard, a crash —
/// degrades to the plain copy instead of surfacing an error.
async function appendCopyEmfToClipboard(request: unknown): Promise<{ ok: boolean }> {
  const helper = resolveClipboardHelperPath()
  if (!helper || !existsSync(helper)) return { ok: false }
  const payload = JSON.stringify(parseCopyEmfRequest(request))
  return await runCopyEmfHelper(helper, payload)
}

// A deleted original can be recreated. Other read errors do not establish
// that the file is unchanged, and must stop an in-place write.
// A sync client or scanner holds a file only for a moment: wait as long as the
// save's own rename does, then give the error text the renderer translates.
async function hashIfPresent(path: string): Promise<string | undefined> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await sha256File(path)
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? ''
      if (code === 'ENOENT') return undefined
      if (!['EBUSY', 'EPERM', 'EACCES'].includes(code)) throw error
      if (attempt >= 4) {
        throw new Error(`The save target is locked by another program: ${path}`, { cause: error })
      }
      await new Promise((resolve) => setTimeout(resolve, 50 * 2 ** attempt))
    }
  }
}

async function sha256File(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    const stream = createReadStream(path)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.once('error', reject)
    stream.once('end', () => resolve(hash.digest('hex')))
  })
}

async function closeAllSessions(entry: {
  client: XlsxSidecarClient
  sessions: Map<string, SessionInfo>
}): Promise<void> {
  const sessions = [...entry.sessions.entries()]
  entry.sessions.clear()
  await Promise.allSettled(
    sessions.map(async ([sessionId, session]) => {
      await cleanupSessionResources({
        tempRoot: app.getPath('temp'),
        snapshotPath: session.snapshotPath,
        importTempDir: session.importTempDir,
        closeSidecar: () => entry.client.close(sessionId),
      })
    }),
  )
}

export type { UniworkDocumentPolicy } from './uniwork-policy'
export { setUniworkDocumentPolicy } from './uniwork-policy'

/** Fires once per explicit user Save that wrote to the same path (UniWork seam). */
export function setSheetsUserSaveHook(hook: UserSaveHook | null): void {
  setUniworkUserSaveHook(hook)
}
