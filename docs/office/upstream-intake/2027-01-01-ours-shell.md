# Where the shell and shared port touches our own code (UNI-3066)

One line per file: what the port does to it, and what was kept (ours, theirs, or both merged).

## Fixes of our own made on the way (not from GenOffice)

- `apps/sheets/src/main/sheets-main.ts` (`writeNewWorkbookRecovery`, new; used by the recovery IPC and `copyToNewWorkbookRecovery`): a never-saved workbook is listed in `unsaved-new.json` before its recovery copy is written, so a crash between the two cannot orphan the copy. Both merged; the clear-epoch rules of `writeRecoveryFile` are unchanged.
- `apps/slides/src/main/video-export.ts` (`cancel`): ours. The encoder is killed with SIGKILL, because FFmpeg sits on a SIGTERM while it waits for a frame.

## Port rows

- `packages/project-store/src/store.ts` (S03): both merged. Upstream's casing-blind identity for share paths went into our store; `deleteProject` keeps our "first displayed spelling" dedup and `forgetFiles` (ours) compares by the same identity. The long-path UNC test now expects the short share spelling, as upstream's does.
- `apps/shell/src/main/index.ts` (S11): the forced `setAccessibilitySupportEnabled(true)` is gone, as upstream. (S19): dev and test runs on macOS use the mock keychain; our userData choice below it is unchanged.
- `apps/sheets/src/main/sheets-main.ts` (S11): the same forced call removed from the standalone start.
