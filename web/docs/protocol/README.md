# Docs frame protocol (UNI-1013)

The postMessage contract between the UniWork page (**host**) and the genoffice Docs editor running in a
same-origin `<iframe>` (**frame**).

| File          | Side                                                                 | Vendored by the host?                 |
| ------------- | -------------------------------------------------------------------- | ------------------------------------- |
| `types.ts`    | both: envelope, message maps, `DocsProtocolError`, runtime validator | yes (no imports)                      |
| `endpoint.ts` | both: origin/source checks, correlation, timeouts, cancellation      | yes (imports `./types`)               |
| `host.ts`     | UniWork page: `createDocsFrameHost()`                                | yes (imports `./types`, `./endpoint`) |
| `client.ts`   | iframe: `createDocsFrameClient()`                                    | no                                    |

dev-uniwork vendors `types.ts` + `endpoint.ts` + `host.ts` into `packages/core/office/` with the fork SHA in a
header comment. None of them import anything outside this directory.

## Wire format

Every message is one envelope:

```ts
{ ns: 'uniwork.office.docs', v: PROTOCOL_VERSION, id, kind: 'request' | 'response' | 'event', type, payload?, error? }
```

- `ns` tags our traffic; anything else on `message` is ignored silently.
- `v` is on **every** message. Peers must match exactly (`PROTOCOL_VERSION = 1`).
- A `response` echoes the request's `id` + `type` and carries `payload` (success) or `error` (`ProtocolErrorShape`).
- `parseEnvelope()` validates the envelope and, for every known `kind:type`, the payload shape (hand-written, no
  deps). Unknown types pass validation so the receiver can answer `unknown_type`.

## Messages

Handshake: frame boots → emits `ready` (re-sent every 500 ms until answered) → host checks the version, calls
`getInit()` (mints a token) → sends `init` → frame answers with `InitAck`. A later `ready` (frame reload) runs the
handshake again. `ready.instanceId` (random per page load) lets the host tell a retry from a reload: while a
handshake is in flight, `ready` with the same id is ignored and a new id aborts the pending `init` and restarts
(frames that send no `instanceId` keep the old behaviour: retries during a handshake are ignored). When the frame
gets no `init` within its retry budget (40 × 500 ms), or is opened top-level (`window.parent === window`),
`whenInitialized()` rejects (`timeout` / `not_ready`) and the editor shows an error instead of "Opening…".

### Host → frame

| type                | kind    | payload → result                                                                                                                                                                                                                                                                                       |
| ------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `init`              | request | `InitPayload` {protocolVersion, token, tokenExpiresAt, documentId, workspaceId, apiBase, apiMode, locale, theme, capabilities, open?, module?, user?, recovery?, downloadMaxBytes?, commentsLevel?, limits?, profile?, chrome?} → `InitAck` {protocolVersion, frameVersion?, capabilities (effective)} |
| `open`              | request | `OpenPayload` {file: FileMeta, source: {kind:'url', url} \| {kind:'bytes', data}, assets?} → {opened, title?}                                                                                                                                                                                          |
| `save`              | request | {reason: 'user' \| 'navigate' \| 'autosave'} → `SaveResult`                                                                                                                                                                                                                                            |
| `saveAs`            | request | {name?} → `SaveResult`                                                                                                                                                                                                                                                                                 |
| `print`             | request | {mode?: 'dialog' \| 'pdf'} → {printed}                                                                                                                                                                                                                                                                 |
| `doc.closeCheck`    | request | {} → {dirty, autoSave}                                                                                                                                                                                                                                                                                 |
| `token.update`      | event   | {token, tokenExpiresAt} — proactive rotation                                                                                                                                                                                                                                                           |
| `theme`             | event   | {theme: 'light' \| 'dark'} (host resolves "system")                                                                                                                                                                                                                                                    |
| `mind.place`        | event   | {conversationId, queued} (additive, UNI-3062, capability `mindDocument`)                                                                                                                                                                                                                               |
| `language`          | event   | {locale}                                                                                                                                                                                                                                                                                               |
| `file.renamed`      | event   | {file: FileMeta}                                                                                                                                                                                                                                                                                       |
| `doc.remoteVersion` | event   | {document_id, revision (decimal), version_id, saved_at, author_name?} (additive, X-02)                                                                                                                                                                                                                 |
| `doc.blocked`       | event   | {document_id, reason} (additive, G5-03w)                                                                                                                                                                                                                                                               |
| `cancel`            | event   | {id} — abort a host→frame request                                                                                                                                                                                                                                                                      |
| `comments.changed`  | event   | {document_id} — reload the comment list (additive, G8-08; see "Server comments")                                                                                                                                                                                                                       |
| `comments.reveal`   | request | {comment_id} → {revealed} (additive, G8-08; only after an InitAck with `comments`)                                                                                                                                                                                                                     |
| `ai.start`          | request | {handoffId, text, displayText?} → {queued: true} (additive, UNI-2264; only after an InitAck with `aiStart`; `handoffId` `[A-Za-z0-9]{1,64}`, `text` 1..8000 chars)                                                                                                                                     |
| `doc.download`      | request | {} → {delivered: true} (additive, SIZE-F1; asks the frame to send `api.download` with its last-blocked or live serialized bytes)                                                                                                                                                                       |
| `discussion.set`    | request | {open} → {open} (additive, UNI-2918; only to a frame whose `ready.hostChrome` has `discussion`; `unsupported` when it shows no Discussion; see "Host chrome")                                                                                                                                          |

### Frame → host

