# Where the shell and shared port touches our own code (UNI-3066)

One line per file: what the port does to it, and what was kept (ours, theirs, or both merged).

## Fixes of our own made on the way (not from GenOffice)

- `apps/sheets/src/main/sheets-main.ts` (`writeNewWorkbookRecovery`, new; used by the recovery IPC and `copyToNewWorkbookRecovery`): a never-saved workbook is listed in `unsaved-new.json` before its recovery copy is written, so a crash between the two cannot orphan the copy. Both merged; the clear-epoch rules of `writeRecoveryFile` are unchanged.
- `apps/slides/src/main/video-export.ts` (`cancel`): ours. The encoder is killed with SIGKILL, because FFmpeg sits on a SIGTERM while it waits for a frame.

## Port rows

- `packages/project-store/src/store.ts` (S03): both merged. Upstream's casing-blind identity for share paths went into our store; `deleteProject` keeps our "first displayed spelling" dedup and `forgetFiles` (ours) compares by the same identity. The long-path UNC test now expects the short share spelling, as upstream's does.
- `apps/shell/src/main/index.ts` (S11): the forced `setAccessibilitySupportEnabled(true)` is gone, as upstream. (S19): dev and test runs on macOS use the mock keychain; our userData choice below it is unchanged.
- `apps/sheets/src/main/sheets-main.ts` (S11): the same forced call removed from the standalone start.
- `apps/shell/src/main/renderer-watchdog.ts` (S13): both merged. Upstream's macOS footprint and the six-button cap went into our watchdog; our pid+creationTime keys, numbered/foldered document labels and detached-window handling are kept.
- `apps/shell/src/main/renderer-gone.ts` and its wiring in `index.ts` (S12): both merged. The task-limit wording and default button are upstream's; our reopen target (`reopenPathFor`), Retry and "recorded" lines are kept (no Retry line under a task limit).
- `apps/{docs,html,markdown,pdf,sheets,slides}/src/main/*-main.ts` (S20): one `paintThemeSurfaceWhileLoading(view)` call after each editor view is created (Slides: inside `armVibrancy`, replacing its fixed white). Nothing of ours removed.
- `apps/shell/src/main/window-background.ts` (S20): the colours moved to `electron-utils/view-background.ts`; same values, our `window-background.test.ts` unchanged.
- `apps/shell/src/main/file-index/indexer.ts`, `scan.ts` (S14): both merged by three-way merge, no conflict.
- `apps/shell/src/renderer/src/TabBar.tsx` (S21): ours kept; only the tab's icon now goes through `tabIcon`, which shows the TXT/JSON badge. The UniWork status marker over the icon is unchanged. `FileBadge.tsx` (ours) gains the `json` entry.
- `apps/shell/src/main/tab-manager.ts` (S25): our `untitled()` now numbers the later new documents of a kind, as upstream's. Nothing else changed by this row.
- `packages/ui/src/Markdown.tsx`, `markdown.css` (S18): both merged. Only upstream's direction attributes and `tableDir` went in; our math budget, inline tokens, `lead` and link handling are unchanged (`lead`'s own paragraph also takes `dir="auto"`).
- `apps/shell/src/main/update-window.ts` (S15): both merged. Upstream's centred card and `holdUpdateWindow` went into ours; `registerUpdateIpc` on the sender-guarded ipc and `updateWindowContents` are kept.
- `apps/shell/src/main/updater.ts` (S15): both merged. The seven-day snooze is kept through `dismissedStore`, our fourth argument `installWhenClosed` stays before it, and our macOS release notifier records and honours the same snooze.
- `apps/shell/src/renderer/src/AppFrame.tsx`, `preload/index.ts`, `shared/home-api.ts`, `main/index.ts` (S15): ours, plus upstream's `setOnboardingOnScreen` signal. Its star prompt stays out.
- `packages/cli/src/formats/docx.ts` (S04, S05, S08): both merged. Ours kept: `describeDocument` reads a table through `tableOps.tableText`, the per-section `titlePg` of `headerFooterState`. Upstream's `kind: 'image'` for a picture paragraph is left out: it calls `isPictureParagraph` of the Docs app, which is not ported yet.
- `packages/cli/src/formats/xlsx-dsl.ts` (S08): ours `loadSafeZip` kept; the width cap merged in.
- `packages/docx-engine/src/story-find-replace.ts`, `index.ts` (S04, a Word lane file): upstream's new file and one export line; it decodes through our `decodeXmlText`.
- `packages/cli/src/mcp/tools.ts` (S04): only the find/replace line of `docs_apply` taken.
- `packages/cli/tests/docx.test.ts`: our table test kept beside upstream's two new ones.
- `apps/shell/build/installer.nsh` (S09, S22, S23): both merged. Upstream's staged update, its swap and repair, and the Default apps registration went into our script. Kept ours: UniWork's Open with registrations for TXT/JSON (now also listed under Default apps) and the template's stock check-app-running, which our `customCheckAppRunning` calls before it starts the staged update (upstream's in-process replacement is older than these snapshots and was never in this fork). Open-with-only is applied to .doc, .dot and .ppt; upstream's Visio and mind map lines are left out with the whiteboard.
- `apps/shell/tests/windows-open-with.test.ts` (ours): its macro lookup now ends the name at a word boundary, because upstream's `customUnInstallCheck` starts with `customUnInstall`.
- `apps/{docs,html,markdown,pdf,sheets,slides}/src/renderer/main.tsx`, `apps/shell/src/renderer/src/main.tsx` (S31): ours, plus the one `installDialogDrag()` call.
- `apps/slides/src/renderer/components/DrawTab.tsx`, `apps/docs/src/renderer/components/ribbon-tabs.tsx` (S34): ours. Our Draw tabs keep their groups, buttons and icons; only the pen slot (upstream's barrel), the pen's drop-down (`InkPenProperties`) and the Add menu's pen pictures are upstream's. Upstream's eraser kinds, lasso and new-ribbon glyphs are not part of this row.
- `apps/{docs,slides}/src/renderer/styles.css`, `main.tsx`, `ink-presets.ts`, `apps/docs/vitest.config.ts` (S34): ours; the old drop-down and pen-bar rules go, the slot becomes a tray the barrel hangs in.
- `packages/ui/src/tokens.css` (S34): `--toolbar-ink`, `--wd-ico-tan`, `--wd-ico-paper` added to all three blocks with upstream's values.

- `packages/electron-utils/src/atomic-write.ts`, `dialog-memory.ts`, `packages/cli/src/fs.ts`, `packages/ui/src/file-error.ts`, `index.ts` (S01, merged from PR 88): both merged, additions only. Our atomic and safe-save paths run first; the in-place write (`in-place-save.ts`, new) is used only where the folder refuses a new file. Tests of ours gained cases and imports, none changed or removed.
- `apps/docs/src/renderer/App.tsx`, `file-actions.ts` (S01, merged from PR 88): ours. A refused Save now says why and goes on to Save As; the rest of the save flow is unchanged.
- `packages/electron-utils/src/view-background.ts` (S20): a view without `setBackgroundColor` is left alone, so our tests' view doubles stay as they are.
- `apps/shell/src/renderer/src/TabBar.tsx` (S36): both merged. Upstream's width rules, tab list, hover card, press guard and accessible names went in. Kept ours: the UniWork chrome (status chip, discussion toggle, notice, source view chip and hint, remote bar, tab marker), the refusal to rename a UniWork working copy or a source view (checked again on upstream's second-press rename), and the compact form at a high interface scale, which now only draws Home as its icon. The voice tab button and the drop-on-a-Docs-tab mark are left out.
- `apps/shell/src/renderer/src/tabbar.css` (S36): ours. Our tab shape and colours stay (upstream's restyle is not taken); only the metrics the width rules count with, the icon-only form, the hidden-until-hover × of background tabs, the width easing and the list count were added. The sticky Home and the compact strip's CSS went: the strip never scrolls and the layout decides both.
- `apps/shell/src/renderer/src/uniwork-pill-fit.ts` (S36): ours. The tabs no longer have a CSS minimum to read, so the floor the pill keeps for them is stated here (104, and 80 for an inactive tab of the compact strip, as before).
- `apps/shell/src/main/index.ts`, `preload/index.ts`, `shared/tabs-api.ts`, `electron.vite.config.ts`, `renderer/src/strings.ts` (S36): ours, plus the hover card window, the grouped "all tabs" list and two strings. The tab keys stay our shortcut registry's; upstream's `tab-keys.ts` is not taken.
- `apps/{docs,html,markdown,pdf,sheets,slides}/src/main/*-main.ts` (S20): the helper is imported from `@genoffice/electron-utils/view-background`, so our tests that stand in for the package's index stay as they are.
- Tests of ours changed (S36): `tab-strip-compact-css.test.ts` removed (it pinned the compact strip's CSS and the tabs' CSS minimum, which the width rules replace); `tab-strip-compact.test.ts` lost its "active tab is scrolled into view" case (the strip no longer scrolls); `uniwork-save-pill-css.test.ts` now expects `.tab-strip` to clip, not scroll; `ipc-guard-coverage.test.ts` counts one more guarded tab channel (`tabs:hover-card`). `uniwork-source-view-tabbar.test.ts` renames with both presses of a double-click on the current tab (a background tab is switched to first, as upstream).
