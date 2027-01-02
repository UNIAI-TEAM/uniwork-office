# CLAUDE.md

Guidance for AI agents and human contributors working in this repo.

## Branches (mandatory)

- `develop` is the default branch and holds the work in progress. `main` holds
  what is released: installers and web packages are published from it alone.
- Start every branch from `develop` and open its pull request into `develop`.
  Name it after the task: `feature/UNI-nnn-<slug>`, `fix/UNI-nnn-<slug>`,
  `port/genoffice-<yyyymm>-<slug>` for upstream changes, `ci/`, `docs/` or
  `chore/` for the rest.
- Nobody pushes to `develop` or `main`, administrators included. `main` takes a
  pull request from `develop` or from a `release/v<version>` branch only, merged
  with a merge commit (`.github/workflows/main-from-develop.yml` checks where it
  comes from).
- A release branch holds a commit of `develop` still while its CI is made green,
  so `develop` keeps moving. Name it `release/v<version>`, with `-pr<n>` after it
  when a release goes into `main` in parts. It takes CI fixes only, no features,
  and every fix on it also goes into `develop` by its own pull request.
- A pull request into `develop` runs the `check` job alone: format, repository
  rules, lint, typecheck. Its author runs the tests of what it changes and lists
  them in the pull request. Every test, end to end included, runs on the pull
  request into `main`; to run them earlier on a branch, start the
  CI workflow by hand (`gh workflow run ci.yml --ref <branch>`).
- A pull request into `develop` is merged as soon as it is reviewed and CI is
  green. While CI is red or has not finished, only a repository administrator
  may merge, and says why in the pull request.
- Merging into `main` is a release decision of the project owner. An agent never
  does it, and never publishes a release, without the owner's word.
- A merged branch is deleted. Do not reuse it.

## Theming rules (mandatory)

The suite supports light / dark / system UI themes. The switching mechanism is a
`data-theme` attribute on `<html>` plus CSS custom properties defined once in
`packages/ui/src/tokens.css` (light defaults in `:root`, overrides in
`[data-theme='dark']`, and a `prefers-color-scheme` media-query fallback for
system mode).

1. **UI chrome colors must use semantic tokens.** Never write raw `#hex` /
   `rgb()` in renderer CSS rules or chrome-related inline styles — reference
   `var(--surface)`, `var(--text)`, `var(--hover)`, etc. from
   `packages/ui/src/tokens.css`. Raw values are allowed only on custom-property
   definition lines (`--x: #...;` — token, accent, or app-scoped variable
   definitions). CI enforces this for new/changed renderer CSS lines
   (`tools/check-theme-colors.mjs`).
2. **Every new token gets both values.** Adding a token means adding it to all
   three blocks in `tokens.css` (light, dark, system-dark fallback).
3. **Accent colors stay per-app.** Each app defines `--accent` /
   `--accent-dark` / `--accent-soft` (and its dark-adjusted values) in its own
   `styles.css`. Shared rules reference `var(--accent)` and inherit the app's
   brand color.
4. **Document content is never re-authored by the theme.** Page surfaces, cell
   fills, slide content, PDF page bitmaps, export/print stylesheets, chart
   palettes, highlight color maps, stamps, and WordArt presets are document
   data: they stay hardcoded, must not reference chrome tokens, and every
   save/export/print path must produce identical output in both themes. A
   Word/Excel-style _dark page_ (Sheets via Univer's `darkMode`, Docs via
   `apps/docs/src/renderer/editor/dark-page.ts`) is a display-time remap only:
   the authored color stays the real declaration, the remapped twin lives in
   a screen-only `--dk-*` / `.page-dark` layer, and print/export never see it.
5. **Canvas-drawn UI affordances go through a constants table.** Konva/canvas
   editing chrome (selection frames, guides, handles) reads from the app's
   canvas color table (e.g. `canvas-colors.ts`) keyed by the current theme —
   no inline hex in draw calls.

## Build gotchas

- App main-process code (`apps/*/src/main`) is compiled into the **shell**
  build. After changing it, rebuild the shell or the change silently does not
  run.
- In dev mode, preload changes require a rebuild — a stale preload leaves the
  renderer blank.
- Workspace packages listed in an app's `dependencies` must also be added to
  the `externalizeDepsPlugin` `exclude` list, or the packaged app crashes on
  launch.
- `useI18n()`'s `t` is not referentially stable; never put it in a hook
  dependency array. Store the key and translate at render time.

## UI strings (i18n)

- Large dictionaries are sharded per locale: `i18n/strings-<domain>.ts` is a
  thin aggregator over `i18n/<domain>/<lang>.ts` (one file per language, `zh`
  defines the key set). Add a new key to `zh.ts` and to every sibling shard;
  the `satisfies Record<keyof typeof zh, string>` on each shard turns a
  missing or extra key into a type error. Never grow the aggregator back into
  a single 19-locale object.
