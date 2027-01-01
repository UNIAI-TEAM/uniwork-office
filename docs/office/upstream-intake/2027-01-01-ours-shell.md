# Where the shell and shared port touches our own code (UNI-3066)

One line per file: what the port does to it, and what was kept (ours, theirs, or both merged).

## Fixes of our own made on the way (not from GenOffice)

- `apps/sheets/src/main/sheets-main.ts` (`writeNewWorkbookRecovery`, new; used by the recovery IPC and `copyToNewWorkbookRecovery`): a never-saved workbook is listed in `unsaved-new.json` before its recovery copy is written, so a crash between the two cannot orphan the copy. Both merged; the clear-epoch rules of `writeRecoveryFile` are unchanged.
- `apps/slides/src/main/video-export.ts` (`cancel`): ours. The encoder is killed with SIGKILL, because FFmpeg sits on a SIGTERM while it waits for a frame.
