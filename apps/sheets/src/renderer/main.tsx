import ReactDOM from 'react-dom/client'
import { htmlDir, htmlLang, type Lang } from '@genoffice/i18n'
import { applyAiPanelPrefs, installDialogDrag, installScreenTips } from '@genoffice/ui'
import { mirrorUniworkAiFlag } from '@genoffice/ai-provider/browser'

import '@genoffice/ui/tokens.css'
import '@genoffice/ui/screentip.css'
import '@genoffice/ui/ai-model-picker.css'
import '@genoffice/ui/ai-queue-strip.css'
import '@genoffice/ui/ai-usage.css'
import '@genoffice/ui/color-picker.css'
import '@genoffice/ui/dropdown.css'
import '@genoffice/ui/ribbon-collapse.css'
import '@genoffice/ui/markdown.css'
import 'katex/dist/katex.min.css'
import '@genoffice/ui/ai-panel-prefs.css'
import '@genoffice/ui/ai-scope-quote.css'
import '@genoffice/ui/image-viewer.css'
import '@univerjs/preset-sheets-core/lib/index.css'
import '@genoffice/ui/dialog-base.css'

import { cap } from './capabilities'
import { EngineUnavailableScreen } from './EngineUnavailableScreen'
import {
  installCanvasFontFallback,
  registerTextDingbatsFace,
  untilCellFontsLoaded,
} from './cell-font-fallback'
import { connectMeasurementUnit } from '@genoffice/ui/use-measurement-unit'
import { DATE_LOCALES, LocaleProvider, setModuleLang } from './i18n/locale'
import { setRegionalFormat } from './regional-format'
import type { DocTheme, UiTheme } from '../shared/desktop-api'
import '@genoffice/ui/clarify-card-base.css'
import './styles.css'
import '@genoffice/ui/dialog.css'
import './dialogs.css'
import './dialogs-format.css'
import './dialogs-page.css'
import './dialogs-data.css'
import './dialogs-insert.css'
import './dialogs-tools.css'
import './dialogs-objects.css'
import './dialogs-engine.css'
import { installEngineDialogs } from './engine-dialogs'
// after styles.css: the shared AI panel skin overrides the per-app panel look
import '@genoffice/ui/ai-panel.css'

if (import.meta.hot) {
  import.meta.hot.on('vite:beforeUpdate', ({ updates }) => {
    const replacesUniverRuntime = updates.some(
      ({ path }) => path.endsWith('/App.tsx') || path.endsWith('/univer-sync.ts'),
    )
    if (replacesUniverRuntime) window.location.reload()
  })
}

const root = document.getElementById('root')
if (!root) throw new Error('Missing application root.')

installScreenTips()
installDialogDrag()
// this renderer's model chip and Send guard follow the shell's UniWork AI availability flag
mirrorUniworkAiFlag()
installDialogDrag()
installEngineDialogs()
installCanvasFontFallback()

function applyTheme(theme: UiTheme): void {
  if (theme === 'system') document.documentElement.removeAttribute('data-theme')
  else document.documentElement.setAttribute('data-theme', theme)
}

function applyDocumentTheme(theme: DocTheme): void {
  // data-doc-theme drives the canvas/paper (genoffice#1811); absent means 'follow' the UI theme
  if (theme === 'follow') document.documentElement.removeAttribute('data-doc-theme')
  else document.documentElement.setAttribute('data-doc-theme', theme)
}

// Canvas fillText never triggers @font-face downloads, so the bundled Carlito
// faces (Calibri/Aptos aliases in styles.css) must be loaded before Univer's
// first skeleton — MDW, wrap points, and #### overflow all measure with them.
// The Office-font aliases load with each workbook (openLazyWorkbook).
async function loadCellFonts(): Promise<void> {
  const loads: Promise<unknown>[] = [registerTextDingbatsFace()]
  for (const variant of ['', 'bold ', 'italic ', 'italic bold ']) {
    for (const family of ['Calibri', 'Aptos', "'Aptos Narrow'", 'Carlito']) {
      loads.push(document.fonts?.load?.(`${variant}16px ${family}`)?.catch(() => {}) ?? [])
    }
  }
  await untilCellFontsLoaded(Promise.all(loads))
}

async function bootstrap(): Promise<void> {
  let lang: Lang = 'zh'
  let theme: UiTheme = 'system'
  let docTheme: DocTheme = 'follow'
  let numberLocale: string | undefined
  let headless: boolean | undefined
  try {
    // per-promise catch: standalone runs have no app:get-theme handler, and
    // that rejection must not drop a resolved language
    ;[lang, theme, docTheme, numberLocale, headless] = await Promise.all([
      window.desktopApi.getLanguage().catch(() => 'zh' as const),
      window.desktopApi.getTheme().catch(() => 'system' as const),
      window.desktopApi.getDocumentTheme?.().catch(() => 'follow' as const),
      window.desktopApi.getNumberLocale?.().catch(() => undefined),
      window.desktopApi.isHeadlessExport?.().catch(() => false),
    ])
  } catch {
    /* dev renderer without the preload bridge */
  }
  setModuleLang(lang)
  if (!headless) {
    setRegionalFormat(DATE_LOCALES[lang], numberLocale)
    window.desktopApi?.onLanguageChanged((next) =>
      setRegionalFormat(DATE_LOCALES[next], numberLocale),
    )
  }
  document.documentElement.lang = htmlLang(lang)
  document.documentElement.dir = htmlDir(lang)
  applyTheme(theme)
  applyDocumentTheme(docTheme ?? 'follow')
  // Web frame without a workbook engine (UNI-1016): show the styled state
  // instead of booting the grid; the desktop never sets the capability.
  if (!cap('xlsxEngine')) {
    window.desktopApi?.onThemeChanged(applyTheme)
    ReactDOM.createRoot(root!).render(
      <LocaleProvider initial={lang}>
        <EngineUnavailableScreen />
      </LocaleProvider>,
    )
    return
  }
  // The grid (App + Univer, most of the bundle) is its own chunk: it downloads
  // in parallel with the cell fonts, and the screen above never fetches it.
  const grid = Promise.all([import('./App'), import('./number-separators')])
  await loadCellFonts()
  // A spare view can receive a file while its renderer is still booting.
  // Check the queued path before the first React paint so it never looks Ready.
  const queuedWorkbookAtBoot = await window.desktopApi?.hasQueuedWorkbook?.().catch(() => false)
  const [{ App }, { separatorsForLocale, setNumberSeparators }] = await grid
  setNumberSeparators(separatorsForLocale(numberLocale))
  window.desktopApi?.onThemeChanged(applyTheme)
  window.desktopApi?.onDocumentThemeChanged?.(applyDocumentTheme)
  const api = window.desktopApi
  if (api?.getMeasurementUnit && api.onMeasurementUnitChanged)
    connectMeasurementUnit({
      get: () => api.getMeasurementUnit!(),
      onChanged: (handler) => api.onMeasurementUnitChanged!(handler),
    })
  await window.desktopApi
    ?.getAiPanelPrefs?.()
    .then(applyAiPanelPrefs)
    .catch(() => {})
  window.desktopApi?.onAiPanelPrefsChanged?.(applyAiPanelPrefs)
  ReactDOM.createRoot(root!).render(
    <LocaleProvider initial={lang}>
      <App queuedWorkbookAtBoot={queuedWorkbookAtBoot === true} />
    </LocaleProvider>,
  )
}

void bootstrap()
