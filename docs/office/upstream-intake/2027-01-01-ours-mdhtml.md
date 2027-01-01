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

## Image host keys (M02)

- `apps/markdown/src/main/image-host.ts`: **merged**. Theirs (incomplete vs
  unreadable configuration, every upload error scrubbed of the key); our
  "Repository" wording in the upload errors stays.
- `apps/markdown/src/main/markdown-main.ts` (`getImageHost`, `setImageHost`,
  `uploadImage`, theme, page size and source wrap handlers): **theirs** for the
  store and the queued settings writer; `getSourceWrap`/`setSourceWrap` (ours
  from an earlier port) go through the same writer so no write can drop the
  encrypted key. Our handlers around them are untouched.
- `apps/markdown/src/renderer/components/ImageHostDialog.tsx`: **theirs**, with
  our service label `imageHostKindRepo` instead of "GitHub".
- `apps/markdown/src/renderer/dialogs.css` (new), `styles.css`: our dialog look
  for their markup; the old `.image-host-*` rules are gone.
- `apps/markdown/src/shared/ipc.ts`: **theirs** for the image host types, our
  `getSourceWrap`/`setSourceWrap` stay.
- `web/modules/markdown/webapi.ts` (`getImageHost`, `setImageHost` stubs): the
  new shapes; the feature stays hidden in the web frame (`imageHost` off).
- `packages/ui/src/index.ts`, `dialog-labels.ts`: upstream's file added for
  `fieldLabel`.

## Dialog keys (F05) and links (M08), Markdown

- `apps/markdown/src/renderer/App.tsx` (window `keydown` handler): **merged**.
  Our shortcut table (`markdownWindowCommand`) stays; their `modalHoldsShortcut`
  runs first and, with a dialog open, only Save goes through. `beforeinput`,
  export and print requests and `openFind` are gated the same way.
- `apps/markdown/src/renderer/components/Ribbon.tsx` (`OPEN_LINK_EVENT`):
  **ours** kept (⌘K opens the link field of the ribbon). While the ribbon is
  folded that field cannot be seen, so there ⌘K removes a link or opens their
  `LinkDialog`.
- `apps/markdown/src/renderer/editor/blockKeymap.ts`, `extensions.ts`: **ours**;
  their `Mod-k` binding is not taken, ours already has it in `TableKeymap`.
- `apps/markdown/src/renderer/components/GraphView.tsx`: **merged**, their
  `useModalKeys` replaces our own Escape listener; our focus effect stays.
