# @genoffice/cli

`genoffice` is the UniWork Office command line. It exposes the suite's document engines
to scripts and AI agents without opening a window: the packaged app runs the
bundled CLI on its own Node runtime (`ELECTRON_RUN_AS_NODE`), so nothing extra
has to be installed.

The public launcher is `uniwork-office-cli`. Legacy Office conversions (`.doc/.dot → .docx`, `.xls → .xlsx`, `.ppt → .pptx`) use the same isolated LibreOffice runner as the desktop app. A missing converter returns `app_unavailable` (exit 4); these CLI routes do not fall back to the built-in importers.

```
genoffice info report.docx
genoffice convert scan.pdf --to docx
genoffice convert data.csv --to xlsx --out out/data.xlsx
genoffice open report.docx
genoffice convert scan.pdf --to pptx --json
genoffice guide slides                         # op groups; `genoffice guide slides insert` for one group, `genoffice guide slides setText` for one op
genoffice slides read deck.pptx [--full] [--comments] --json # durable ids + geometry an agent targets ops at; --full: whole text, tables, notes; charts carry `chart` (title, categories, series values; 24 points unless --full); --comments lists every review comment (slide, slideId, authorId, idx, author, date, text; authorId + idx feed deleteComment; with --slide only that page's; texts clipped like element texts) while each page carries commentCount; text elements add `effective` (displayed style of the first run + `src` = the inheritance layer each value comes from)
genoffice slides read deck.pptx --units in --json # box and size in inches (or cm, pt, px at 96 dpi) with `unit` named; default emu
uniwork-office-cli slides read deck.pptx --full --pictures deck-pictures --json # what the deck is made of: each shape's `shape`, `fill` and `line`, each page's `background`, each picture's source `file`, pixel size and `crop`, a table's `cells` by row and column; --pictures saves every source picture into that directory and adds its `path`
genoffice create --type pptx --ops deck.json --out deck.pptx
genoffice create --type pptx --spec deck/pages --outline deck/outline.json --out deck.pptx   # one page spec file per slide (`genoffice guide slides design|spec`)
genoffice create --type pptx --spec deck.json --out deck.pptx --render deck/previews --audit   # plus one PNG per slide (detail.previews) and the geometry audit (detail.audit) in the same call
genoffice slides check deck/outline.json | deck/pages/03.json   # outline rules (exit 1 on errors) / build + audit one page file
genoffice slides replace deck.pptx --slide 2 --spec deck/pages/03.json   # rebuild one slide from its page file
genoffice slides apply deck.pptx --ops edit.json [--dry-run] [--out copy.pptx]
genoffice slides audit deck.pptx [--slide 0] --json            # out_of_bounds / off_slide / text_overflow / text_overflow_width / overlap / picture_distorted: typed issues with durable ids and a setTransform `suggest` where geometry fixes it
genoffice slides render deck.pptx --out shots/ [--scale 2]     # one PNG per slide through the app's PDF export
genoffice render report.docx|book.xlsx|page.html|file.pdf --out shots/ [--page 3] [--scale 2]   # one PNG per page of any document, to look at what was made
uniwork-office-cli render deck.pptx --out shots/ --page 3 --el e_12 [--pad 16]   # plus the page cropped to that element (<stem>-NN-e_12.png); element ids start over on every slide, so --page says which one
genoffice render deck.pptx --out shots/ --grid [--cols 4] [--tile 320]   # plus <stem>-grid.png: every page on one contact sheet
genoffice create --type xlsx --from table.json --out book.xlsx   # 2-D array or {sheets:[{name,rows}]}; "=..." cells are formulas
genoffice create --type xlsx --from data.csv --out data.xlsx [--header] [--decimal ,]   # ISO dates become real dates; sep= lines are honoured
genoffice sheet read book.xlsx [--sheet Data] [--range A1:D20] [--formats] [--notes] [--full | --max-chars n] --json   # values, formulas, sheet features; --formats adds styles, widths, heights; --notes lists the notes and threaded comments on the cells read (sheet, A1 address, author, text; threads add id, parentId, date, done): at most 1000, texts clipped to 300 characters with truncated: true (--full or --max-chars for more), and `note` says when some were left out
genoffice sheet apply book.xlsx --cells cells.json    # [{cell:"B2", value|formula, style?, sheet?}]
genoffice sheet apply book.xlsx --ops ops.json [--dry-run]   # workbook DSL: cells, formats, charts, tables, filters, conditional formats, validation, links, notes, panes, page setup, sheets (`genoffice guide sheets`)
genoffice sheet check book.xlsx --json                # formula errors, missing-sheet references, broken defined names, chart ranges off the data, ### columns (suggest: set_col_width), placeholder text, existing rules; exit 0
genoffice sheet links book.xlsx                       # external [n] links: stored path, resolved path, reachable, source sheets
genoffice sheet links book.xlsx --update              # re-read reachable sources and write the computed values as the formulas' cached <v> (formulas untouched; unreachable links keep their cache)
genoffice sheet links book.xlsx --break 1,2           # break links: formulas become their cached values, the links' parts are removed and surviving links renumber
genoffice sheet recalc book.xlsx --json               # recalculate every formula and write the results as their cached <v> (formulas untouched): what a workbook written by a library without values needs; reports the errors the formulas compute; writes nothing when the engine cannot compute a formula
genoffice create --type docx --from report.md --out report.docx      # or --from fragment.html (restricted HTML)
genoffice convert notes.md --to docx|html
genoffice convert report.docx --to html               # the Word editor's standalone-HTML export
genoffice convert page.html --to docx                 # html2docx, same as the HTML app's Export as Word
genoffice convert report.docx --to md                 # GFM via the markdown editor's serializer
genoffice convert letter.doc --to docx                # Word 97–2003 .doc or .dot to a separate DOCX file
genoffice convert book.xlsx --to csv [--sheet Data] [--neutralize-formulas]   # one sheet, cell text as displayed, UTF-8 BOM, CRLF
genoffice capabilities --json                        # whether the UniWork Office app is installed
genoffice create --type docx --from brief.md --out brief.docx --no-generator-fields   # omit Application and AppVersion from the new file
genoffice docs read report.docx [--range 0-9] [--html] [--full] [--comments] [--revisions] [--header-footer] [--properties] --json   # blocks (--full: whole text; charts carry `chart` with their data, other protected blocks a `label` and their text), comment threads, tracked changes, header/footer text, document properties
genoffice docs apply report.docx --ops ops.json [--dry-run]           # apply_ops entries + insert_content / replace_blocks / insert_image / insert_chart / edit_chart / set_header_footer / reply_comment / resolve_comment / set_properties (typed document metadata) / wrap_content_control / unwrap_content_control (including nested block controls) / remove_parts (package metadata)
# docs read reports inline controls separately; remove_parts refuses structural parts and bound custom XML unless explicitly unbound.
genoffice docs check report.docx --json                               # fields without results, broken bookmark references, stale TOC, missing images, empty charts/headings, heading level skips, placeholder text, pending revisions, open comments; exit 0
genoffice docs compare original.docx revised.docx --out redline.docx [--author name] [--date iso] [--granularity word|char] [--ignore formatting,case,whitespace]   # redline: the revised document with the differences marked as tracked insertions and deletions; --json reports the counts
genoffice merge invoice-template.docx --data values.json --out invoice.docx [--force] [--strict]   # fill {{key}} placeholders in a docx/pptx/xlsx template; reports used, unused and unresolved keys (or --data '{"name":"Ada"}')
genoffice pdf read scan.pdf [--page 3 | --range 1-5] [--full] --json     # text layer page by page (pages 1-20 by default, 4000 characters each) with page sizes and metadata; headless pdfium, no app process
genoffice guide docs                                                   # op signatures + restricted-HTML rules (`guide <domain> --json` = the catalog with each op's schema and a fingerprint)
genoffice selection report.docx --json   # what the user has selected in the editor showing the file
genoffice skill list   # coding agents found on this machine and the skill version each has
genoffice skill install --dir ./skills --force   # copy the bundled skill into a skills directory
genoffice install-cli   # put the command (uniwork-office-cli) on the PATH
genoffice mcp --http 3000 [--host 127.0.0.1] [--token secret]   # Streamable HTTP for clients on other machines; omit --http for stdio
genoffice mcp --compact-schemas   # advertise ops/cells/data as plain arrays instead of the per-op schema (smaller tools/list; also GENOFFICE_MCP_COMPACT_SCHEMAS=1)
genoffice mcp install all   # register the stdio server with every coding agent found (or one: claude-code, codex, cursor, gemini, copilot, opencode, windsurf)
genoffice mcp list          # each agent's MCP config and whether genoffice is registered; `mcp uninstall <agent>` removes the entry
```

