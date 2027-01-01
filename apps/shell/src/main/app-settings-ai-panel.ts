import { normalizeAiPanelPrefs, type AiPanelPrefs } from '@genoffice/ui/ai-panel-prefs'

/** The AI panel preferences as userData/app-settings.json holds them (see app-settings.ts). */
export function aiPanelPrefsFromSettings(saved: Record<string, unknown>): AiPanelPrefs {
  return normalizeAiPanelPrefs({
    side: saved.aiPanelSide,
    fontSize: saved.aiPanelFontSize,
    customFontSize: saved.aiPanelCustomFontSize,
    spellcheck: saved.aiPanelSpellcheck,
    openInNewDocs: saved.aiPanelOpenInNewDocs,
    showAiSidebar: saved.aiPanelShowSidebar,
    showAiAskTrigger: saved.aiPanelShowAskTrigger,
  })
}

export function aiPanelPrefsToSettings(prefs: AiPanelPrefs): Record<string, unknown> {
  return {
    aiPanelSide: prefs.side,
    aiPanelFontSize: prefs.fontSize,
    aiPanelCustomFontSize: prefs.customFontSize,
    aiPanelSpellcheck: prefs.spellcheck,
    aiPanelOpenInNewDocs: prefs.openInNewDocs,
    aiPanelShowSidebar: prefs.showAiSidebar,
    aiPanelShowAskTrigger: prefs.showAiAskTrigger,
  }
}
