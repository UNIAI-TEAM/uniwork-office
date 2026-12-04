# UniWork Office

English · [Magyar](docs/i18n/README.hu.md)

Documents, spreadsheets, slides and PDFs in one desktop app.

UniWork Office is an independently branded fork of [GenOffice](https://github.com/genspark-ai/genoffice) (Apache-2.0). The document engines are unchanged.

## Supported applications

| App                    | Package               | Formats                                                     |
| ---------------------- | --------------------- | ----------------------------------------------------------- |
| UniWork Docs           | `@genoffice/docs`     | `.docx` open / edit / save                                  |
| UniWork Sheets         | `@genoffice/sheets`   | `.xlsx` (and `.xlsm`, `.xls`, `.csv` associations)          |
| UniWork Slides         | `@genoffice/slides`   | `.pptx` open / edit / save                                  |
| UniWork PDF            | `@genoffice/pdf`      | `.pdf` view / edit (content-stream rewrite where supported) |
| Markdown               | `@genoffice/markdown` | `.md`                                                       |
| HTML                   | `@genoffice/html`     | `.html`                                                     |
| UniWork Office Desktop | `@genoffice/shell`    | suite shell hosting the editors                             |

Internal npm workspace names remain `@genoffice/*` so upstream merges stay possible.

## File formats

Native round-trip targets are **DOCX**, **XLSX**, **PPTX**, and **PDF**. See [`docs/go1/FILE_FORMAT_MATRIX.md`](docs/go1/FILE_FORMAT_MATRIX.md).

Open a local Word 97–2003 document or template (`.doc`, `.dot`) or a PowerPoint presentation (`.ppt`) to edit a DOCX or PPTX copy. The first Save asks where to put the copy; the original stays unchanged. When the bundled LibreOffice converter is unavailable, the desktop app can use its built-in DOC and PPT importers. The [Office CLI](docs/user/command-line.en.md) uses LibreOffice for DOC, DOT, XLS and PPT conversion. This fallback can omit features such as PowerPoint animations and speaker notes. Managed workspace documents keep their existing version and permission checks.

Open a Hancom `.hwp` or `.hwpx` file in the desktop app to edit a DOCX copy. The first Save asks where to put the copy; the original stays unchanged. Text, tables, pictures and headers/footers are converted. Equations, footnotes and embedded objects may be omitted. The same local conversion is available as `genoffice convert minutes.hwp --to docx`.

## Development prerequisites

- Node.js 22+ (`.nvmrc` is `22`)
- npm 10+
- Rust / Cargo (Sheets xlsx sidecar)
- macOS, Windows, or Linux desktop toolchain for Electron
- On macOS: Xcode command-line tools (OCR helper compile during packaging)

## Install dependencies

```bash
npm install
npm run fixtures
```

## Run development app

```bash
npm run dev          # all editors + shell
npm run dev:docs     # Docs only
```

## Quality gates

```bash
npm run typecheck
npm run lint
npm test
npm run licenses
```

## Build applications

```bash
npm run build                 # Docs
npm run build -w @genoffice/sheets
npm run build -w @genoffice/slides
npm run build -w @genoffice/pdf
npm run build:all             # Docs, Sheets, Slides, PDF, Markdown, HTML, CLI, shell
```

## Production package

Unsigned local packages (no Apple/Windows signing secrets required):

```bash
npm run dist:mac      # macOS dmg + zip
npm run dist:win      # Windows NSIS (from Windows or with a Windows sidecar)
npm run dist:linux    # AppImage / deb / rpm
```

Linux packages target x64 by default. To build an ARM64 package, set `GENOFFICE_LINUX_ARM64=1` and build the Sheets sidecar on ARM64 Linux or for the Cargo target `aarch64-unknown-linux-gnu` before running `npm run dist:linux`. The ARM64 build uses the matching LibreOffice pack; the published Linux download and update channels currently serve x64.

On KDE Plasma, installing the DEB or RPM adds blank UniWork Document, Spreadsheet and Presentation files to Dolphin’s **Create New** menu.

In-app auto-update reads the feed `UNIWORK_UPDATE_URL` names at packaging time: the release workflow points dev / beta builds at this repository's GitHub releases (Windows and the Linux AppImage; the unsigned mac app uses the download page at https://uniworkos.com/office). Without it auto-update stays disabled. The app has no usage-statistics component (see [PRIVACY.md](PRIVACY.md)).

## Scope notes

- The app is a desktop editor suite; opening and saving files needs no account. AI features run on UniWork AI and need a UniWork account
- Collaboration, cloud sync and a PWA / browser conversion are not part of the desktop app
- The `genoffice` CLI command, the MCP server names and `@genoffice/*` package names are retained for upstream mergeability
- The icon artwork lives in `tools/rebrand/assets/` (see `tools/rebrand/README.md` for the asset-to-target list)
- `ee/` is **not** Apache-2.0 (GenOffice Enterprise License). It is empty and must not be reused

## Upstream acknowledgement

This product is a fork of GenOffice by Mainfunc, Inc., licensed under Apache License 2.0. See [`LICENSE`](LICENSE), [`NOTICE`](NOTICE), and [`docs/upstream/UPSTREAM_SYNC.md`](docs/upstream/UPSTREAM_SYNC.md).

The GenOffice and Genspark names and logos are trademarks of Mainfunc, Inc. Apache-2.0 does not grant permission to use them.

## Licensing

Apache License 2.0 for the open-source core. Third-party notices are generated at pack time (`npm run notices`). Fonts and other bundled components are documented in [`docs/go1/LICENSE_AUDIT.md`](docs/go1/LICENSE_AUDIT.md).
