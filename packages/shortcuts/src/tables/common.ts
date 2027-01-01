// common shortcut table. The block between the @generated markers is written
// by scripts/gen-tables.mjs from tests/fixtures/shortcuts.csv: change the CSV and
// regenerate, or put hand-maintained rows in `manual` below.
import { mergeRows } from '../table'
import type { ShortcutAction, ShortcutNote, UnmappedShortcut } from '../types'

// @generated-begin
const generated: readonly ShortcutAction[] = [
  // Open file
  {
    id: 'common-03',
    scope: 'common',
    win: ['Ctrl+O'],
    mac: ['Cmd+O'],
    web: { win: [], mac: [] },
    match: 'key',
    guard: { noRepeat: true },
  },
  // Save
  {
    id: 'common-04',
    scope: 'common',
    win: ['Ctrl+S'],
    mac: ['Cmd+S'],
    web: { win: [], mac: [] },
    match: 'key',
    guard: { noRepeat: true },
  },
  // Print
  {
    id: 'common-06',
    scope: 'common',
    win: ['Ctrl+P'],
    mac: ['Cmd+P'],
    web: { win: [], mac: [] },
    match: 'key',
    guard: { noRepeat: true },
  },
  // Expand / collapse the ribbon
  {
    id: 'common-10',
    scope: 'common',
    win: ['Ctrl+F1'],
    mac: ['Alt+Cmd+R'],
    web: { win: [], mac: [] },
    match: 'key',
    guard: { noRepeat: true },
  },
  // Tell Me / Search the ribbon (Alt+Q)
  {
    id: 'common-15',
    scope: 'common',
    win: ['Alt+Q'],
    mac: [],
    match: 'key',
    guard: { noRepeat: true },
  },
]

