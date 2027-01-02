# Sheets port of 2027-01-01: places where the port touches our code

Branch `feature/UNI-3066-snap-sheets-port`. Source: GenOffice `9a180767d`. A file is listed when `develop`
held a change of our own in it. `theirs` means the file is now GenOffice's, `both` that it was merged.

## Sheets app

- `apps/sheets/docs/architecture.md` — both: our sections kept; upstream sections added.
- `apps/sheets/docs/compatibility.md` — both: our notes kept; upstream rows added.
- `apps/sheets/electron.vite.config.ts` — both: our build settings; upstream plugin added.
- `apps/sheets/src/ai/deterministic-planner.ts` — both: our planner; upstream operations added.
- `apps/sheets/src/main/sheets-main.ts` — both: open/save/recovery handlers, encrypted-open guard, UniWork document flows, Hide from AI, automation and CLI entry points; upstream handlers added around them. Replaced: our ask-to-save before File > Open replaces a workbook, by upstream's one call, which also keeps the recovery copy until the new file is in.
- `apps/sheets/src/preload/index.ts` — both: our bridge methods; upstream methods added. None replaced.
- `apps/sheets/src/renderer/AdvancedFilterDialog.tsx` — both: ours kept ("Move protected worksheet ranges safely and retain regional numbers and CSV precision").
- `apps/sheets/src/renderer/AllowEditRangesDialog.tsx` — theirs: our rule that spaces stay part of a range password moved to `allow-edit-ranges.ts` (ours).
- `apps/sheets/src/renderer/App.tsx` — both: Mind wiring, save/recovery, view-only and capability gates, large-file loading budget (`load-budget`), name validation, our AI panel Undo (`autoApplied`, `handleUndo`). Replaced by upstream: `queueFileDrawingInstall` (now `requestVisualInstall`), the wrong-password test in `finishOpening` (now a failure code, text in `error-text.ts`), `updateWorkbookPassword` error text (still through `localizeSaveError`). Left out: upstream AI roll-back and `onAttach` (also removed here).
- `apps/sheets/src/renderer/ChartPanels.tsx` — theirs: GenOffice's file keeps the lines we added ("Preserve worksheet headers, original file tables, chart axes and boolean cell values").
- `apps/sheets/src/renderer/ColorDropdown.tsx` — both: ours kept ("feat(web): honour capability flags, readOnly profile, and local Escape in sheets, slides, and pdf (UNI-1876)").
- `apps/sheets/src/renderer/ExcelShell.tsx` — both: our ribbon, its tabs and capability gates (upstream ribbon of 24/12 left out); dialogs and props of upstream ported into it by hunk; their `handleAttach` not taken.
- `apps/sheets/src/renderer/FindReplacePanel.tsx` — both: ours kept ("Keep typed replacement text when the Sheets search session updates").
- `apps/sheets/src/renderer/NotePicturesPane.tsx` — both: our pane; no remove button when view-only.
- `apps/sheets/src/renderer/PivotFieldPane.tsx` — both: ours kept ("feat(web): honour capability flags, readOnly profile, and local Escape in sheets, slides, and pdf (UNI-1876)").
- `apps/sheets/src/renderer/PrintDialog.tsx` — both: restyled; PDF export still behind our `exportPdf` capability; the two-sided choice is hidden in the web frame (`splitExport`), where the browser's print dialog decides.
- `apps/sheets/src/renderer/RecoveryDialog.tsx` — both: restyled; Escape still discards through `useModalDialog`.
- `apps/sheets/src/renderer/SheetTabContextMenu.tsx` — both: ours kept ("feat(web): honour capability flags, readOnly profile, and local Escape in sheets, slides, and pdf (UNI-1876)").
- `apps/sheets/src/renderer/SpellingDialog.tsx` — both: our design (learned and session-ignored words) with upstream behaviour.
- `apps/sheets/src/renderer/ThreadedCommentsPane.tsx` — both: ours kept ("feat(web): honour capability flags, readOnly profile, and local Escape in sheets, slides, and pdf (UNI-1876)").
- `apps/sheets/src/renderer/WorkbookVisuals.tsx` — both: our capability and read-only handling; frame changes now reported also when a sheet has no visuals.
- `apps/sheets/src/renderer/ai/aggregate-range.ts` — both: ours kept ("fix(sheets): preserve duplicate-removal undo and count disjoint streamed selections"). Upstream code now stands in `value`.
- `apps/sheets/src/renderer/ai/formula-audit.ts` — both: ours kept ("fix(sheets): project cross-sheet precedents against the referenced sheet (UNI-2278)").
- `apps/sheets/src/renderer/ai/image-skill.ts` — both: ours kept ("refactor(ai): remove the dead own-key leftovers earlier tasks parked (UNI-2309)").
- `apps/sheets/src/renderer/ai/workbook-readers.ts` — both: ours kept ("fix(sheets): drop the dead initial assignment of the formula provenance").
- `apps/sheets/src/renderer/app-constants.ts` — both: ours kept ("fix(sheets): edit Excel tables the way Excel does, and save the result").
- `apps/sheets/src/renderer/cell-font-fallback.ts` — theirs: GenOffice's file keeps the lines we added ("Bound sparse worksheet loads and retain recoverable copies until the user chooses").
- `apps/sheets/src/renderer/chart-sync-pending.ts` — both: ours kept ("Preserve worksheet headers, original file tables, chart axes and boolean cell values").
- `apps/sheets/src/renderer/consolidate.ts` — theirs: upstream fixes the 1e307 average fault we had fixed, and text-like labels too.
- `apps/sheets/src/renderer/control.ts` — both: ours kept ("fix(docs,sheets): project Hide from AI placeholders in control selection (UNI-2278)").
- `apps/sheets/src/renderer/csv-export.ts` — both: our canonical-number export and loss warning; formula preview suspended too, formula-leading fields neutralized, a partly loaded workbook is offered a full load.
- `apps/sheets/src/renderer/edit-journal.ts` — both: our `undoing` design; `NO_BORDER_STYLE` and the fitted-row cap added (`MAX_SAVE_STRUCTURAL_OPS` is now `MAX_SAVE_FITTED_SIZES` and counts fitted row sizes only).
- `apps/sheets/src/renderer/excel-365-aggregators.ts` — both: ours kept ("Move protected worksheet ranges safely and retain regional numbers and CSV precision").
- `apps/sheets/src/renderer/excel-shortcuts.ts` — both: our shortcut table; upstream keys added to it.
- `apps/sheets/src/renderer/formula-closure.ts` — both: ours kept ("fix(sheets): calculate formulas that name a table").
- `apps/sheets/src/renderer/formula-locale-coercion.ts` — both: ours kept ("fix(sheets): use decimal conventions for supported Office languages").
- `apps/sheets/src/renderer/function-arguments-runtime.ts` — both: ours kept ("Move protected worksheet ranges safely and retain regional numbers and CSV precision").
- `apps/sheets/src/renderer/global-shortcuts.ts` — both: our table-driven shortcuts (UNI-2011); upstream number-format keys added to the table.
- `apps/sheets/src/renderer/grid-growth.ts` — both: ours kept ("fix(sheets): grow worksheet grid on apply for writes past the current grid").
- `apps/sheets/src/renderer/load-budget.ts` — both: ours kept ("Load modest visible workbooks in the background after the grid opens").
- `apps/sheets/src/renderer/main.tsx` — both: our boot (language, theme, number locale, Mind flag); regional format and upstream dialog styles added.
- `apps/sheets/src/renderer/number-separators.ts` — both: our regional separators; upstream adds local month and day names on the same switch.
- `apps/sheets/src/renderer/numfmt-dialog.ts` — theirs: our regional numbers; upstream adds the region currency and date patterns.
- `apps/sheets/src/renderer/numfmt-fix.ts` — both: our separator-aware formatting, extended by upstream for date names.
- `apps/sheets/src/renderer/op-executor.ts` — both: our checks; `move_range` batch rule kept.
- `apps/sheets/src/renderer/page-layout-actions.ts` — both: ours kept ("fix(sheets): anchor drawings to the visible grid across hidden cells").
- `apps/sheets/src/renderer/paste-special.ts` — both: ours kept ("refactor(sheets): streamline filtered clipboard copy, paste and clarification").
- `apps/sheets/src/renderer/pivot-actions.ts` — both: ours kept ("fix(sheets): preserve typed pivot members and reconcile owned cache records").
- `apps/sheets/src/renderer/print-html.ts` — both: ours kept ("Preserve worksheet column widths in the print preview and PDF layout").
- `apps/sheets/src/renderer/ribbon-actions.ts` — both: ours kept ("fix(sheets): let a jump wait for the first render").
- `apps/sheets/src/renderer/save-actions.ts` — both: our save flow (forced UniWork write, recovery write-back, localized save errors); the "nothing to save" test now also covers those.
- `apps/sheets/src/renderer/shape-draw.ts` — both: ours kept ("fix(sheets): anchor drawings to the visible grid across hidden cells").
- `apps/sheets/src/renderer/sheet-protection.ts` — both: ours kept ("fix(sheets): edit Excel tables the way Excel does, and save the result").
- `apps/sheets/src/renderer/sheet-split.ts` — both: ours kept ("fix(sheets): let the wheel scroll the sheet in a direction a split does not divide").
- `apps/sheets/src/renderer/styles.css` — both: all our rules and tokens; upstream format-pane rules appended, and its rules for the number-as-text card, page-break handles, chart error lines, panel glyphs and the top-right toast. Our old floating `.chart-format-pane` rules are gone, as upstream's are: the pane docks beside the grid.
- `apps/sheets/src/renderer/dialogs-insert.css` — ours added: in a short window the function arguments dialog scrolls its description, so the argument rows stay in view.
- `packages/ui/src/dialog.css` — ours added: a dialog body never scrolls sideways.
- `apps/sheets/src/renderer/table-design.ts` — both: ours kept ("fix(sheets): give a copied sheet the table changes made before the copy").
- `apps/sheets/src/renderer/threaded-comment-marker.ts` — both: ours kept ("fix(sheets): server comments adopt the frame seam, fit under the frame bar and keep labels honest (G8-13)").
- `apps/sheets/src/renderer/threaded-comments.ts` — both: ours kept ("feat(sheets): server-mode comment panel per cell/range (G8-13)").
- `apps/sheets/src/renderer/toast-bus.ts` — both: ours kept ("Share editor notifications and preserve the current display on unmount").
- `apps/sheets/src/renderer/undo-carry.ts` — both: ours kept ("fix(sheets): edit Excel tables the way Excel does, and save the result").
- `apps/sheets/src/renderer/univer-locales.ts` — both: ours kept ("fix(sheets): translate the table-filter popup column actions Univer ships in English (SH-W4-V3)").
- `apps/sheets/src/renderer/univer-state.ts` — both: ours kept ("fix(sheets): edit Excel tables the way Excel does, and save the result").
- `apps/sheets/src/renderer/univer-sync.ts` — both: our large-workbook loading, protection and filter handling; upstream loading and paint changes merged by hunk.
- `apps/sheets/src/renderer/visual-arrange-actions.ts` — both: ours kept ("fix(sheets): anchor drawings to the visible grid across hidden cells").
- `apps/sheets/src/shared/desktop-api.ts` — both: our API members and capability flags; upstream members added. None replaced.
- `apps/sheets/src/shared/ipc-channels.ts` — both: our channels and limits; upstream channels added.
- `apps/sheets/src/shared/resolve-save-request.ts` — both: our save resolution (cell images, filters, safe save inputs); `set-size` now also carries `fitted`.

