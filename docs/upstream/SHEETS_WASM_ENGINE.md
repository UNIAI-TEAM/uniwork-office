# Sheets wasm engine: what the fork changes in the xlsx-sidecar (UNI-1016)

The Sheets web frame (GO-D3 = C, lane contract C11) runs upstream's xlsx-sidecar
(`apps/sheets/native/xlsx-engine`) as a `wasm32-wasip1` **reactor** in a Web Worker. The desktop binary and its
`cargo test` are unchanged. Everything web-specific is either behind `cfg(target_os = "wasi")` in upstream's files,
or lives in the UniWork-owned `wasm/` directory.

## Changes inside upstream's sources (re-apply after a conflicting sync)

| file               | wasi-only change                                                                                                                                                                                                                                                                                                                                     | why                                                                                 |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `src/main.rs`      | `mod wasm_reactor`: exports `xlsx_sidecar_alloc`, `xlsx_sidecar_handle` (one NDJSON request line → response on fd 1, through the unchanged `handle_request`) and `xlsx_sidecar_index_step`; the recalc worker runs inline; a no-op `main`; thread/mpsc/BufRead imports gated                                                                         | wasm32-wasip1 has no threads; the frame drives the engine call by call              |
| `src/lib.rs`       | `canonicalize()` → the given path; `temp_root()` (`$TMPDIR` or `/tmp`) instead of `std::env::temp_dir()`; resumable index: `advance_index` / `index_pending` / `WorkbookSessions::index_step`, `SheetIndex.done_chunk` / `pause_after_chunk`, `SheetRuntime.started`; `read_range` indexes through the requested rows and never waits on the condvar | no realpath; `temp_dir()` panics on wasip1; the index thread becomes passes (below) |
| `src/worksheet.rs` | `flush_chunk` skips chunks an earlier pass flushed and pauses after the pass target (`INDEX_PAUSED`); the end-of-sheet flush clears the pause                                                                                                                                                                                                        | incremental index                                                                   |
| `src/archive.rs`   | `same_file()`: `canonicalize()` comparison on desktop, plain comparison on wasi                                                                                                                                                                                                                                                                      | no realpath                                                                         |

Non-wasi code is untouched apart from that `same_file` extraction (same comparison) and the `cfg!(target_os = "wasi")`
term in `read_range` (false on the desktop).

**Incremental index.** The desktop indexes a worksheet on a background thread. Without threads, an index pass parses the
worksheet from the start, skips the chunks (256 rows each) that earlier passes already wrote, and pauses after
`max(requested chunk, 4 × previous extent)`. The first viewport needs one chunk, and the whole sheet costs about two
parses spread over background passes. The Worker runs `xlsx_sidecar_index_step` between requests.

## UniWork-owned: `apps/sheets/native/xlsx-engine/wasm/`

- `Cargo.toml`: a `cdylib` reactor that depends on the parent crate and compiles `../src/main.rs` as a module, with its
  own `Cargo.lock` (seeded from the parent's). It has no `[patch]` section: ironcalc 0.9.1 reads xlsx through zip 9
  (deflate only, no C libraries), so the zip 0.6 vendoring that ironcalc 0.7.1 needed is gone.
- `build-wasm.mjs` (run by `build:web --module sheets`):
  - `cargo fetch` with the parent's lock, so the registry holds the exact published crates;
  - builds with the toolchain pinned in `rust-toolchain.toml` (1.90.0 + wasm32-wasip1, installed by rustup on demand),
    `--locked`, with remapped paths;
  - checks the module against `xlsx-sidecar.wasm.sha256`, or `--update-checksum` after an intended engine change. The
    file has **one line per platform** (`<sha256>  xlsx-sidecar.wasm  linux-arm64|linux-x64`): the same inputs build
    a byte-different module on arm64 and x64 (measured 2026-10-10), so each platform is pinned on its own and
    `--update-checksum` rewrites only the line of the machine it runs on. After an engine change update **both**
    lines on their respective build platforms. For an emulated build host, verify a known
    release first as described below.
  - The hash of every file under `wasm/` (this script included, the `.sha256` file excluded) names the staging
    directory the crate is compiled in, and that name reaches the binary: **any edit under `wasm/` changes the
    module**, so it comes with `--update-checksum` for both platforms in the same commit.
  - `WEB_SHEETS_WASM=<file>` supplies a prebuilt module, still checksum-verified.
- Upstream `cargo` changes to the parent's dependency versions flow in through `cargo fetch`. If a new upstream
  dependency needs C code for wasm, the build fails at `cargo build`; add a `[patch.crates-io]` entry in `wasm/Cargo.toml` for it (the build script
  once vendored zip 0.6.6 that way, see git history).

## After an upstream sync

1. `cargo +1.90.0 test --manifest-path apps/sheets/native/xlsx-engine/Cargo.toml` (desktop).
2. `node apps/sheets/native/xlsx-engine/wasm/build-wasm.mjs`. On a checksum mismatch caused by upstream engine
   changes, run `npx vitest run --root web/modules` (the real-engine tests), then `--update-checksum` and commit.
3. If upstream added a new sidecar command, it works on wasm without changes: `handle_request` is shared. If it starts
   threads or calls `canonicalize` / `temp_dir`, it needs a wasi branch like the ones above.

### Recovering a stale platform checksum

Find the commit that **recorded** the platform digest. A later commit may carry the same digest
beside changed sources. In separate directories extract the original and current engine trees with
`git archive <sha> apps/sheets/native/xlsx-engine`. Preserve all tracked inputs, including
`wasm/.gitignore`, and leave `WEB_SHEETS_WASM` unset.

Build the original tree with the pinned toolchain and `build-wasm.mjs --verify`. For example,
the Linux ARM64 build at `cbb601117` produced 7,359,033 bytes with SHA-256
`9b321caca0ba075e762c43aa39eb093603e8ae7828ca12011cd1d9f7247281f6`. An ARM64 Ubuntu
environment under QEMU reproduced that exact file with ARM64 Node, Cargo and Rust 1.90.0.
Only after the reference matches, build the current tree on the same platform, use
`--update-checksum` and `--verify`, and open, edit, save and reopen a workbook with the resulting
module. Retain the other platform's verified line.