export const commonUnmapped: readonly UnmappedShortcut[] = [
  {
    id: 'common-01',
    part: 'row',
    reason:
      'desktop: proposal has prose: "Ctrl+N / Cmd+N on the New item of every module menu (Excel Mac prints Cmd+N or Ctrl+N; Docs already same)"; web: proposal has prose: "no key: Ctrl+N / Cmd+N stay the browser\'s new window (Chromium reserved); New = menu item / button, MS web route is the address-bar URL Word.new / Excel.new / PowerPoint.new (ppt.new)"',
  },
  {
    id: 'common-02',
    part: 'desktop.win',
    reason:
      'proposal has prose: "KEEP only if Word "Apply the Normal style" Ctrl+Shift+N (Word 95ef... L1357) is not given to the editor; else move New window to menu only. Decision with S-docs"',
  },
  {
    id: 'common-02',
    part: 'desktop.mac',
    reason:
      'proposal has prose: "KEEP only if Word "Apply the Normal style" Ctrl+Shift+N (Word 95ef... L1357) is not given to the editor; else move New window to menu only. Decision with S-docs"',
  },
  {
    id: 'common-02',
    part: 'row',
    reason: 'no chord left on any platform',
  },
  {
    id: 'common-03',
    part: 'web.win',
    reason:
      "proposal has prose: \"Excel: Ctrl+O / Cmd+O handled by the page (preventDefault), the way Excel web's opt-in 'Override browser shortcuts' lets Excel keep it [MS-WEB-ALT] | Word, PowerPoint: Ctrl+O / Cmd+O handled in the frame where UniWork has an Open action [ Ctrl+O is not Chromium-reserved]; where there is no Open action the browser keeps Ctrl+O; mac from desktop, web page has no Mac column\"",
  },
  {
    id: 'common-03',
    part: 'web.mac',
    reason:
      "proposal has prose: \"Excel: Ctrl+O / Cmd+O handled by the page (preventDefault), the way Excel web's opt-in 'Override browser shortcuts' lets Excel keep it [MS-WEB-ALT] | Word, PowerPoint: Ctrl+O / Cmd+O handled in the frame where UniWork has an Open action [ Ctrl+O is not Chromium-reserved]; where there is no Open action the browser keeps Ctrl+O; mac from desktop, web page has no Mac column\"",
  },
  {
    id: 'common-04',
    part: 'web.win',
    reason:
      'proposal has prose: "Ctrl+S / Cmd+S (preventDefault in frame; keep frame focus after dialogs); PowerPoint web autosaves and prints no key"',
  },
  {
    id: 'common-04',
    part: 'web.mac',
    reason:
      'proposal has prose: "Ctrl+S / Cmd+S (preventDefault in frame; keep frame focus after dialogs); PowerPoint web autosaves and prints no key"',
  },
  {
    id: 'common-05',
    part: 'row',
    reason:
      'desktop: proposal has prose: "Docs and Sheets: F12 (Windows) and Shift+Cmd+S (Mac); Docs must free Ctrl+Shift+S for Word "Apply Styles"; Slides/PDF/Markdown/HTML: Ctrl+Shift+S unchanged"; web: proposal has prose: "Docs: F12 / Cmd+Shift+S [DESKTOP-FALLBACK; D8: test F12 in browsers, replace if DevTools wins] | Sheets: Alt+F2 / not documented [MS-WEB win; Mac"',
  },
  {
    id: 'common-06',
    part: 'web.win',
    reason:
      'proposal has prose: "Ctrl+P / Cmd+P (preventDefault so the browser does not print the host page); mac from desktop for Word/Excel, web page has no Mac column; PowerPoint web prints Cmd+P"',
  },
  {
    id: 'common-06',
    part: 'web.mac',
    reason:
      'proposal has prose: "Ctrl+P / Cmd+P (preventDefault so the browser does not print the host page); mac from desktop for Word/Excel, web page has no Mac column; PowerPoint web prints Cmd+P"',
  },
  {
    id: 'common-07',
    part: 'row',
    reason:
      'desktop: proposal is conditional: "Windows Ctrl+W (Word, Excel); PowerPoint Windows page prints Ctrl+D (low confidence, see notes) so KEEP Ctrl+W, with Ctrl+F4 (GenOffice #3085); Mac: KEEP Cmd+W (Excel, PowerPoint print Cmd+W; Word Mac prints Cmd+F4, add it as hidden alias only if stage 2 confirms)"; web: proposal has prose: "Ctrl+W / Cmd+W stay the browser\'s close tab (MS: \'press Ctrl+W to close the browser tab\'); in-app Close item: Alt+Shift+W / not documented [Mac"',
  },
  {
    id: 'common-08',
    part: 'row',
    reason:
      'desktop: proposal has prose: "Windows: add Ctrl+Q only for PowerPoint-parity if stage 2 wants it (Word/Excel Windows pages do not document a quit key); macOS Cmd+Q already same"; web: proposal has prose: "KEEP none (browser owns it; Chromium reserves IDC_EXIT)"',
  },
  {
    id: 'common-09',
    part: 'row',
    reason:
      'desktop: proposal has prose: "F6 / Shift+F6 exactly as MS (region list per module: ribbon, document, side pane, status bar)"; web: proposal has prose: "Ctrl+F6 / Shift+Ctrl+F6 inside each frame (preventDefault) / Cmd+F6 / Shift+Cmd+F6"',
  },
  {
    id: 'common-10',
    part: 'web.win',
    reason:
      'proposal has prose: "Docs: Ctrl+F3 / not documented [MS-WEB win; Mac desktop Mac prints none]"',
  },
  {
    id: 'common-10',
    part: 'web.mac',
    reason:
      'proposal has prose: "Docs: Ctrl+F3 / not documented [MS-WEB win; Mac desktop Mac prints none]"',
  },
  {
    id: 'common-11',
    part: 'row',
    reason:
      'desktop: proposal has prose: "drop or move; Word Ctrl+Alt+K is "Enable AutoFormat" (word L1353)"; web: proposal has prose: "KEEP existing as menu item only: no shortcut (Ctrl+Alt is AltGr on many layouts)"',
  },
  {
    id: 'common-12',
    part: 'row',
    reason:
      'desktop: proposal is conditional: "KEEP Alt reveals the menu bar for now; ribbon key tips would need Alt to move to the ribbon (decision with S-table)"; web: proposal is conditional: "Backlog (access keys not in scope for stage 2). Target when built: Docs Alt+Period / Control+Period (MS web); Sheets Alt+Period (.) / Control+Option ( Slides Alt+Period / Ctrl+Period (MS web); Alt alone must not be swallowed"',
  },
  {
    id: 'common-13',
    part: 'row',
    reason:
      'desktop: proposal has prose: "F1 opens the in-app help / shortcut sheet"; web: proposal has prose: "no in-frame key: F1 stays the browser\'s, as MS says for Word, Excel and PowerPoint web (\'common shortcuts like F1 (Help) and Ctrl+O (Open) apply to the web browser\'); Help by button / menu entry, as docs-094, sheets-86 and slides-73. Excel web\'s Override browser shortcuts setting (opt-in, off by default) is not adopted"',
  },
  {
    id: 'common-14',
    part: 'row',
    reason:
      'desktop: proposal has prose: "Cmd+/ on Mac matches Excel for Mac; Windows: MS does not document Ctrl+/, so KEEP as UniWork-wide convention"; web: proposal has prose: "Docs: no key (Ctrl+/ is Numbered list in MS Word web; the shortcut sheet is a Help menu entry / button) | Sheets: Ctrl+/ / Cmd+/ (MS Excel web prints no key for Help > Keyboard Shortcuts and its table uses Ctrl+/ for nothing; Cmd+/ is the Excel Mac desktop key for the Help window) | Slides: Ctrl+/ / Cmd+/ (MS PowerPoint web prints no key for it and uses Ctrl+/ and Cmd+/ for nothing)"',
  },
  {
    id: 'common-15',
    part: 'desktop.mac',
    reason: "Microsoft prints no Mac key; keep today's Mac binding (contract 3.1)",
  },
  {
    id: 'common-16',
    part: 'row',
    reason:
      'desktop: proposal has prose: "Word, PowerPoint: Ctrl+Plus / Cmd+Plus (menu accelerator = unshifted = key, already close). Sheets: Excel zoom is Ctrl+Alt+=; our Ctrl+Alt+= scales the interface, so use another chord for interface scale"; web: proposal has prose: "Docs, Slides: Ctrl++ / Cmd++ where the frame has in-app zoom (browser zoom otherwise) | Sheets: KEEP existing zoom (Excel Ctrl+Alt+= not proposed: AltGr)"',
  },
  {
    id: 'common-17',
    part: 'row',
    reason:
      'desktop: proposal has prose: "as common-16; Sheets keeps Ctrl+- for Delete cells (Excel row), zoom via Ctrl+Alt+-"; web: proposal has prose: "Docs, Slides: Ctrl+- / Cmd+- where the frame has in-app zoom | Sheets: KEEP existing zoom (Excel Ctrl+Alt+- not proposed: AltGr)"',
  },
  {
    id: 'common-18',
    part: 'row',
    reason:
      'desktop: same as web, and web is unmapped; web: proposal has prose: "Docs: Ctrl+0 / Cmd+0 = 100% [DESKTOP-FALLBACK] | PDF: Ctrl+0 = 100% (Edge), fit-width on Ctrl+\\ | Sheets: KEEP Ctrl+0 = Hide columns (Excel web prints it)"',
  },
  {
    id: 'common-19',
    part: 'row',
    reason: 'KEEP on a row that names several sub-actions',
  },
  {
    id: 'common-20',
    part: 'desktop.win',
    reason:
      'proposal has prose: "F11 (Edge) / Cmd+Ctrl+F; PowerPoint Windows page prints Ctrl+F1 for full screen but also for the ribbon, so do not copy it (open question)"',
  },
  {
    id: 'common-20',
    part: 'desktop.mac',
    reason:
      'proposal has prose: "F11 (Edge) / Cmd+Ctrl+F; PowerPoint Windows page prints Ctrl+F1 for full screen but also for the ribbon, so do not copy it (open question)"',
  },
  {
    id: 'common-20',
    part: 'row',
    reason: 'no chord left on any platform',
  },
  {
    id: 'common-21',
    part: 'desktop.win',
    reason:
      'proposal is conditional: "F12 and Ctrl+Shift+I identical in dev and packaged builds for all modules, or remove everywhere in packaged builds (product decision: Slides always-on is the outlier)"',
  },
  {
    id: 'common-21',
    part: 'desktop.mac',
    reason:
      'proposal is conditional: "F12 and Ctrl+Shift+I identical in dev and packaged builds for all modules, or remove everywhere in packaged builds (product decision: Slides always-on is the outlier)"',
  },
  {
    id: 'common-21',
    part: 'row',
    reason: 'no chord left on any platform',
  },
  {
    id: 'common-22',
    part: 'desktop.win',
    reason:
      'proposal has prose: "KEEP no reload in packaged builds (Cmd+R is Fill Right in Excel Mac, so it must not reload a Sheets tab)"',
  },
  {
    id: 'common-22',
    part: 'desktop.mac',
    reason:
      'proposal has prose: "KEEP no reload in packaged builds (Cmd+R is Fill Right in Excel Mac, so it must not reload a Sheets tab)"',
  },
  {
    id: 'common-22',
    part: 'row',
    reason: 'no chord left on any platform',
  },
  {
    id: 'common-dialog-keys',
    part: 'row',
    reason:
      'desktop: proposal has prose: "same"; web: proposal has prose: "KEEP Esc / Enter; add isComposing / keyCode 229 guards to every Enter-confirm handler"',
  },
]