## Engine (`apps/sheets/native/xlsx-engine`)

- `apps/sheets/native/xlsx-engine/src/convert.rs` — both: engine: fix(sheets): keep each column's style, repeated merges and the document title from an ODS
- `apps/sheets/native/xlsx-engine/src/spreadsheetml.rs` — theirs: engine: Preserve BIFF cell styles and inherited ODS range sheets on import
- `apps/sheets/native/xlsx-engine/src/table_styles.rs` — both: engine: fix(sheets): keep a date-group filter of a column the engine cannot read
- `apps/sheets/native/xlsx-engine/src/tests.rs` — both: engine: fix(sheets): keep a date-group filter of a column the engine cannot read
- `apps/sheets/native/xlsx-engine/src/worksheet.rs` — both: engine: fix(sheets): keep a date-group filter of a column the engine cannot read
- `apps/sheets/native/xlsx-engine/src/xls_biff.rs` — both: engine: Preserve BIFF cell styles and inherited ODS range sheets on import
- `apps/sheets/native/xlsx-engine/src/xlsx_package.rs` — theirs: engine: Preserve BIFF cell styles and inherited ODS range sheets on import

- Not ported, open: the engine half of large-workbook streaming (genoffice `8f3030834`, older than these snapshots; `2026-12-02-delta.md` asks for its own round). The app half came with the finished editor and stays inactive: main asks for a progressive open, our engine ignores the flag, so no sheet is ever `progressive` and workbooks open as they do on `develop`. A trial apply on 02/01 left 21 conflicts in five engine files, where upstream's index scheduler meets our pass-based web index. `tests/progressive-index-renderer.test.ts` is skipped until then.