Word and Markdown commands run the docs and markdown editors under jsdom (installed once per process, loaded lazily). Those modules are imported from the app renderers by relative path until they move into packages of their own.

`npm run build -w @genoffice/cli` prepares a local jsdom entry in `dist/node_modules` alongside the CLI. Ship that directory with `dist/genoffice.cjs`; the desktop packaging recipe already does so. Run `node --test packages/cli/tests/prepared-jsdom.test.mjs` from the repository root to check the prepared runtime. Source commands and older distributions without the prepared entry continue to use the installed jsdom package.

Workbook writes go through `@genoffice/xlsx-gateway` (the app's save path). The in-memory workbook validates and applies the cell, format and structure ops; ops the snapshot cannot hold (charts, images, tables, filters, conditional formats, validation, hyperlinks, notes, panes, page setup, protection, defined names, tab order) become the gateway's declarative save payloads, as the app's edit journal does. `add_pivot` and `add_sparkline` run headless too; only `refresh_pivot` and edits to objects created in an editor session (`add_table_row` / `add_table_column`, `delete_table_row` / `delete_table_column` / `delete_table`, `edit_shape`, `delete_visual`) are refused headless. After writing formulas genoffice evaluates them with the xlsx sidecar and stores the results as cached values, so `sheet read` and plain readers see numbers, not blanks.

`create`/`slides apply` take the same ops the in-app AI uses (`@genoffice/pptx-ops`), as a JSON array or `{ "ops": [...] }`; `--ops -` reads stdin. Image ops accept a local file path in their `bytes` field. A rejected op comes back with the guided error and its usage line so the caller can fix and retry; atomic transactions leave the file untouched.

`create --type pptx --spec` is the CLI end of the app's deck generation pipeline (`@genoffice/pipelines`): the caller's agent does the design work following `genoffice guide slides design`, writing the style sheet, the outline and one page spec file per slide (`genoffice guide slides spec`), and the same page builder the app uses turns them into a pptx, measuring every text box and growing it to its content. Where the app separates the stages into model calls, the CLI separates them into files: `slides check` validates the outline against the planning rules and builds and audits a single page file, then checks it against its outline entry and the style sheet's palette (both found beside the page files), `create --spec <dir>` runs the same checks on every file and refuses to assemble a deck with pages missing or disagreeing with the outline, and `slides replace` rebuilds one slide from its file. `slides audit` runs the app's deterministic layout audit; `slides render` gives the agent PNGs to look at. No model call happens inside genoffice.

Every command prints a one-line human summary by default or a single JSON
object with `--json` (`{ status, command, summary, output_path?, warnings?, detail? }`);
`warnings[]` (`{ code, message, suggestion? }`) carries advisories about a
result that still succeeded.
Errors are `{ status: "error", code, error, message, suggestion?, detail? }`:
`code` is the exit code, `error` a stable snake_case reason (`unknown_op`,
`target_not_found`, `out_of_range`, `sheet_not_found`, `file_open_in_gui`, …)
and `suggestion` the next step (with `did you mean …?` for one-typo
mistakes); the facts an agent needs to retry (valid
ranges, available ids, sheet names, usage lines) come back as fields in
`detail` rather than only inside the message. Exit codes: `0` ok, `1` usage,
`2` file, `3` conversion failed, `4` app not available.

## Template merge

`genoffice merge <template> --data <values> --out <file>` fills `{{key}}`
placeholders in a `.docx`, `.pptx` or `.xlsx` template from a JSON object
(a file, inline JSON or `-` for stdin). Nested objects flatten to dotted keys
(`{{a.b}}`); arrays are not expanded and come back in `detail.ignored_keys`;
whitespace inside the braces is tolerated. The fill runs on the engines' own
find/replace paths: `findReplace` in the docs editor (a table block with a placeholder that has a
value goes through `replace_blocks` on its restricted HTML, since `findReplace`
does not reach cells; a table nothing fills is left untouched), deck-level `findReplace` plus `setNotes` in pptx-ops, and the workbook DSL's `set_cell`,
one per placeholder cell: a cell that is exactly one placeholder takes the
value's type (a number becomes a number cell), every other cell gets its
substituted text as literal text (`type: "text"`, so a value starting with
`=` does not become a formula).

The result lists `used_keys`, `unused_keys` and `unresolved_placeholders`
(`{ placeholder, key, reason, location }` with the block index, slide and
element id, or sheet and cell). `reason: no_key` is a placeholder the data
does not cover; `split_placeholder` is one Word or PowerPoint stored across
runs with different formatting, which run-level replace cannot match (retype
it in one run); `unreachable_nested` sits inside a nested pptx group or a
table in a group, which deck-level `findReplace` does not reach (ungroup it). Unresolved placeholders stay in place and the result carries an
`unresolved_placeholder` warning; `--strict` turns them into an error of the
same name and writes nothing. The output is written atomically, an existing
file needs `--force`, and the GUI-open check and `GENOFFICE_ALLOWED_ROOTS`
apply as for every other write.

## MCP server

`genoffice mcp` serves the same commands as Model Context Protocol tools on
stdio, for clients that cannot run a shell or should not (Claude Desktop,
Cursor, sandboxed agents). Nothing else is needed on the machine: the process
runs on the app's Node runtime like every other command, and UniWork Office itself
only starts, hidden, for the conversions that need its renderer.

```bash
claude mcp add --transport stdio genoffice -- genoffice mcp
```

```json
{ "mcpServers": { "genoffice": { "command": "genoffice", "args": ["mcp"] } } }
```

`genoffice mcp install <agent|all> [--dir <path>] [--force]` writes that entry
for you, pointing at the absolute launcher path so it works without `genoffice`
on the PATH (on Windows, where MCP clients spawn without a shell, the entry
runs `UniWork Office.exe` as Node on the bundled `genoffice.cjs` with
`ELECTRON_RUN_AS_NODE=1`, the same entry the app's Settings snippet shows): `~/.claude.json` (Claude Code, user scope; `CLAUDE_CONFIG_DIR`
honoured), `~/.codex/config.toml` (`[mcp_servers.genoffice]`; `CODEX_HOME`),
`~/.cursor/mcp.json`, `~/.gemini/settings.json`, `~/.copilot/mcp-config.json`
(Copilot CLI), `~/.config/opencode/opencode.json` and
`~/.codeium/windsurf/mcp_config.json`. Only the `genoffice` key is touched; an
entry of that name starting another program is reported as `occupied` and left
alone unless `--force`, a file that cannot be parsed is reported as `manual`
with the snippet to paste. `--dir` names the agent's config folder for one
agent; `mcp uninstall <agent|all>` removes the entry; `mcp list` shows every
agent, detected or not, with its config path and state (`--json` for the
structured rows).

The tool table is `src/mcp/tools.ts`: one tool per command verb
(`docs_read`, `docs_apply`, `sheet_apply`, `slides_render`, `convert`, …),
each parameter taken from the command's own option list, so the two surfaces
cannot drift. Ops, cell lists, specs and Markdown are passed inline and land
in a scratch directory for the length of the call; `render` and
`slides_render` return the PNGs as image content. Results are the same JSON
envelope `--json` prints; an error comes back with `isError` and the same
`error` reason. The `ops`, `cells` and `data` parameters carry the per-op
schema of `guide <domain> --json` (one variant per op with its fields), so a
client sees the fields without reading the guide; `genoffice mcp
--compact-schemas` (or `GENOFFICE_MCP_COMPACT_SCHEMAS=1`) advertises them as
plain arrays for clients with a small context budget. The op references are
also resources (`genoffice://guide/docs`, `…/sheets`, `…/slides`,
`…/slides/design`, `…/slides/spec`).

A new deck goes through `deck_start` (style sheet + outline, returns the
design and spec guides), `deck_page` (one page per call, checked against its
outline entry and the palette), `deck_build` and `deck_replace`
(`src/mcp/deck.ts`). The deck directory is the state, laid out exactly as the
command line's staged flow, so a deck started from either side can be finished
from the other.

Behind a reverse proxy, set `GENOFFICE_TRUST_PROXY_HEADERS=1` so the download
URLs the server hands out use the forwarded host and scheme; by default the
`X-Forwarded-*` headers are ignored.

`genoffice mcp --http <port> [--host <addr>] [--token <secret>]` serves the
same tools over Streamable HTTP for clients on other machines (`src/mcp/http.ts`).
A non-loopback listener requires a bearer token. Without one, the server only starts on loopback.
Files travel with the calls: `PUT /files/<name>` uploads one and returns a URL,
every path parameter also takes an http(s) URL (fetched into the session's
scratch directory, `src/mcp/files.ts`), and a tool that writes a file returns
`output_url` plus the bytes as an embedded resource when small or a
`resource_link` otherwise (`src/mcp/remote.ts`). Each session has its own
scratch directory, working directory and deck state; `open` and `selection`
are not registered;
with `GENOFFICE_ALLOWED_ROOTS` unset the tools are confined to the server's
file store.

## Putting the command on the PATH

The command a person types is `uniwork-office-cli` on every OS (`CLI_COMMAND` in `src/cli-command.ts`, one constant); the launcher file inside the app keeps its upstream name `genoffice` (`docs/upstream/UPSTREAM_SYNC.md`). It is not `uniwork-office` because on deb/rpm that is the desktop program (`/usr/bin/uniwork-office`). The link is created only when the user asks (Settings → General, or `install-cli`).

- **macOS**: a symlink `/usr/local/bin/uniwork-office-cli` (or `/opt/homebrew/bin/uniwork-office-cli`, then `~/.local/bin`) to `Resources/cli/genoffice`. If no directory is writable the pane shows the manual command: `sudo mkdir -p /usr/local/bin && sudo ln -sf "/Applications/UniWork Office.app/Contents/Resources/cli/genoffice" /usr/local/bin/uniwork-office-cli`.
- **Windows**: the installer appends `<install dir>\resources\cli` to the user PATH (`apps/shell/build/installer.nsh`, REG_EXPAND_SZ preserved, removed on uninstall) and the app re-checks once per version; new terminals see `uniwork-office-cli`. The directory holds `uniwork-office-cli.cmd` for cmd / PowerShell and the extension-less `uniwork-office-cli` for Git Bash (`bin/uniwork-office-cli*`, shims that hand over to `genoffice.cmd` / `genoffice` beside them), next to the launchers themselves; the link logic below does not apply.
- **Linux deb/rpm**: the post-install links `/usr/bin/uniwork-office-cli` to `/opt/<product>/resources/cli/genoffice` (and removes a `/usr/bin/genoffice` of ours that earlier packages made; the post-remove drops both, only when they point into the install dir). That link is the stable launcher a user link would point at (`linkTarget` in `src/install.ts`), never the versioned `/opt` path or an AppImage mount. When its directory is on the PATH the pane reports it as ready and no second link is made.
- **Linux AppImage**: runs from a temporary mount, so no link is offered; links from earlier versions are cleaned as below, and deleting the AppImage leaves a manual cleanup (`docs/user/command-line.*.md`).

At every launch the app runs `cleanupCliLinks` over the known bin dirs (`/usr/local/bin`, `/opt/homebrew/bin`, `$XDG_BIN_HOME`, `~/.local/bin`; macOS and Linux only): a link named `uniwork-office-cli`, or one of the old names `genoffice` / `uniwork-office`, whose target is gone is removed; one that points at an older copy of the app is repointed at the current launcher; an old `genoffice` or `uniwork-office` link becomes `uniwork-office-cli`. Only a symlink whose target is one of our launchers counts (a resolvable path with the bundle beside it, or, when dead, the `resources/cli/genoffice` / `/usr/bin/uniwork-office-cli` / `/usr/bin/genoffice` shape); regular files, npm's link, another vendor's launcher and the desktop program `uniwork-office` itself are never touched. When `/usr/bin/uniwork-office-cli` already answers on the PATH, the user links are dropped instead of migrated. On Linux the app also drops a `uniwork://` entry in `~/.config/mimeapps.list` whose desktop file no longer exists.

`genoffice install-cli` repeats the attempt and prints the manual command when it cannot finish. jsdom (for Word/Markdown) ships beside the bundle as `Resources/cli/node_modules`, collected by `collect-deps.mjs` at build time.

Independently of the PATH, every launch of the packaged app writes the launcher directory to `~/.genoffice/launcher` (`GENOFFICE_AUTH_DIR` overrides the directory). The `genoffice` agent skill (`skills/genoffice/SKILL.md`) reads it when `genoffice` is not on the PATH. `genoffice --version` prints this package's version, inlined by `build.mjs`.

## Layout

- `src/cli.ts` — argv parsing, dispatch, output; `runCli()` is embeddable.
- `src/registry.ts` — `CommandDef` table (`name`, `usage`, `run`), the single
  place future entry points (in-app AI, MCP) dispatch through.
- `src/commands/` — `info`, `convert`, `create`, `render`, `slides`, `sheet`, `docs`,
  `guide`, `open`, `capabilities`, `install-cli`.
- `src/dom.ts` — the jsdom bootstrap the Word/Markdown paths need.
- `src/formats/` — thin adapters over `@genoffice/pdf2docx`, the xlsx sidecar
  and the sheets CSV importer.
- `src/resources.ts` — locates pdfium wasm, the xlsx sidecar and the OCR
  helper in both the packaged `Resources/` layout and the dev checkout.
- `bin/genoffice`, `bin/genoffice.cmd` — launchers copied next to `genoffice.cjs` in the
  packaged app.

## Path policy and audit log

- `GENOFFICE_ALLOWED_ROOTS` (PATH-style list of directories) confines every file genoffice
  reads or writes to those trees; symlinks are resolved before the check. A path
  outside exits 2 with the roots in `detail.allowed_roots`. Unset means
  unrestricted.
- `apply --out` onto another existing file needs `--force`, like `create` / `convert`;
  editing in place never does. Unknown options are rejected instead of ignored.
- A file the running UniWork Office shell has open in a tab is not rewritten in place
  (exit 2, `detail.gui_pid`): the shell publishes its open tabs to
  `userData/open-documents.json` and genoffice reads it (`GENOFFICE_USER_DATA`
  overrides the location). `--force` writes anyway; the editor then warns about
  the on-disk change at its next save (Word, Excel) or may overwrite it (PowerPoint).
- Every executed command appends one JSON line (`ts`, `command`, `argv`,
  `status`, `code`, `output_path`, `ms`, `cwd`) to
  `~/.genoffice/cli-audit.jsonl`, rotated at 2 MB. `GENOFFICE_AUDIT_LOG=<path>`
  redirects it, `GENOFFICE_AUDIT_LOG=off` disables it.

## No cloud commands

Every command runs on this machine: nothing here sends a file, a prompt or a
query off it. Web and image search, image generation and media analysis are
available only inside the UniWork Office app, through UniWork cloud tools.

## Build and run in a checkout

```
npm run build -w @genoffice/cli       # esbuild → dist/genoffice.cjs
packages/cli/bin/genoffice info file.docx  # falls back to the system node
```

Conversions that need an app renderer (Word/PowerPoint/Excel/HTML/Markdown → PDF,
Word → HTML, HTML → Word, `create --type pdf`) run inside the UniWork Office binary
through its hidden `--headless-export` mode: genoffice spawns it (Dock hidden, no
window), reads the JSON envelope it prints and maps its exit code. Set
`GENOFFICE_APP_BIN` to point at a specific executable; in a checkout the dev Electron
plus `apps/shell` is used, so `npm run build:all` first.