export const commonNotes: readonly ShortcutNote[] = [
  {
    id: 'common-02',
    part: 'web',
    detail: 'the browser keeps the Microsoft key',
  },
  {
    id: 'common-03',
    part: 'web',
    detail:
      'ALT-PROPOSED without a single chord: "MS web prints no Open row and no override setting for them;"',
  },
  {
    id: 'common-10',
    part: 'web',
    detail:
      'ALT-PROPOSED without a single chord: "suggestion Cmd+Option+R = desktop Word Mac] | Sheets: Ctrl+F"',
  },
  {
    id: 'common-15',
    part: 'web.mac',
    detail: 'no web chord (not documented)',
  },
  {
    id: 'common-20',
    part: 'web',
    detail: 'the browser keeps the Microsoft key',
  },
  {
    id: 'common-21',
    part: 'web',
    detail: 'the browser keeps the Microsoft key',
  },
  {
    id: 'common-22',
    part: 'web',
    detail: 'the browser keeps the Microsoft key',
  },
]
// @generated-end

/** Hand-maintained rows: an entry with a generated id replaces that row. */
const manual: readonly ShortcutAction[] = [
  // Expand / collapse the ribbon. The CSV's web column is per module (Docs Ctrl+F3, MS web;
  // Sheets / Slides: the desktop key as DESKTOP-FALLBACK), so the common row keeps the desktop
  // chords on the web; the Docs table overrides its own web key (docs-086, webAlt Ctrl+F3).
  {
    id: 'common-10',
    scope: 'common',
    win: ['Ctrl+F1'],
    mac: ['Alt+Cmd+R'],
    web: { win: ['Ctrl+F1'], mac: ['Alt+Cmd+R'] },
    match: 'key',
    guard: { noRepeat: true },
  },
  // New document / workbook / presentation (every shell-owned File menu; the browser keeps Ctrl+N)
  {
    id: 'common-01',
    scope: 'common',
    win: ['Ctrl+N'],
    mac: ['Cmd+N'],
    web: { win: [], mac: [] },
    match: 'key',
    guard: { noRepeat: true },
  },
  // Close document / tab: Cmd+W on macOS (D7), Office's Ctrl+F4 too on
  // Windows; the web build keeps the browser's Ctrl+W
  {
    id: 'common-07',
    scope: 'common',
    win: ['Ctrl+W', 'Ctrl+F4'],
    mac: ['Cmd+W'],
    web: { win: [], mac: [] },
    match: 'key',
    guard: { noRepeat: true },
  },
  // Next / previous region (the shell cycles its window regions; Shift reverses). No repeat:
  // a held key would flip focus between the regions on every keydown.
  {
    id: 'common-09',
    scope: 'common',
    win: ['F6', 'Shift+F6'],
    mac: ['F6', 'Shift+F6'],
    match: 'key',
    guard: { noRepeat: true },
  },
  // Zoom in / out / reset: on the Home page this is the interface scale, a document tab
  // keeps its own zoom keys. The Ctrl+Alt chords left (Excel's grid zoom, AltGr on Windows).
  {
    id: 'common-16',
    scope: 'common',
    win: ['Ctrl+Equal', 'Ctrl+Shift+Equal', 'Ctrl+NumpadAdd'],
    mac: ['Cmd+Equal', 'Shift+Cmd+Equal', 'Cmd+NumpadAdd'],
    match: 'key',
    guard: {},
  },
  {
    id: 'common-17',
    scope: 'common',
    win: ['Ctrl+Minus', 'Ctrl+NumpadSubtract'],
    mac: ['Cmd+Minus', 'Cmd+NumpadSubtract'],
    match: 'key',
    guard: {},
  },
  {
    id: 'common-18',
    scope: 'common',
    win: ['Ctrl+0', 'Ctrl+Numpad0'],
    mac: ['Cmd+0', 'Cmd+Numpad0'],
    match: 'key',
    guard: { noRepeat: true },
  },
  // Full screen (F11; the macOS role's Ctrl+Cmd+F)
  {
    id: 'common-20',
    scope: 'common',
    win: ['F11'],
    mac: ['Ctrl+Cmd+F'],
    web: { win: [], mac: [] },
    match: 'key',
    guard: { noRepeat: true },
  },
  // Developer tools (development builds only): Ctrl+Shift+I works in every window; F12 is
  // also Save As in the Word-style modules, so it opens DevTools only where it is free
  {
    id: 'common-21',
    scope: 'common',
    win: ['Ctrl+Shift+I', 'F12'],
    mac: ['Alt+Cmd+I'],
    web: { win: [], mac: [] },
    match: 'key',
    guard: { noRepeat: true },
  },
]

export const commonShortcuts: readonly ShortcutAction[] = mergeRows(generated, manual)

/** Why a manual row has no chord on a surface or platform, and remarks on manual rows:
 * merged after the generated lists into `SHORTCUT_UNMAPPED` / `SHORTCUT_NOTES`. */
export const commonManualUnmapped: readonly UnmappedShortcut[] = []
export const commonManualNotes: readonly ShortcutNote[] = [
  {
    id: 'common-01',
    part: 'web',
    detail:
      'the browser keeps Ctrl+N / Cmd+N (new window); New on the web is the Word.new route, no key',
  },
  {
    id: 'common-07',
    part: 'web',
    detail: "the browser keeps Ctrl+W / Cmd+W (close tab); Close on the web is the browser's",
  },
]