## GenOffice faults seen while trying it, written down and not fixed

- On Windows a write the engine is refused (`Access is denied. (os error 5)`) is shown raw, without the Save As advice of S01: `isWriteRefused` (`packages/ui/src/file-error.ts`) knows only the error numbers of Unix (1, 13, 30). The file and the edit are both kept, and Save As works by hand.
- The number-as-text card stays up after the pointer leaves the grid for the ribbon, until the pointer passes over another cell.

## Shared packages

- `packages/electron-utils/src/index.ts` — both: our exports; program-files and screen-capture added.
- `packages/ui/src/index.ts` — both: our exports; upstream exports added.
- `packages/ui/src/tokens.css` — both: our tokens; upstream tokens added in all three blocks.
- `packages/xlsx-gateway/src/domain/workbook-dsl.ts` — both: ours kept ("Move protected worksheet ranges safely and retain regional numbers and CSV precision").
- `packages/xlsx-gateway/src/domain/workbook.types.ts` — both: ours kept ("Move protected worksheet ranges safely and retain regional numbers and CSV precision").
- `packages/xlsx-gateway/src/gateway/xlsx-escapes.ts` — theirs: GenOffice's file keeps the lines we added ("Preserve worksheet headers, original file tables, chart axes and boolean cell values").
- `packages/xlsx-gateway/src/gateway/xlsx-gateway.ts` — both: our protections and save passes; new cells take their row or column format, renamed sheets restored in live formulas.
- `packages/xlsx-gateway/src/gateway/xlsx-package-io.ts` — both: ours kept ("fix(sheets): keep native file copying out of the web save pipeline").
- `packages/xlsx-gateway/src/gateway/xlsx-page-setup.ts` — theirs: GenOffice's file keeps the lines we added ("Preserve worksheet headers, original file tables, chart axes and boolean cell values").
- `packages/xlsx-gateway/src/gateway/xlsx-pivot-add.ts` — both: ours kept ("style: format the files this branch changed").
- `packages/xlsx-gateway/src/gateway/xlsx-structure.ts` — both: ours: a cell formula that loses its reference saves as `#REF!` with the sheet, where upstream aborts the save; upstream range, rule and fitted-size changes merged.

