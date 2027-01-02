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

## HTML: large sources (H05), keyboard and Find (H01, H04), dialog keys (F05)

- `apps/html/src/renderer/App.tsx` (window `keydown`, `gx:keyCommand`,
  export/print requests, `openFind`): **merged**. Our shortcut table
  (`htmlWindowCommand`) and preview key relay stay; with a dialog open only Save
  acts. Their redact-label, picture-size and Ask-popover draft lines are not in
  this commit (other rows).
- `apps/html/src/renderer/preview/inspector.js`, `inspector-protocol.ts`:
  **ours**. Our `gx:keyEvent` relay already brings ⌘F from the preview to the
  app, so their `gx:find` message and `inspector-find-key.test.ts` are not
  taken.
- `apps/html/tests/preview-find-key.test.ts`: theirs, changed to our relay (it
  counts `gx:keyEvent`; the two cases about a forged `gx:find` are dropped, our
  `preview-key-relay*.test.ts` cover forged messages).
- `apps/html/src/renderer/preview/PreviewFrame.tsx` (web frame, static and port
  modes): **ours**, plus their draft mirror's Find key.
- `apps/html/src/renderer/source/SourceEditor.tsx`: **merged**. Our read-only
  compartment and one-undo-step AI runs stay beside their `focusCaret` and
  large-document handling.
- `apps/html/src/renderer/ai/redact.ts`, `main/asset-lifecycle.ts`: **ours**
  (already fast; ours uses the shared owned-assets module).
- `StylePanel.tsx`, `BriefCard.tsx`, `ColorField.tsx`: **ours** for now; their
  changes are a restyle on shared controls that develop does not have yet.

## HTML: typing lost in an inline edit begun right after load (our own find)

- `apps/html/src/renderer/preview/inspector.js` (`gx:setMode`): the app answers
  `gx:ready` with the frame's mode, and the answer can arrive after the person
  has clicked a text and started typing. It ended the edit, so the rest of the
  typing was lost (`web/e2e/html-web.spec.ts` "Ctrl+P during an inline text edit"
  printed part of the typed text). A repeated mode now does nothing. Test:
  `apps/html/tests/inspector-edit-handshake.test.ts`.

## Markdown source wrap chosen before the saved value arrived (M07)

- `apps/markdown/src/renderer/App.tsx` (`sourceWrap`, our earlier port):
  **theirs**, a choice made first is no longer overwritten by the stored one.

## HTML print and export of a page declaring another charset (H02)

- `apps/html/src/main/html-main.ts` (`renderPrintPdf`, Word export): **merged**,
  their `utf8Page` wraps both writes; our export and print paths are otherwise
  unchanged. "Name with AI" from the same snapshot is not taken.

## Enter sends a typed clarify answer (H06)

- `packages/ui/src/ClarifyCard.tsx` (ours, shared by the editors): **merged**,
  their Enter handling added; our card already showed Next for a typed answer.

## User Markdown theme CSS cannot fetch anything (M03)

- `apps/markdown/src/renderer/user-theme-css.ts`, its test and
  `e2e/markdown-user-themes.spec.ts`: **theirs**, whole files (ours were still
  their previous version). `docs/markdown-user-themes.md`: by hunk.

## Word export from HTML: floats (H03) and the `inert` window (H07)

- `packages/html2docx/src/browser/core/paragraphs-document.js`: **theirs**, by
  hunk.
