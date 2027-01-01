import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_AI_PANEL_PREFS, type AiPanelPrefs } from '@genoffice/ui/ai-panel-prefs'
import { readAppSettings, writeAppSettings } from '../src/main/app-settings'
import { aiPanelPrefsFromSettings, aiPanelPrefsToSettings } from '../src/main/app-settings-ai-panel'

/** app-settings.json as a build that had the reply-style picker wrote it: no default anywhere */
const OLDER_FILE = {
  language: 'vi',
  aiPanelReplyStyle: 'humorous',
  aiPanelSide: 'right',
  aiPanelFontSize: 'custom',
  aiPanelCustomFontSize: 17,
  aiPanelSpellcheck: false,
  aiPanelOpenInNewDocs: false,
  aiPanelShowSidebar: false,
  aiPanelShowAskTrigger: false,
}

const AS_SAVED: AiPanelPrefs = {
  side: 'right',
  fontSize: 'custom',
  customFontSize: 17,
  spellcheck: false,
  openInNewDocs: false,
  showAiSidebar: false,
  showAiAskTrigger: false,
}

let dir: string
let settingsPath: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ai-panel-prefs-'))
  settingsPath = join(dir, 'app-settings.json')
  writeFileSync(settingsPath, JSON.stringify(OLDER_FILE, null, 2))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const read = (): AiPanelPrefs => aiPanelPrefsFromSettings(readAppSettings(settingsPath))

describe('AI panel preferences of an older app-settings.json', () => {
  it('holds a value other than the default for every preference there is', () => {
    expect(Object.keys(AS_SAVED).sort()).toEqual(Object.keys(DEFAULT_AI_PANEL_PREFS).sort())
    for (const key of Object.keys(AS_SAVED) as (keyof AiPanelPrefs)[]) {
      expect(AS_SAVED[key], key).not.toBe(DEFAULT_AI_PANEL_PREFS[key])
    }
  })

  it('reads every preference as saved, and keeps them all across a change', () => {
    expect(read()).toEqual(AS_SAVED)

    const changed: AiPanelPrefs = { ...read(), fontSize: 'large' }
    writeAppSettings(settingsPath, aiPanelPrefsToSettings(changed))
    expect(read()).toEqual(changed)

    // what is written holds every preference by itself, not only what the file already had
    expect(aiPanelPrefsFromSettings(aiPanelPrefsToSettings(changed))).toEqual(changed)

    // the old style key may stay in the file: nothing reads it
    expect(JSON.parse(readFileSync(settingsPath, 'utf8'))).toEqual({
      ...OLDER_FILE,
      aiPanelFontSize: 'large',
    })
  })
})