## S01, a refused save (merged from `feature/UNI-3066-snap-save-refused` at `d9278195a`)

- `apps/sheets/src/renderer/save-actions.ts` — both: `localizeSaveError` keeps our messages first and then names a refused write.
- `apps/sheets/src/renderer/App.tsx` — both: `saveFromGrid` goes on to Save As when the write is refused; the view-only and recovery gates of `handleSave` are unchanged.
- `packages/electron-utils/src/atomic-write.ts`, `dialog-memory.ts` — the shared helpers the sheet main process saves and picks a folder with; changed by S01, no sheet code of ours changed.

## S38, the box over a selection (merged from `feature/UNI-3066-snap-shell-port` at `e994d78c4`)

- `apps/sheets/src/renderer/ai/AiSelectionAsk.tsx` — both: GenOffice's wrapper on the shared `AiAskBox`; ours kept: Mind's mark on the button, the title, the selected range under it, the close button, and switching the button off closes the box. The box sends nothing itself: the words go to the Mind panel as before.
- `apps/sheets/src/renderer/App.tsx`, `ExcelShell.tsx` — both: the unsent words are kept until another workbook opens or the account is cut.
- `packages/ui/tests/mind-box.test.tsx` — ours: the sheet wrapper left the list, as it no longer draws its own box (`AiAskBox.tsx` is on it).

