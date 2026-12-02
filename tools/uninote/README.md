# UniNote in UniWork Office

The Documents list, its creation flow and the Open dialog open managed pages in an Office window. Copy link still produces the web URL. The editor is UniWork web's TipTap `DocumentEditor`; the desktop host passes page JSON through unchanged. A sandboxed preload binds requests to that window's document and workspace. Main owns authentication, write permission and the edit lock.

The renderer runs entirely from the installed app. The shell build verifies the archived files against their manifest and emits them under `out/main/uninote`, included by the existing packaging rule. A private Electron session serves those files from the local `uninote.invalid` origin. Asset uploads, downloads, membership and mention lookups use the signed-in deployment through the narrow desktop bridge.

To refresh the editor, update the pinned UniWork commit in `build.mjs`. Install that checkout's pinned pnpm dependencies, use the project's Node version, and run these commands from the Office repository:

```sh
node tools/uninote/build.mjs <path-to-installed-uniwork-checkout>
npm run build -w @genoffice/shell
node tools/uninote/smoke.mjs
```

The smoke test drives real Electron windows against an in-memory document service. It checks creation, formatting, save/reopen, image round trips, mentions, revision conflicts, failed saves and read-only opens. It requires no account. Release the updated renderer archive and manifest together with the bootstrap sources.
