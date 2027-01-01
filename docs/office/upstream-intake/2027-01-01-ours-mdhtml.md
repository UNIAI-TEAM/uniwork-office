# Where the Markdown and HTML port touches our own code

For the final review of the GenOffice snapshot port (UNI-3066). One entry per
place: the file, which of our functions the port edits, calls or replaces, and
what was kept (ours, theirs, or both merged).

## Markdown links (M04), PDF sheet check (M07)

- `apps/shell/src/main/index.ts` (`HOME_CHANNELS.openPath`): the handler now
  answers `'refused'` or `'missing'` where it answered nothing. **Merged**: our
  checks (absolute path, UniWork-bound path, editor may open notes only,
  visible file or attachment) are unchanged and come first; `'missing'` is told
  only for a path that passed them.
- `apps/markdown/src/renderer/App.tsx` (`followEditorLink`, `wikiLink.onOpen`,
  `jumpToWikiFragment`): **theirs** replaces our `followEditorLink` with the
  `LinkFollow` extension (same modifier click, same http/https/mailto limit).
  `jumpToWikiFragment` keeps our `revealWikiFragment` and `wikiTarget` and finds
  the position with `linkFragmentPosition`. Added by us: in the web frame
  (`wikiVault` off) a link to another file answers "cannot be opened" instead of
  doing nothing. The web bridge has no `openSourcePath`.
- `apps/markdown/src/renderer/App.tsx` (frontmatter panel): **ours** kept
  (`readOnly` for view-only and UniWork read-only).
- `apps/markdown/src/renderer/editor/extensions.ts`,
  `markdownStyleRenderers.ts`, `main/wiki-heads.ts`: **theirs** added beside our
  changes (raw HTML, wikilinks), no function of ours edited.
- `apps/markdown/src/main/markdown-main.ts` (`exportPdf` handler): **merged**,
  the sheet from the renderer is checked; our hidden-export guard stays.
- `apps/markdown/src/shared/ipc.ts` (`openSourcePath`): **merged**, our
  `noteDocumentMounted` stays; the return type is theirs.
- `apps/markdown/src/renderer/components/Ribbon.tsx` (page size picker): the
  "auto" item reads `mdPageSizeAuto`.
- `apps/markdown/src/renderer/i18n/strings.ts`: four keys added in every
  language, upstream text.