## CLI and web

- `packages/cli/src/formats/xlsx.ts`, `xlsx-gateway-ops.ts`, `xlsx-catalog.ts`, `commands/sheet.ts` — both: in-cell pictures and custom margins added; our recalculation and rename handling unchanged.
- `packages/xlsx-gateway/src/gateway/xlsx-gateway.ts` — ours: GenOffice's restoring of original sheet names inside the writer is not taken, because our CLI and save resolution already do it and doing both renamed a swapped reference twice.
- `web/modules/sheets/engine/save-plan.ts` — both: cleared cell pictures reach the web save.
- `web/modules/sheets/bridge.test.ts` — ours: narrows the save result, which can now say the session was kept (the web frame never does).

## Strings and package files

- `apps/sheets/src/renderer/i18n/app/*.ts` (all languages) — both: our strings kept; upstream keys added; 18 existing strings take upstream's new shorter wording (series, pivot overlap, subtotal, consolidate, goal seek, fill series, spelling).
- `apps/sheets/src/renderer/i18n/dialogs/*.ts` — both: existing dialog strings take upstream's new wording; two Vietnamese strings written by hand.
- `packages/ui/package.json`, `packages/electron-utils/package.json` — both: new exports added.

## Our tests

Our cases are kept. Where upstream changed a behaviour the test file is upstream's newer one or was adapted:

- `apps/sheets/tests/allow-edit-ranges.test.ts` — ours: expects the spaces of a password to be kept.
- `apps/sheets/tests/remove-duplicates-gate.test.ts` — both: the mock carries `sheetProtections`.
- `apps/sheets/tests/workbook-skill-tools.test.ts` — both: expects our "Undo" wording (upstream says "Revert changes").
- `apps/sheets/tests/web-capabilities.test.ts` — both: passes the new shell props.
- `apps/sheets/tests/regional-format.test.ts` — both: reads the keys from our shortcut table.
- `apps/sheets/tests/canonical-read-interleave.test.ts` — both: registers the render engine plugin.
- `apps/sheets/tests/modal-dialog.test.ts` — both: the password-focus case (GenOffice `c64999eee`) is replaced by upstream's newer handling (focus returns on blur).
- `apps/sheets/tests/print-workbook-readiness.test.ts` — both: upstream loads only the printed sheet, so the "joins it" case is now "runs after it".
- `apps/sheets/tests/consolidate.test.ts`, `consolidate-eval.test.ts` — theirs: upstream's cases cover the large averages we tested.