| type                            | kind    | payload → result                                                                                                                                                                                                      |
| ------------------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ready`                         | event   | {protocolVersion, frameVersion?, capabilities, instanceId?, module?, hostChrome?}                                                                                                                                     |
| `token.refresh`                 | request | {reason: 'expiring' \| 'unauthorized'} → {token, tokenExpiresAt}                                                                                                                                                      |
| `api.open`                      | request | {fileId, versionId?} → `OpenPayload` + {versionChanged?} (head only; see below)                                                                                                                                       |
| `api.save`                      | request | {fileId, data, etag?, auto?} → `SaveResult` (etag mismatch → `conflict`)                                                                                                                                              |
| `api.saveAs`                    | request | {name, data, sourceFileId?, folderId?, silent?} → `SaveResult`                                                                                                                                                        |
| `api.saveCopy`                  | request | {data, name} → `SaveCopyResult` ({documentId, title}, cap `saveCopy`, additive, UNI-1872; see below)                                                                                                                  |
| `api.recents`                   | request | {limit?} → {files: FileMeta[]}                                                                                                                                                                                        |
| `api.export`                    | request | {format: 'pdf' \| 'html', fileId?, data?, html?, geometry?} → {data, mimeType, name?}                                                                                                                                 |
| `api.attachments.add`           | request | {files: UploadItem[]} → {accepted, rejected}                                                                                                                                                                          |
| `api.images.upload`             | request | UploadItem + {fileId?} → {imageId, url}                                                                                                                                                                               |
| `file.pick`                     | request | {purpose: 'open' \| 'insert', accept?} → {file: OpenPayload \| null}                                                                                                                                                  |
| `image.fetch`                   | request | {url (http/s)} → {image: {base64, mime} \| null}                                                                                                                                                                      |
| `convert.altChunkHtml`          | request | {html} → {data: ArrayBuffer \| null}                                                                                                                                                                                  |
| `app.open`                      | request | {feature?} → {outcome: 'launched' \| 'installer' \| 'unavailable'} (cap `desktopOpen`)                                                                                                                                |
| `api.assets.resolve`            | request | {fileId?, paths: string[] (1..50)} → {assets: Record<path, url>} (Markdown/HTML frames)                                                                                                                               |
| `api.download`                  | request | {data} → {delivered: true} (cap `download`, additive, X-02; see below)                                                                                                                                                |
| `dirty`                         | event   | {dirty} (client de-duplicates)                                                                                                                                                                                        |
| `title`                         | event   | {title}                                                                                                                                                                                                               |
| `modal`                         | event   | {open} — a frame dialog is open; the host may dim its own chrome (advisory, additive)                                                                                                                                 |
| `resize`                        | event   | {height} (CSS px, content height)                                                                                                                                                                                     |
| `saved`                         | event   | {file, versionId?, initiatedByFrame}                                                                                                                                                                                  |
| `error`                         | event   | {error: ProtocolErrorShape, fatal}                                                                                                                                                                                    |
| `cancel`                        | event   | {id} — abort a frame→host request                                                                                                                                                                                     |
| `mind.opened`                   | event   | {conversationId, queued} (additive, UNI-3062, capability `mindDocument`)                                                                                                                                              |
| `mind.busy`                     | event   | {busy} (additive, UNI-3062)                                                                                                                                                                                           |
| `mind.moved`                    | event   | {conversationId} (additive, UNI-3062)                                                                                                                                                                                 |
| `aiRun`                         | event   | {state: 'running' \| 'idle', run_id?} — an AI turn started / ended (additive, X-02)                                                                                                                                   |
| `open_refused`                  | event   | {reason, bytes?, measure?} — the frame cannot show the document (additive, SIZE-F1)                                                                                                                                   |
| `comments.*`, `mentions.search` | request | server comments (additive, G8-08, cap `comments`); see "Server comments" below                                                                                                                                        |
| `comments.viewVersion`          | request | {comment_id, version_no} → {opened} (additive, UNI-2033, cap `commentsViewVersion`)                                                                                                                                   |
| `size_warning`                  | event   | {bytes, max_bytes, warn_ratio} — serialized save size reached warn threshold (SIZE-F1)                                                                                                                                |
| `save_blocked`                  | event   | {bytes, max_bytes} — save blocked because serialized bytes exceeded max_bytes (SIZE-F1)                                                                                                                               |
| `close_requested`               | event   | {reason: 'escape'} — Esc pressed in the frame and no frame-local UI consumed it (additive, UNI-1876)                                                                                                                  |
| `discussion.state`              | event   | {open, count, returnFocus?} — the Discussion panel opened / closed or its post count changed; `count` -1 = not known; `returnFocus` on the panel's own close (additive, UNI-2918; only with `init.chrome.discussion`) |

`api.*`, `file.pick`, `image.fetch` and `convert.altChunkHtml` are proxied by the host's `api` handlers; a type
without a handler answers `unsupported` (e.g. AI-adjacent calls stay unavailable on the web).

Capabilities: `save`, `saveAs`, `saveCopy` (additive, UNI-1872), `recents`, `filePick`, `print`, `exportPdf`, `exportHtml`, `attachments`, `images`,
and (additive, CONTRACT C16) `webSearch`, `imageSearch`, `imageGeneration`, and (additive, X-02) `download`, `uniworkAi`, and (additive, G8-08) `comments`, and (additive, G8-18) `commentsShareView`, and (additive, UNI-2033) `commentsViewVersion`, and (additive, SIZE-F1) `sizeUi`, and (additive, UNI-2264) `aiStart`, and (additive, UNI-3062) `mindDocument`. The effective set is the frame's ∩
the host's grant; a key outside this list (the old `ai` grant included, UNI-2289) is ignored. `desktopOpen` (additive, default false) is the "Open in desktop app" grant, see "Open in desktop app (`app.open`)" below. The three cloud-tool keys only count together with `uniworkAi`; see "AI (web)" below. The frame hides File > Open / Ctrl+O unless `filePick`
is granted (grant it only with an `api` handler for `file.pick`) and stops asking for recents without `recents`.
`InitPayload.limits?: DocumentSizeLimits` and `OpenPayload.limits?: DocumentSizeLimits` (`{ max_bytes, warn_ratio }`,
defaults `200 * 1024 * 1024` and `0.9`, resolved leniently field-by-field via `resolveDocumentSizeLimits` with
precedence `open.limits ?? init.limits ?? DEFAULT_DOCUMENT_LIMITS`; `session.downloadMaxBytes` defaults to
`limits.max_bytes` when `init.downloadMaxBytes` is omitted and `limits` is present) configure the frame's save-size
gate. When `capabilities.sizeUi !== true`, the frame renders its own fallback warning chip and save-blocked dialog.

`FileSource {kind:'url'}` (in `init.open`, `open`, `api.open`, `file.pick`) must be **same-origin** with the frame,
or the host must send `{kind:'bytes'}`: the frame bundle's CSP is `connect-src 'self'` (baked in at build time,
`web/docs/build/csp.ts`), so a presigned URL on another origin (S3/MinIO) is blocked. A host that needs a foreign
URL must widen `connect-src` in the CSP it serves (`csp.json`) for that origin.

### New versions, reloads and downloads (X-02, additive)

- `doc.remoteVersion` (host → frame): a newer version was saved elsewhere. The frame ignores it for another
  `document_id` (`client.onRemoteVersion` filters); a non-decimal `revision` is malformed. A frame before X-02 has no
  listener: the event is dropped silently, nothing is answered.
- `doc.blocked` (host → frame, additive G5-03w): the open document can no longer be saved by this viewer. `reason`
  is `permission_revoked`, `document_deleted`, `organization_suspended`, `member_deactivated` or `document_archived`
  (validated as a non-empty string; a frame reads a value it does not know as `permission_revoked`). The frame ignores
  it for another `document_id` (`client.onBlocked` filters); for its own it shows the reason's error bar, keeps the
  content (dirty edits included) read-only and refuses Save / Save As. The host refuses `api.save` / `api.saveAs`
  itself either way, so a frame without a listener (before G5-03w) drops the event and only learns at the next save.
- `api.open {fileId, versionId?}` (OQ-P3, dev-uniwork `docs/office/g5g6g7/contract-p0.md` §7.3): the host always
  answers the **head**, its bytes and `file.revision` from one read, never an older version's bytes with the head
  revision. A `versionId` that is no longer the head → the head plus `versionChanged: true` (only together with
  `file.revision`); a `versionId` the document does not have (purged, another document's) → `not_found`, the frame
  opens nothing. The frame shows and saves on `openReplyRevision(reply)` only; `null` (a host before X-02 ignores
  `versionId` and sends no `revision`) means the bar without a number, never the number it asked for.
- `FileMeta.revision?`: decimal string, compared as BigInt.
- `api.saveCopy {data, name}` (cap `saveCopy`, additive, UNI-1872): conflict-dialog "Save as a copy" and —
  since UNI-1920 — the Docs File menu's "Save as a copy…" on a locked-out tab. The host
  advertises `saveCopy` in `init.capabilities` only when it handles `api.saveCopy`; the Docs frame claims `saveCopy` in
  `ready` and offers the entry when the effective capability `saveCopy` is true and the profile is not `readOnly`
  — in the conflict dialog only while the document is editable, in the File menu only when `save` is withheld too.
  `data` is the `ArrayBuffer` of
  the open document (the 409'd save's bytes from the dialog, the live bytes from the menu); `name` is the localized copy title formatted by the frame's i18n
  (e.g. `"<name> (copy)"` / `"<tên> (bản sao)"`), which the host passes to the server as the new document's title.
  Success returns `SaveCopyResult = { documentId: string; title: string }` without re-pointing or reloading the open
  document. Failures reuse existing `ProtocolErrorCode` values (`conflict`, `forbidden`, `too_large` with
  `details.max_bytes`, `network`, `internal`, `unsupported`); a host refusal keeps its server code in
  `details.apiCode` (e.g. `owner_requires_copy`, `copy_consent_required`, `document_locked`).
- `api.download {data}`: bytes only; the host names, types, size-checks, checks the permission and downloads from its
  own origin (the frame has no `allow-downloads`). Refusals use existing codes (`malformed`, `too_large`,
  `forbidden`). The host advertises `download` only once it handles `api.download`; every frame declares it, so the
  effective key is the host's grant. A host before X-02 answers `unknown_type`.
- `init.downloadMaxBytes?` (additive, X-02 r2b): the largest file, in bytes, the host's `api.download` accepts for this
  document (a positive safe integer; the host sends it only together with the `download` capability). When the
  save-conflict dialog opens and the frame's version (the bytes of the Save that got the 409) is larger, the "download
  my version, then reload" choice is disabled up front with the too-large reason; a version of exactly the cap is
  allowed. Absent, or no `download` capability = the choice is disabled only after a `too_large` answer. A present
  value that is not a positive safe integer makes the whole `init` malformed, like a bad `user` or `recovery`.
  `PROTOCOL_VERSION` is not bumped.
- `aiRun {state, run_id?}` (frame → host): `running` when an AI turn starts, exactly one `idle` on every end path
  (rules: UX spine EXPERIENCE.md › Foundation). A host treats the turn as idle when the frame unloads. A host before
  X-02 drops it silently.
- `open_refused {reason, bytes?, measure?}` (frame → host, additive SIZE-F1): the module cannot show the document.
  `reason` is `engine_out_of_memory` | `too_large_to_open` | `too_complex`; `bytes` is the stored size when known;
  `measure` (`worksheet_xml_bytes` | `paragraphs` | `characters` | `zip_parts` | `cells`, `value`, optional `limit`)
  names what tripped. At most once per documentId; Docs Read Mode is not a refusal. The frame then keeps a read-only
  refused state for that document (never a blank editable one) and sends no `api.save` / `api.saveAs`; a host `open`
  of another document resets it. A sheets out-of-memory also sends a fatal `error` (`too_large`), as the XML guard
  does. A host before SIZE-F1 drops the event.
- `uniworkAi`: UniWork AI in the AI panel. The frame claims it (`AI_FRAME_CAPABILITIES`) once the adapter exists
  (G6-05); until then it is `false` whatever the host grants.
- `mindDocument` (UNI-3062): the server runs the document Mind for this document. The frame talks to
  `/office-frame/documents/{id}/mind` on its frame token and shows its own Mind panel; without the grant (an
  older host) or the claim (an older frame) the earlier AI panel stays. The two panels share one conversation:
  `mind.opened {conversationId, queued}` (frame → host) when the frame's is up, turns to another chat or its
  waiting words change (the host hands each of its own over once), so
  the host hides its own; `mind.place {conversationId, queued}` (host → frame) hands over the words waiting
  in the host's; `mind.busy {busy}` while Mind changes the file (ask before closing); `mind.moved
{conversationId}` when the chat went elsewhere. `conversationId` is null for a chat nothing was asked in;
  `queued` is at most 20 messages and arrives held; a receiver ignores a conversation it does not know.
  Where `mindDocument` is effective `aiStart` is not: the server runs the file's waiting job itself.
- `aiStart`: the host can hand an approved job to the AI panel with `ai.start`. The frame claims it once its AI
  panel runs UniWork AI; effective = host grant AND frame claim. `host.startAi(payload)` rejects `unsupported`
  without sending when the InitAck has no `aiStart`; a frame without a handler answers `unknown_type`. While
  one job still waits to run, another `ai.start` is answered `busy`.
- `save` answers keep the existing codes and `SaveResult`; `PROTOCOL_VERSION` stays 1.

### Server comments (`comments`, additive, G8-08)

Source of truth: dev-uniwork `docs/office/g5g6g7/contract-collab.md` §2 (routes), §3 (body), §6 (`list_token`), §9
(error table), §10 (this protocol), OQ-C12. `PROTOCOL_VERSION` stays 1; everything is optional.

- Capability `comments`: the host grants it only for a document bound to UniWork whose user has at least `view`. The
  frame sends `comments.*` / `mentions.search` only with the effective key; `client.request` refuses them locally with
  `unsupported` (nothing is posted) when it is missing, so a new frame on an old host just hides server mode.
- `init.user.id?`: recognises "my comments" (`author_id`) only, never an authorisation input.
  `init.commentsLevel?: 'view' | 'edit' | 'manage'` (the server's `my_level`): a host granting `comments` must send it
  (`checkInitComments(init)` returns the `malformed` host error, `details.code = 'comments_level_missing'` or
  `'comments_level_invalid'`). The frame never rejects an init over the hint fields: a missing, unknown (future level) or
  null `commentsLevel` and an empty / non-string `user.id` are treated as missing (fallback rules below). `commentsAccess(session, {forbidden?})` + `canActOnComment(access, comment, action)`
  hold the panel rules: `view` writes nothing; `edit` = composer, edit/delete own, resolve/reopen; `manage` = also
  edit/delete of others; missing level = composer and actions on own comments only, never on others; a 403 from the
  server (`forbidden: true`) turns the panel read-only; a tombstone takes no action.
- Frame → host requests (field names are the server's, bodies forwarded unchanged so a body with mention tokens and
  Markdown round-trips byte for byte):

  | type                 | payload                                                                    | result                                      |
  | -------------------- | -------------------------------------------------------------------------- | ------------------------------------------- |
  | `comments.list`      | {kind?, since_token?}                                                      | {comments, mentions, list_token, unchanged} |
  | `comments.create`    | {kind, parent_id?, body, anchor?, base_version_id?} (OQ-C2 rules below)    | {comment}                                   |
  | `comments.update`    | {comment_id, body}                                                         | {comment}                                   |
  | `comments.delete`    | {comment_id}                                                               | {outcome: 'tombstoned' \| 'removed'}        |
  | `comments.resolve`   | {comment_id}                                                               | {comment}                                   |
  | `comments.reopen`    | {comment_id}                                                               | {comment}                                   |
  | `comments.revisions` | {comment_id}                                                               | {revisions}                                 |
  | `comments.anchors`   | {version_id, anchors: [{comment_id, anchor, state: exact\|lost}]} (1..500) | {updated, skipped, list_token}              |
  | `mentions.search`    | {q, limit?}                                                                | {candidates}                                |

  OQ-C2 on `comments.create`: a root `kind=comment` requires `anchor` + `base_version_id`; a reply (`parent_id` set) carries
  neither; `anchor` is forbidden on `discussion`; `anchor` without `base_version_id` is always invalid (a malformed create
  is refused before it is sent). `unchanged: true` (since_token = current token) means keep the held comments and
  mentions, otherwise replace the whole list. Never use the `comments.anchors` `list_token` as a `since_token`.

- Errors: every host maps the UniWork API answer with `commentsErrorFromHttp(status, body)` (status 0 = no response):
  409 `comment_deleted` → `conflict` + `details.code`, not retryable; 409 `idempotency_*` → `conflict` + `details.code`;
  400 (`anchor_version_invalid`, `invalid_request`) → `malformed` + `details.code`; 413 → `too_large` + `details.code` (`payload_too_large` even when the limiter sent no code; a 400/409 without a code gets none);
  401/403/404 → `unauthorized`/`forbidden`/`not_found`; 429 → `rate_limited` (retryable); 5xx → `internal`
  (retryable); no response → `network` (retryable). A frame reads `details.code` before `code`: `comment_deleted`
  never takes the document reload/retry path, keeps the composer draft and reloads the comment list only.
- `comments.changed {document_id}` (host → frame, ids only): `host.notifyCommentsChanged(id)` sends it only to a frame
  whose InitAck has `comments`; `client.onCommentsChanged` drops other documents.
- `comments.reveal {comment_id}` → `{revealed}`: `host.revealComment(id)` rejects `unsupported` without sending when
  the InitAck lacks `comments` (the web falls back to its own panel). The frame (`client.handleCommentsReveal`) holds a
  reveal that arrives before the first successful `comments.list` and answers right after it; a failing list, or no
  list within `COMMENTS_REVEAL_WAIT_MS` (10 s), answers `not_ready` (retryable). The host's reveal timeout is never
  below 15 s, and it retries once on `not_ready` / `timeout`, after 2 s or on the next `notifyCommentsChanged`; a
  second failure rejects and the caller shows nothing. `revealed: false` = the list is loaded and has no such comment
  (the frame shows that state itself).
- `comments.viewVersion {comment_id, version_no}` → `{opened}` (frame → host, additive, UNI-2033; capability
  `commentsViewVersion`): a comment whose anchor was lost carries `anchor_version_no` (`number | null`, integer >= 1, next
  to `anchor_version_id`), and the frame asks the host to open that version read-only with the comment revealed.
  `client.viewCommentVersion(payload)` rejects `unsupported` without sending when the effective capabilities lack
  `commentsViewVersion` (or `comments`). `{opened: false}` = the host could not open it (the frame says so itself). The
  host must not grant `commentsViewVersion` inside a version view (the open document is already a past version), so the
  frame never offers the action there. `PROTOCOL_VERSION` stays 1.

### Open in desktop app (`app.open`, additive)

A frame that cannot do something on the web (PDF OCR, Slides print-quality PDF, ...) shows the message "Open in the
UniWork Office app to use this feature" and, only when the effective capability `desktopOpen` is true, an action that
sends ONE request: `app.open` with `{feature?: string}` (a short opaque tag such as `pdf.ocr`, for the host's own
diagnostics; never shown, never sent to a server) and result `{outcome}`:

- `launched`: the host ran its "Open in desktop app" flow and the browser tab hid after the deep link;
- `installer`: the app did not answer, the install prompt was opened;
- `unavailable`: nothing could be launched (no deployment id / no committed version / the action is busy); the host
  shows its own alert.

The frame never builds a deep link. The host grants `desktopOpen` only while its own action is available (editor open,
user may edit). A frame declares `desktopOpen: true` in its `createFrameClient` capabilities to use it. Old hosts
answer `unknown_type` / `unsupported` (the capability stays false, so the frame sends nothing and keeps the message
only); an old frame never sends it.

### Fresh URLs and paths typed after the open (`api.assets.resolve`, additive)

`OpenPayload.assets` maps the relative paths a Markdown/HTML document names to URLs that live about an hour, and the
user can type `![](./new.png)` after the open. Both are "paths as written -> URLs", so the frame asks again with the
paths it holds: `api.assets.resolve` with `{fileId?, paths}` (1..50 non-empty strings; a bad
payload is rejected by the host before the handler runs) and result `{assets}` with the rules of `OpenPayload.assets`
(same-origin frame routes, fetched with `credentials: 'omit'`); a path the host cannot serve is absent.

The frame sends it (a) for a relative path it meets that the map does not name, once the user has edited the document,
(b) for every mapped path about 50 minutes after the open, and (c) when a mapped picture's URL answers 401/403
mid-session (one retry, else the picture shows as missing, as on open). An absent path is shown as missing. The
request needs no capability and no version change; an old host answers `unsupported` (or `unknown_type`) and the
frame keeps the URLs it has and stops asking for the rest of the session.

### Host chrome (`hostChrome` / `chrome`, additive, UNI-2918; `pages`, UNI-2923)

The host page can draw some of the frame's own chrome in its bar, so the page does not show the same control twice.
The frame offers the parts; the host takes some of them; neither side changes when the other is older.

- `ready.hostChrome?: HostChromePart[]`, `HostChromePart = 'discussion' | 'save' | 'pages'` (`HOST_CHROME_PARTS`): the
  parts this frame lets the host draw instead (`pages`: a view it can show without its chrome). Absent = none. A host
  ignores a part it does not know (any string passes validation).
- `init.chrome?: { discussion?: 'host'; save?: 'host'; pages?: 'only' }` (`HostChrome`): the parts the host takes.
  Send only parts the frame offered (read `ready` in `getInit(ready)`). It is a hint the frame may ignore: the frame
  keeps only offered parts with their one value (`HOST_CHROME_VALUES`: `'host'`, `'only'` for `pages`;
  `session.chrome`) and drops the rest; any value passes validation, and one that is not an object is ignored (no
  `init` ever fails over it). Absent = the frame draws all of its chrome, exactly as before. The frame draws its
  chrome from the first `init` of a page load; a repeat `init` does not redraw it (no bar or save button comes back,
  none goes away), so send the same `chrome` every time (a frame reload starts over with a new `ready`).
- `chrome.discussion: 'host'`: the frame draws no Discussion bar (`.uw-disc-bar`, the 37 px row above the editor). The
  panel stays docked at the inline end of the frame. The frame shows a Discussion only while the effective
  `comments` capability is on (the InitAck has `comments`) in a module that has the panel; a `readOnly` profile keeps
  it, view-only. So draw the host toggle only when the InitAck grants `comments`. The host:
  - opens / closes the panel with `discussion.set {open}` → `{open}` (`host.setDiscussion(open)`; the answer is the
    state after). It rejects `unsupported` without sending when the frame's `ready.hostChrome` has no `discussion` or
    the InitAck has no `comments`; the frame also answers `unsupported` while it shows no Discussion (not mounted yet,
    or no `comments`);
  - hears `discussion.state {open, count, returnFocus?}` (`host.on('discussion.state', …)`) whenever the panel opens
    or closes (its own close button and Esc included) and whenever the count changes. `count` is the number of
    discussion posts the frame has loaded, replies included and deleted posts not; `-1` while it is not known: before
    the first list, and again if the list later becomes unreadable (no access). The frame sends it only to a host
    whose `init.chrome.discussion` is `'host'`;
  - moves the focus to its own toggle only when a `discussion.state` has `returnFocus: true`. The frame sets it only on
    the close the person made in the panel itself (its close button or Esc). On any other `open: false` (the host's
    own `discussion.set(false)`, the Word Comments pane opening, a reveal another panel takes) leave the focus where it
    is: it may be in a comment being typed in the frame.
- `chrome.save: 'host'`: Docs, Sheets and Slides draw no save button in the tab row, and Docs no saved / unsaved label
  in the status bar (its "view only" label stays). Ctrl/Cmd+S, File > Save and the save flow (`save`, `dirty`,
  `saved`) are unchanged: the host keeps showing the state from `dirty` / `saved` and asks for a save with `save`.
- `chrome.pages: 'only'` (UNI-2923): the page-only read view, for a host's quick view beside its own page. Docs, Sheets
  and Slides offer it. The frame shows the document's pages and their scrollbar, nothing else: no ribbon, no tab row, no
  status bar, no AI panel or rail (the AI capabilities are off whatever the grants), no Discussion (bar or panel;
  `discussion.set` answers `unsupported` and no `discussion.state` is sent). It is read-only whatever the grants: the
  frame applies the `readOnly` profile (`session.profile`), so there is no Save / Save as / Save copy and no edit, and
  comments are view-only. Per module:
  - Docs: the pages in print layout (no navigation pane or ruler);
  - Sheets: the grid with its sheet tabs, which a reader needs to switch sheets (no formula bar);
  - Slides: the slide alone, in the Reading view that read-only forces, with its previous / next bar (no thumbnail
    strip).
  - Readiness: send `pages: 'only'` only when `ready.hostChrome` lists `'pages'`. A frame that does not list it (an
    older frame, or a module without the view) shows its usual chrome, so a host that needs the page-only view for that
    frame shows its own fallback (e.g. the frame with its full read-only chrome, after also withholding the edit
    capabilities and sending `profile: 'readOnly'`). Like the rest of the chrome, the view is drawn from the first
    `init`; a repeat `init` without it does not bring the chrome back. Granted viewing actions (`download`, `print`,
    `exportPdf`) stay reachable through their host requests.
- Readiness: enable the host's Discussion toggle only after the first `discussion.state`. The frame sends it once its
  panel exists (on mount, `count` `-1` until the first list), and from then on answers `discussion.set`. A
  `discussion.set` sent before that may get `unsupported`, which means "not ready yet, or no Discussion"; a frame that
  never sends `discussion.state` shows no Discussion for this host. After a frame reload (a new handshake, new
  `instanceId`), disable the toggle again until the new instance's first `discussion.state`.
- Without `chrome` the frame keeps its Discussion bar, its own save controls and its full chrome; a host that drew
  them too would show them twice, so draw a part only after sending it in `chrome`.

```ts
let ready = false
const host = createDocsFrameHost({
  // …
  getInit: async (r) => {
    ready = false // a new handshake: wait for this instance's first discussion.state
    return {
      ...session,
      chrome: {
        ...(r.hostChrome?.includes('discussion') ? { discussion: 'host' as const } : {}),
        ...(r.hostChrome?.includes('save') ? { save: 'host' as const } : {}),
      },
    }
  },
  // draw the toggle only when the InitAck grants comments
  onInitialized: (ack) => showDiscussionToggle(ack.capabilities.comments === true),
})
host.on('discussion.state', ({ open, count, returnFocus }) => {
  ready = true
  renderDiscussionToggle({ open, count, enabled: true })
  if (returnFocus === true) toggle.focus()
})
toggle.onclick = () => {
  if (!ready) return
  host.setDiscussion(!toggleIsOpen).catch((e: DocsProtocolError) => {
    // `unsupported`: not ready yet, or no Discussion; keep the toggle as it was
    if (e.code !== 'unsupported') reportError(e)
  })
}
```

### Errors

`ProtocolErrorShape = {code, message, retryable?, status?, details?}`; host/client reject with
`DocsProtocolError` (same fields, `instanceof`-checkable). Codes: `timeout`, `cancelled`, `version_mismatch`,
`malformed`, `unknown_type`, `not_ready`, `unauthorized`, `forbidden`, `not_found`, `conflict`, `too_large`,
`rate_limited`, `network`, `unsupported`, `busy`, `internal`. `conflict` only means "the document changed on the
server"; `busy` means the same operation is already running (e.g. a host `save` while a save is in flight) and the
host should retry later rather than open its conflict UI. `errorFromHttpStatus()` maps UniWork API statuses
(401/403/404/409+412/413/429/5xx); anything else thrown by a handler becomes `internal` (or `network` /
`cancelled` for fetch failures / aborts). UIs translate `code`, never `message`.

## Modules

One protocol serves every genoffice editor on the web (lane GO-B4/B5/B6, UNI-1014/1015/1016): `ns` stays
`uniwork.office.docs` and `PROTOCOL_VERSION` stays `1`. The additions are optional fields:

- `type OfficeModule = 'docs' | 'pdf' | 'markdown' | 'html' | 'slides' | 'sheets'` (`OFFICE_MODULES`,
  `isOfficeModule()`).
- `ready.module`: the editor the frame bundle runs. `init.module`: the module of the document the host opens.
  **Absent = `'docs'`** on both (`moduleOf()`), so a pre-module Docs frame and a pre-module host keep working
  unchanged. The Docs bridge still sends no `module`.
- Validation: an unknown module value is `malformed` on the wire (`parseEnvelope`).
- Host check (`checkFrameModule(ready, expected)` in `types.ts`, so it is vendored with the rest): returns
  `null` on a match, otherwise a `DocsProtocolError` `malformed` with `details: {frameModule, expectedModule}`.
  `createDocsFrameHost({ module })` runs it on every `ready` **before** `getInit()` (no token is minted for the
  wrong editor), fails the handshake through `onHandshakeError`, and puts `module` into `init`. Without the
  option, a `module` returned by `getInit()` is checked the same way after the call.
- Frame check: `createDocsFrameClient({ module })` sends `module` in `ready` and refuses an `init` for another
  module (`malformed`, `whenInitialized()` rejects); `FrameSession.module` reports the module.
- `init.user?: {displayName}`: who is signed in, as editors display it (PDF note author, comment author). Display
  data only; the frame never authorises anything with it. `FrameSession.user` carries a copy.
- `OpenPayload.assets?: Record<path, url>` (in `init.open`, `open`, `api.open`, `file.pick`): relative resources of a
  text document (Markdown/HTML `assets/x.png`) mapped to URLs the frame loads them from. Same rules as
  `FileSource {kind:'url'}`: same-origin (frame CSP), fetched with `credentials: 'omit'`. Empty keys/values are
  `malformed`.
- New capability keys for a module are optional `Capabilities` fields (absent = false on the host grant side);
  receivers already ignore unknown keys. New message types are added only when a module truly needs one, as
  optional/additive entries documented here.

## Read-only documents and saving

- **View-only** is the host withholding the `save` grant: when the effective capabilities (`InitAck` /
  `FrameSession.capabilities`) have `save !== true`, the frame is a viewer. A frame then hides its save
  entries (Ctrl+S, File > Save, close-guard "Save"), never sends `api.save`, and answers a host `save` with
  `ok:false` / `unsupported`. `FileMeta.writable === false` means the same for that file.
  `saveAs` is a separate grant (a host may allow "save a copy" of a document the user cannot overwrite).
  `save: false` alone (e.g. a commenter without edit rights) keeps comment create/reply/edit/delete per
  `commentsLevel` (D4).
  The module bridges (`web/modules/<module>/`) implement this. The Docs bridge answers `uniworkState` with
  `readOnly: true` (the renderer's view-only seam: read-only editor and ribbon, never dirty, no save entries),
  refuses `api.save` and a host `save` (`unsupported`), and refuses Save As unless `saveAs` is granted.
- **Read-only profile (`init.profile?: 'readOnly'`, additive, UNI-1876):** when set to `'readOnly'`, the frame shows
  no editing UI regardless of grants: editor read-only, no Save / Save as / Save copy, no local (in-document) comments,
  server comments forced to view-only (`commentsAccess` returns `level: 'view'`, `canCreate: false`), no PDF edit tools,
  no export-to-new-file actions (such as Markdown "Export Word"), and AI write tools off (read-only AI stays as
  granted). Granted viewing actions (`download`, `print`, `exportPdf`) remain available. A host must **also** withhold
  the edit capabilities because an older frame ignores `profile`. Any `profile` value other than absent or `'readOnly'`
  is rejected as `malformed` on `init`. `PROTOCOL_VERSION` stays 1.
- **No autosave on the web** (lane decision C10, 2026-10-09): Docs and every module save only on an explicit user
  save. Hosts never send `save {reason: 'autosave'}`; web bridges never set `api.save.auto`; every module's
  autosave capability is false on the web and its UI hidden. The `autosave` / `auto` values stay in the types for
  wire compatibility only.

### Draft recovery (`init.recovery`, CONTRACT C18)

- `init.recovery?: {key: CryptoKey, scope: string}` (`InitRecovery`, `isInitRecovery()`): the host's grant for
  local draft copies. `key` is an AES-GCM 256 key the host generates with `extractable: false` and **persists per
  user** (structured clone, never exported) in IndexedDB database `uniwork-office-frame-drafts`, store `keys`, so it
  survives page reloads and is shared by the user's tabs (C18a); it reaches the frame by structured clone (again in a
  later `init` after a frame reload). `scope` is `"<userId>:<documentId>"`, opaque to the frame (the per-user stores
  use the part before the last `:`). Absent = recovery off: the frame writes nothing and shows nothing.
  `FrameSession.recovery` carries a copy.
- Frame side (`web/docs/bridge/draft-recovery.ts`, used by Docs and every module bridge): while the document is
  dirty, every 30 s and on `pagehide`, the frame writes `{iv, ciphertext, baseEtag, savedAt, module, name}`
  (ciphertext = AES-GCM of the document's current bytes) into the same database, store `drafts`, key
  `scope + ":" + baseEtag + ":" + tabId` (`tabId` random per frame load). A successful save deletes this load's
  records; Discard deletes the record it offered. On open, the newest decryptable record of the scope (labelled as
  based on an older version when its etag differs) is offered as Restore / Discard; Restore loads the bytes as a
  dirty document (the user must save) and deletes the restored record. **A record that does not decrypt is skipped,
  never deleted** (it may belong to a live tab or a later sign-in).
- The database is shared by host and frame: stores `keys` (host) and `drafts` (frame; also the PDF saved-signature
  list under `~signatures:<user>`), both created at version 1 by whichever side opens first, the version never bumped;
  see `docs/web-modules/draft-recovery.md`.
- Drafts never leave the browser: no `api.save` (and never `auto`), no version, no host message (C10 holds).
  The host deletes the whole database on sign-out / session switch (keys, drafts and saved PDF signatures with it).

## AI (web, CONTRACT C16)

The frame calls the GO-A7 web AI routes itself; there is **no postMessage relay** for AI. The host only decides
whether AI exists for this document (grants) and keeps answering `token.refresh`.

- **Grants.** UniWork AI is the only AI of the frame (UNI-2289). `uniworkAi` (the AI panels and every AI entry)
  and, each only together with `uniworkAi`, `webSearch`, `imageSearch`, `imageGeneration` (UniWork cloud tools;
  image generation also covers media analysis). Grant `uniworkAi` only when the organization has the entitlement
  **and** the frame-token AI mount below is live; without it every AI entry stays hidden. Every frame (Docs and
  all modules) declares the four keys in `ready`, and `aiStart` with `uniworkAi`.
- **Routes** (same origin as the frame: the bundle CSP is `connect-src 'self'`): the path of `init.apiBase`
  (`/api` or `/api/v1`) on the frame's origin + `/v1/office-frame/documents/{documentId}/ai/...`:
  `uniwork/chat/completions` POST (a UniWork AI turn, SSE), `uniwork/write` POST (a one-shot writer inside the
  turn's run, SSE), `cloud` GET (tool switches, credits, the UniWork AI model), `cloud/search` | `/images` |
  `/media/analyze` | `/transcribe` POST. The frame holds no provider key and calls no vendor route.
- **Auth.** `Authorization: Bearer <frame token>`, `credentials: 'omit'`, `mode: 'same-origin'`; one retry with a
  refreshed token after a 401 (a second 401 is the "session expired" state).
- **Errors** (`{error: {code, message}}`, the UniWork envelope; the flat `{code, message}` is read too; the UI picks a typed state from the status, never the message): 402
  `credits_exhausted`, 403 `entitlement_required`, 429 (+ `retry-after`), 502 `provider_unreachable`, 503
  `cloud_unavailable`; a UniWork AI turn reads the façade's own codes (`office_capability_off`, `run_expired`, ...).
- Frame side: `web/modules/shared/ai/` (client, streams, state card; the cloud status for the model chip is
  published as `window.uniworkCloudStatus`, the bridge a desktop preload exposes). Test host: `?uniwork=1` grants
  `uniworkAi`, `aiStart` and the three cloud tools (`?ai=1` is an alias); `web/server/fake-ai.mjs` fakes the routes
  (`/__fake-ai/*` drives it).

## Origin model

- Both sides take an **exact** `allowedOrigins` list (`scheme://host[:port]`); `*`, `null`, paths are refused at
  construction. Same-origin deployment: `[location.origin]`. Moving the frame to its own subdomain later only
  changes these lists and the iframe `src`.
- Incoming messages are accepted only if `event.origin` is in the list **and** `event.source` is the peer window
  (`iframe.contentWindow` on the host, `window.parent` in the frame). Sibling frames, popups and the page posting to
  itself are dropped; tagged drops are reported via `onReject` (`origin` / `source` / `malformed` /
  `version_mismatch` / `unknown_type` / `unexpected_response`).
- Outgoing messages always use the first allowed origin as `targetOrigin`, never `*`.

## Auth model (cookie-free)

- The server mints a short-lived token scoped to one document + workspace; the host passes it **only** in `init`
  (and later `token.update`). The frame keeps it in a closure: not in `session`, not in storage, never cookies.
- `client.getToken()` refreshes through a single-flight `token.refresh` request when the token expires within
  `refreshLeadMs` (60 s); concurrent callers share one refresh. A failed refresh rejects with `unauthorized`.
- `apiMode: 'host-proxy'` (v1 default): the frame calls `client.request('api.*', ...)` and the host performs the
  token-authorised fetches. `apiMode: 'direct'`: `client.fetchApi(path)` calls `apiBase` with
  `Authorization: Bearer`, `credentials: 'omit'`, retries once after a 401 with a refreshed token, and refuses any
  URL outside `apiBase`.

### Exporting unsaved edits (`api.export.data`)

`fileId` alone means "export the last saved version". When the editor has unsaved edits (or the
document was never saved) the frame also sends the current docx bytes as `data` (an `ArrayBuffer`,
transferred, not copied), and `fileId` then only identifies the document. A host that can render
bytes must prefer `data` over the stored version. A host without byte support ignores `data` and
exports `fileId`'s stored version (unsaved edits are then missing, as before); a host that can do
neither answers `unsupported`, and the frame falls back to its in-frame print dialog.

## Correlation, timeouts, cancellation

Ids are `<h|f><seq>-<random>` per sender. Every request has a timeout (default 30 s, per call `timeoutMs`;
`timeoutMs: 0` = no timeout, for requests that wait on a user dialog such as `file.pick` / `api.saveAs`) and an
optional `AbortSignal`; aborting rejects with `cancelled` and a timeout rejects with `timeout`, and both send a
`cancel` event so the peer handler's `ctx.signal` aborts (a host should abort its upload/fetch on it; a save that
committed anyway is reconciled by the frame, which re-reads the file metadata after a timed-out save). Host calls made before the handshake wait for it (bounded by the same timeout); frame `api.*`
calls wait for `init`. `dispose()` rejects everything in flight with `cancelled` and removes the listener.

## Usage

```ts
// host (UniWork page)
const host = createDocsFrameHost({
  frame: () => iframe.contentWindow,
  allowedOrigins: [location.origin],
  getInit: async () => ({
    ...(await mintFrameToken(docId)),
    documentId,
    workspaceId,
    apiBase,
    apiMode: 'host-proxy',
    locale,
    theme,
    capabilities,
  }),
  refreshToken: async () => mintFrameToken(docId),
  api: { 'api.save': async ({ fileId, data, etag }) => saveVersion(fileId, data, etag) },
})
host.on('dirty', ({ dirty }) => setLeaveGuard(dirty))

// frame (genoffice Docs)
const client = createDocsFrameClient({
  allowedOrigins: [location.origin],
  capabilities: { save: true },
})
const session = await client.whenInitialized()
const saved = await client.request('api.save', { fileId, data: bytes, etag })
```

## Frame-side save conflicts

A frame-initiated save (Ctrl+S / File > Save) that the host answers with `conflict` is reported to the host as an
`error` event `{error: {code: 'conflict'}, fatal: false}` and the frame asks the user: **Overwrite** (the frame
re-reads the file metadata with `api.open` and saves again with the current etag), **Reload latest** (`api.open`
replaces the document, discarding the local edits) or **Cancel** (stays dirty; the next save asks again). A
host-initiated `save` request gets the conflict in its `SaveResult` instead and owns the UI.

## Headless entry (server-side PDF export)

Not part of the postMessage protocol (no message types, `PROTOCOL_VERSION` stays 1): a second way to load the
bundle, for dev-uniwork's office-engine (`apps/office-engine/src/worker/docs-pdf.ts`), which renders a document
in headless Chromium and prints the **top-level** page with `Page.printToPDF`. Implementation:
`web/docs/bridge/headless.ts`; proof: `web/e2e/headless.spec.ts`.

**URL**

```
<bundle>/index.html?headless=1&open=<same-origin URL of the .docx>
e.g. http://127.0.0.1:<port>/index.html?headless=1&open=/__input.docx
```

The entry is active only when **all** of these hold; otherwise the page is the normal framed editor and `open` is
ignored:

- the page is top-level (`window.parent === window`); in an iframe (normal UniWork use) it is inert, whatever the URL;
- `headless=1` exactly (explicit opt-in; `?open=` alone does nothing);
- `open` (absolute, or relative to the page) resolves to `http(s)` on the page's own origin. Rejected: other
  origins/ports/schemes, protocol-relative (`//host`, `/\host`), `data:`, `blob:`, `javascript:`, URLs with
  credentials.

**Behaviour.** No handshake and no `ready` messages: `init` is synthesized at once (the 3 s host-appearance wait
does not apply). The document is fetched with `credentials: 'omit'` (CSP `connect-src 'self'` covers it; the CSP
is unchanged) and opened as `uniwork://files/headless/<name>`. Theme is forced light; capabilities are print /
PDF export only. The page is read-only: every `api.*` request answers `unsupported`, saves are refused, no
recents / picker / AI.

**Driving the export (what the engine does).** The renderer runs its desktop headless-export path
(`App.tsx` → `consumeHeadlessExport` → `runHeadlessDocumentExport`): it waits until the opened document is mounted,
fonts settled and pagination stable, then calls the same PDF export as File > Export, then `headlessExportDone`.
An init script that defines a `window.desktop` setter (docs-pdf.ts `PAGE_SHIM`) sees the bridge object assigned
once, before the renderer boots, and may replace these methods on it:

| method                                             | when the renderer calls it                                                   | engine answers                                                                                            |
| -------------------------------------------------- | ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `consumeHeadlessExport()`                          | once at boot                                                                 | `{outPath, format: 'pdf'}` (the bridge's default returns the same, so the shim is optional)               |
| `exportPdf(name, wTwips, hTwips, outPath, scale?)` | document ready, uniform paper: print **now**                                 | `printToPDF` (paper w/h in inches = twips/1440, zero margins, printBackground, scale) → `{ok:true, path}` |
| `printPdfBuffer(wTwips, hTwips, scale?)`           | ready, mixed paper or > 10 pages: one call per chunk, the other pages hidden | `printToPDF` → `{ok:true, base64:<marker>}`                                                               |
| `saveMergedPdf(name, parts, outPath)`              | after the chunks                                                             | merge the parts in order → `{ok:true, path}`                                                              |
| `headlessExportDone({ok, error?})`                 | last                                                                         | **the completion signal**: `ok:false` = not opened / no pages / print failed                              |

**Readiness signal (bridge side, with or without a shim).** `window.__docsWebHeadless = {state, error?, prints}`,
mirrored to `<html data-docs-headless="<state>">` and a `docs-web:headless` window event (detail = same object):
`opening` → `opened` (bytes handed to the renderer) → `done` (`headlessExportDone` ok) or `failed` (+ `error`: the
fetch failed, e.g. HTTP 404, or the renderer's report). When a shim replaces `headlessExportDone`, the shim's own
callback is the completion signal and the state stays `opened`. Without a shim the print calls print nothing (they
are recorded in `prints`) and report ok.

**Limits.** One document per page load; no editing, saving or host events; the input must be served from the
bundle's origin (the engine's job-local loopback server does this); a document that fails to open lands on the
renderer's blank fallback and is reported as `failed`, never exported as a blank PDF.

## Tests

```sh
npm run test:web        # protocol + bridge (jsdom) + build vitest suites
npm run typecheck:web   # tsc for web/docs/protocol and web/docs/bridge
npx vitest run --root web/docs/protocol      # unit + host<->client tests over fake windows
npx tsc -p web/docs/protocol/tsconfig.json   # typecheck incl. tests
npx playwright test -c web/e2e headless.spec   # headless entry (after npm run build:web)
```
