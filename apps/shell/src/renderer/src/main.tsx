import React from 'react'
import { createRoot } from 'react-dom/client'
import { htmlDir, htmlLang, normalizeLang } from '@genoffice/i18n'
import { AppFrame } from './AppFrame'
import { LocaleProvider } from './locale'
import '@genoffice/ui/tokens.css'
import '@genoffice/ui/screentip.css'
import '@genoffice/ui/dropdown.css'
import './home.css'
import './workbench-fonts.css'
import '@genoffice/ui/collab.css'
import './tabbar.css'
import './discussion.css'
import { installDialogDrag, installScreenTips } from '@genoffice/ui'
import { mirrorUniworkAiFlag } from '@genoffice/ai-provider/browser'
import { UniworkLiveHost, ensureLiveHost } from './uniwork-live'
import { watchWriteOwner } from './write-owner'

installScreenTips()
installDialogDrag()
// this renderer's model chip and Send guard follow the shell's UniWork AI availability flag
mirrorUniworkAiFlag()
// who is on screen, for the writes that name who started them
watchWriteOwner()
// the window's two live regions (polite + assertive) exist from the start, as body-level nodes
ensureLiveHost()

// macOS shell window is created with vibrancy; a transparent body lets the
// editor views' translucent regions (e.g. slides thumbnail pane) show it
const IS_MAC = navigator.platform.toLowerCase().includes('mac')
if (IS_MAC) document.body.classList.add('vib')
// non-mac: the tab strip doubles as the title bar (caption buttons overlay it)
document.body.classList.add(IS_MAC ? 'mac' : 'overlay-title-bar')

// resolve the persisted language, first-run flag, and theme before first paint
// so the UI never flashes (home showing briefly before the onboarding overlay)
void Promise.all([
  window.aiOffice.getLanguage().catch(() => normalizeLang(navigator.language)),
  // if the flag is unreadable, skip onboarding rather than block the home screen
  window.aiOffice.onboardingSeen().catch(() => true),
  window.aiOffice.getTheme().catch(() => 'system' as const),
]).then(([lang, onboardingSeen, theme]) => {
  document.documentElement.lang = htmlLang(lang)
  document.documentElement.dir = htmlDir(lang)
  // apply theme attribute before first paint to avoid flash
  if (theme !== 'system') {
    document.documentElement.setAttribute('data-theme', theme)
  }
  window.aiOffice.onThemeChanged((next) => {
    if (next === 'system') document.documentElement.removeAttribute('data-theme')
    else document.documentElement.setAttribute('data-theme', next)
  })
  createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <UniworkLiveHost />
      <LocaleProvider initial={lang}>
        <AppFrame initialOnboardingSeen={onboardingSeen} />
      </LocaleProvider>
    </React.StrictMode>,
  )
})
