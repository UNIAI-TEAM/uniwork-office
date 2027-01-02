import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

// resolve sibling source packages by path (not via node_modules), so a git
// worktree whose node_modules is linked to another checkout still tests
// against this checkout's edits (same convention as packages/pdf2docx)
const local = (rel: string) => fileURLToPath(new URL(rel, import.meta.url))

export default defineConfig({
  resolve: {
    alias: {
      '@genoffice/docx-engine/zip-splice': local('../../packages/docx-engine/src/zip-splice.ts'),
      '@genoffice/docx-engine/lazy-media': local('../../packages/docx-engine/src/lazy-media.ts'),
      '@genoffice/docx-engine': local('../../packages/docx-engine/src/index.ts'),
      '@genoffice/font-metrics/resolve': local('../../packages/font-metrics/src/resolve.ts'),
      '@genoffice/font-metrics/word-faces.json': local(
        '../../packages/font-metrics/word-faces.json',
      ),
      '@genoffice/font-metrics': local('../../packages/font-metrics/src/index.ts'),
      // subpath before the bare name: string aliases are prefix replacements
      '@genoffice/electron-utils/headless-export': local(
        '../../packages/electron-utils/src/headless-export.ts',
      ),
      '@genoffice/electron-utils/program-files': local(
        '../../packages/electron-utils/src/program-files.ts',
      ),
      '@genoffice/electron-utils/print-cups': local(
        '../../packages/electron-utils/src/print-cups.ts',
      ),
      '@genoffice/electron-utils/print-job': local(
        '../../packages/electron-utils/src/print-job.ts',
      ),
      '@genoffice/electron-utils/generated-images': local(
        '../../packages/electron-utils/src/generated-images.ts',
      ),
      '@genoffice/electron-utils/remote-image': local(
        '../../packages/electron-utils/src/remote-image.ts',
      ),
      '@genoffice/electron-utils/safe-remote-url': local(
        '../../packages/electron-utils/src/safe-remote-url.ts',
      ),
      '@genoffice/electron-utils/atomic-write': local(
        '../../packages/electron-utils/src/atomic-write.ts',
      ),
      '@genoffice/electron-utils/safe-external-url': local(
        '../../packages/electron-utils/src/safe-external-url.ts',
      ),
      '@genoffice/electron-utils/ai-run-bridge': local(
        '../../packages/electron-utils/src/ai-run-bridge.ts',
      ),
      '@genoffice/electron-utils/comments-bridge': local(
        '../../packages/electron-utils/src/comments-bridge.ts',
      ),
      '@genoffice/electron-utils/comments-ipc': local(
        '../../packages/electron-utils/src/comments-ipc.ts',
      ),
      '@genoffice/electron-utils/comments-poll': local(
        '../../packages/electron-utils/src/comments-poll.ts',
      ),
      // longer name first: a string alias is a prefix replacement
      '@genoffice/electron-utils/uniwork-ai-flag-bridge': local(
        '../../packages/electron-utils/src/uniwork-ai-flag-bridge.ts',
      ),
      '@genoffice/electron-utils/uniwork-ai-flag': local(
        '../../packages/electron-utils/src/uniwork-ai-flag.ts',
      ),
      '@genoffice/electron-utils/uniwork-cloud-status-bridge': local(
        '../../packages/electron-utils/src/uniwork-cloud-status-bridge.ts',
      ),
      '@genoffice/electron-utils/uniwork-cloud-status': local(
        '../../packages/electron-utils/src/uniwork-cloud-status.ts',
      ),
      '@genoffice/electron-utils/draft-preview': local(
        '../../packages/electron-utils/src/draft-preview.ts',
      ),
      '@genoffice/electron-utils/ai-run': local('../../packages/electron-utils/src/ai-run.ts'),
      '@genoffice/electron-utils/drop-open': local(
        '../../packages/electron-utils/src/drop-open.ts',
      ),
      '@genoffice/electron-utils/editor-policy': local(
        '../../packages/electron-utils/src/editor-policy.ts',
      ),
      '@genoffice/electron-utils/view-background': local(
        '../../packages/electron-utils/src/view-background.ts',
      ),
      '@genoffice/electron-utils/network-path': local(
        '../../packages/electron-utils/src/network-path.ts',
      ),
      '@genoffice/electron-utils': local('../../packages/electron-utils/src/index.ts'),
      '@genoffice/ai-provider/askuni': local('../../packages/ai-provider/src/askuni.ts'),
      '@genoffice/ai-provider/browser': local('../../packages/ai-provider/src/browser.ts'),
      '@genoffice/ai-provider/settings-file': local(
        '../../packages/ai-provider/src/settings-file.ts',
      ),
      '@genoffice/ai-provider/proxy-url': local('../../packages/ai-provider/src/proxy-url.ts'),
      '@genoffice/ai-provider': local('../../packages/ai-provider/src/index.ts'),
      '@genoffice/i18n': local('../../packages/i18n/src/index.ts'),
      '@genoffice/shortcuts': local('../../packages/shortcuts/src/index.ts'),
      '@genoffice/ui/ai-uniwork-composer.css': local(
        '../../packages/ui/src/ai-uniwork-composer/ai-uniwork-composer.css',
      ),
      '@genoffice/ui/collab.css': local('../../packages/ui/src/collab/collab.css'),
      '@genoffice/ui/ink-pens.css': local('../../packages/ui/src/ink-pens.css'),
      '@genoffice/ui/collab': local('../../packages/ui/src/collab/index.ts'),
      // subpath before the bare name (string aliases are prefix replacements)
      '@genoffice/ui/editor-toast': local('../../packages/ui/src/EditorToast.tsx'),
      '@genoffice/ui/ink-presets': local('../../packages/ui/src/ink-presets.ts'),
      '@genoffice/ui/capabilities': local('../../packages/ui/src/capabilities.ts'),
      '@genoffice/ui/view-control': local('../../packages/ui/src/view-control.ts'),
      '@genoffice/ui/dark-page-color': local('../../packages/ui/src/dark-page-color.ts'),
      '@genoffice/ui/fluent-icon': local('../../packages/ui/src/fluent-icon.tsx'),
      '@genoffice/ui/word-glyph.css': local('../../packages/ui/src/word-glyph.css'),
      '@genoffice/ui/word-glyph': local('../../packages/ui/src/word-glyph.tsx'),
      '@genoffice/ui/office-glyphs': local('../../packages/ui/src/office-glyphs/index.tsx'),
      '@genoffice/ui/ribbon-metrics': local('../../packages/ui/src/ribbon-metrics.ts'),
      '@genoffice/ui/ribbon-group-labels': local('../../packages/ui/src/strings-ribbon-groups.ts'),
      '@genoffice/ui/ribbon-group-fit': local('../../packages/ui/src/ribbon-group-fit.ts'),
      '@genoffice/ui/ribbon-group': local('../../packages/ui/src/ribbon-group.tsx'),
      '@genoffice/ui/': `${local('../../packages/ui/src')}/`,
      '@genoffice/ui': local('../../packages/ui/src/index.ts'),
      '@genoffice/xlsx-gateway/*': local('../../packages/xlsx-gateway/src/*'),
    },
  },
  test: {
    include: ['tests/**/*.test.ts'],
    // the engine's display-only `effective` keys stay out of saved-model toEqual
    setupFiles: [local('../../packages/docx-engine/tests/setup-equality.ts')],
    environment: 'jsdom',
    testTimeout: 20000,
  },
})