- `packages/html2docx/src/drivers/electron.ts`: **merged**, their `inert`
  option beside our `screen` use. Nothing here passes `inert` yet: its caller is
  the Word lane (`apps/docs/src/main/docs-main.ts`, the altChunk conversion,
  which still runs the page's scripts).

## Markdown to Word: equations and pictures (M06)

- `apps/markdown/src/main/markdown-main.ts` (`md-asset` protocol, `readImage`):
  **merged**. Canvas and export now share upstream's `resolveServedImagePath`,
  with our rule inside it: no vault-root pictures while a bound UniWork copy is
  open, and an export from a bound copy reads its own folder only.
- `apps/markdown/src/main/asset-lifecycle.ts` (ours uses the shared
  owned-assets): **merged**, their function added with our `decoded` read and a
  vault root that can be off.
- `apps/markdown/src/renderer/editor/localImage.ts`: **ours** (it already
  resolves the same way; their remote-picture address is not taken).
- `apps/markdown/src/renderer/export/docxExport.ts`: theirs, with our raw-HTML
  degrading kept before the walk. Picture links and the three cases that waited
  for the Word engine are in since `4ad0bfc6b` was merged.

## Answered clarify questions at 14px (Z03)

- `packages/ui/src/clarify-card-base.css` (ours, shared by every AI panel):
  **theirs** for the two font sizes.

## What running the tests changed (M04, M06, M08, M02)

- `apps/markdown/src/renderer/editor/linkFollow.ts`: raw HTML is kept as source
  text here (`rawHtml.ts`, ours), so upstream's anchor node never sees it. A
  `#fragment` now also finds an `id` / `<a name>` inside that kept source, and a
  raw HTML block is selected whole. Their cases that expect rendered raw HTML
  are rewritten or dropped in `link-follow.test.ts`.
- `apps/markdown/src/renderer/export/docxExport.ts`: pictures are collected
  after our raw HTML is degraded, so `<img width>` pictures are embedded.
- Tests changed to ours: `link-dialog.test.ts` (our ⌘K asks the ribbon),
  `image-host-scrub.test.ts` (our "Repository" wording),
  `image-host-wording.test.ts` (ours: a one-letter token was masked in every
  word, as the scrubber should; a token of real length now), the pt string
  `imageHostKeyUnreadable` (that test forbids "git", which "Digite" contains),
  `modal-open.test.ts` (our key handler's two gates).

## A refused Save goes on to Save As (F01 / S01 wiring)

- `apps/{markdown,html}/src/renderer/App.tsx` (`doSave`, and our
  `doSaveSource`): **merged**. Upstream's `saveByUser` and status text are added;
  our read-only and UniWork gates in `doSave` are unchanged. The ribbon Save,
  Ctrl/Cmd+S and the menu Save go through it; autosave, close, the AI panel's
  save offer and the disk-conflict bar stay on `doSave`, as upstream.
- `packages/electron-utils/src/text-save-requests.ts` (ours, no upstream
  twin): upstream tells the renderer a tool's save is unattended with a second
  IPC argument; ours carries request ids, so the flag is added to that request
  (`NativeSaveRequest.unattended`), set only for a save to a named file. The
  Save As after a refused write is sent without the id, which the refused write
  has used up.
- `apps/{markdown,html}/src/preload/index.ts` (`onSaveRequest`): **ours** with
  the flag passed on. Web frames need no change: a host save has no refused
  file code.

## Repository checks

- `tools/rebrand/brand-allowlist.json`: `shared/image-host-rules.ts` joins the
  existing entry for the image host's provider id `github`.

## "Ask AI" box at the selection (M09 on the shared box, S38)

Merged `feature/UNI-3066-snap-shell-port` at `e994d78c4` for `AiAskBox`.

- `apps/markdown/src/renderer/components/AiAskPopover.tsx` (ours, a wrapper of
  our `SelectionAskPopover`): **merged**. It now draws the button and holds the
  open state itself, as upstream's does, and the box is the shared `AiAskBox`.
  Ours kept: Mind's mark on the button, our chips (`chipKeysFor`, the image chip
  only while generation is offered), the excerpt and close button, the highlight
  released on close and unmount, switching the chip off queues what was typed.
  New from upstream: the menu with icons and short names, the unsent note kept
  as a draft, right-to-left placement.
- `apps/html/src/renderer/components/AiAskPopover.tsx` (ours): **merged** onto
  `AiAskBox`. Ours kept: quick actions fill the field, Enter queues and sends
  when the queue is full, a press outside or in the preview queues what was
  typed, our delete label. New: the draft, menu icons, start-edge placement.
- `apps/html/src/renderer/App.tsx`: the draft is held here and dropped on an
  account cut (ours).
- `packages/ui/src/AiAskBox.tsx`: **ours** gains `queue.enterSendsWhenFull`.
- `SelectionAskPopover.tsx` stays: Docs still draws it.
- Tests of ours changed: `mind-box.test.tsx` (the HTML popover no longer draws
  the frame itself), `mind-mark-places.test.ts` (the Markdown wrapper draws the
  mark). Upstream's `ai-ask-popover.test.ts` and `ai-ask-trigger-toggle.test.ts`
  are rewritten where our behaviour differs (fill, Enter queues, outside press).

## Added from git (2027-01-02): files of ours not named above

Derived from my own commits against `origin/develop`; for each, what was kept.

- `apps/html/src/renderer/i18n/ai/{ar,cs,de,en,fr,he,hi,hu,id,it,ja,ko,ms,nl,pl,pt,ru,th,vi,zh-TW,zh}.ts`: both merged. Only the Ask box quick-action labels were added; no string of ours changed.
- `apps/html/src/renderer/preview/DraftPreview.tsx`: both merged. The draft mirror gains the Find key; its reload-avoiding write path is ours, unchanged.
- `apps/html/src/renderer/source/cm-setup.ts`: both merged. `codeFolding()` added so folds outlive the gutter; our keymaps and theme kept.
- `apps/markdown/src/renderer/main.tsx`: both merged. One stylesheet import (`dialogs.css`) added.
- `apps/docs/src/renderer/editor/convert.ts`, `apps/docs/src/renderer/editor/redaction.ts`, `apps/docs/vitest.config.ts` (Word's files): only the blocks two merges had declared twice were removed; Word's later commits carry the same removal, and the files now come from Word's branch.
- Tests of ours, all kept, cases added only: `apps/html/tests/disk-changes-app.test.ts` and `apps/markdown/tests/uniwork-view-only-app.test.ts` (refused Save), `apps/html/tests/redact.test.ts` (marks on a long page), `apps/markdown/tests/graph-view.test.ts` (focus in the dialog), `apps/markdown/tests/wiki-heads.test.ts` (anchor on a heading), `apps/markdown/tests/docx-export.test.ts` (the three skipped cases now run), `packages/electron-utils/tests/text-save-requests.test.ts` (unattended save), `packages/html2docx/tests/features.test.ts` (floats), `packages/ui/tests/clarify-card.test.ts` (Enter).
- `apps/markdown/tests/close-asset-cleanup.test.ts`: test of ours changed in one line, the electron-utils stand-in gains `paintThemeSurfaceWhileLoading`, which the window now calls.
- `apps/markdown/tests/browser/link-navigation.spec.ts`: test of ours changed. The port follows a link from the mouse press (ProseMirror `handleClick`), not from a synthetic `click` event, so the spec presses the platform's key (`ControlOrMeta`) once in place of the two dispatched cases, and now also checks that the opened page has no `window.opener`.

## After the try (2027-01-02)

- `apps/markdown/src/renderer/App.tsx`: ours kept. A followed web link is checked by `safeExternalUrl` and opened with `noopener`, as develop's `followEditorLink` did; the ported plugin had opened it bare.
- `apps/html/src/renderer/App.tsx`, `apps/html/src/renderer/styles.css`: both merged. `saveByUser` clears the refused-write notice once Save As wrote the file; a long status notice wraps and no longer widens the window.
- `apps/markdown/src/renderer/editor/localImage.ts` (`ImageAwareLink`, `LocalImage`): ours differs from GenOffice. A link address with a space (`bao cao.md`) is written as `<bao cao.md>`, for text links and linked pictures; written bare it reopened as plain text. Test: `apps/markdown/tests/link-space.test.ts`.

## Joint review repairs (2027-01-02)

- `apps/html/src/renderer/App.tsx` (`askSendNow`): ours on "Hide from AI". Send now sends the projected excerpt (`excerptOf(buildProjection(…))`), as the edit queue does, in the instruction and in the kept quote; it had sent the raw source text. Test: `apps/html/tests/ask-mind-hidden-app.test.ts`.
- `apps/{markdown,html}/src/renderer/App.tsx` (`saveByUser`): ours differs from GenOffice. A refused Save of a UniWork copy reports and stops; it does not go on to a local Save As, which would not reach UniWork. Test: the refused-Save cases of `uniwork-view-only-app.test.ts` (Markdown) and `disk-changes-app.test.ts` (HTML).
- `apps/markdown/src/main/markdown-main.ts` (`servedImagePath`, `readImage`): ours on sharing and rights. A Word export reads no picture out of another document's UniWork working copy. Test: `apps/markdown/tests/uniwork-save.test.ts`.
- `apps/html/src/renderer/App.tsx` (`canAskAi`): ours on the web frame. With AI off the element toolbar offers no Ask Mind. Test: `apps/html/tests/ask-mind-ai-off-app.test.ts`.
- `apps/{markdown,html}/src/renderer/App.tsx` (`saveByUser`): after a Save As that was cancelled or failed, the status bar keeps the refused-write reason. Our two tests of that now answer a cancel as main does (`{ ok: true, canceled: true }`).
- `apps/markdown/src/renderer/App.tsx` (`jumpToWikiFragment`): a followed link to a heading the opened file does not have says `linkFragmentMissing`. Test: `uniwork-view-only-app.test.ts`.
