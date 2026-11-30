/**
 * UNI-2918: the UniWork page draws the save chrome (`init.chrome.save`), so the web frame turns
 * `saveChrome` off and Docs draws neither its quick-access Save nor the status-bar save label.
 * Ctrl/Cmd+S, File > Save and the view-only label stay. In the frame the server Comments pane
 * closes for real when it is closed, so one side panel at a time holds.
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { saveStateLabel } from '../src/renderer/uniwork-doc-state'
import { closingPanelHidesComments } from '../src/renderer/components/comments-mode'

const here = dirname(fileURLToPath(import.meta.url))
const appSrc = readFileSync(join(here, '../src/renderer/App.tsx'), 'utf8')

describe('saveStateLabel when the host draws the save state', () => {
  it('shows no saved or unsaved label; view only stays', () => {
    expect(saveStateLabel(false, false, false, false, true)).toBeNull()
    expect(saveStateLabel(true, false, false, false, true)).toBeNull()
    expect(saveStateLabel(false, false, false, true, true)).toBeNull()
    expect(saveStateLabel(true, true, false, false, true)).toEqual({
      key: 'appSaveStateViewOnly',
      unsaved: false,
    })
  })

  it('App passes the host flag from saveChrome and gates the quick-access Save on it', () => {
    expect(appSrc).toMatch(/saveStateLabel\([\s\S]*?!cap\('saveChrome'\),?\s*\)/)
    expect(appSrc).toMatch(
      /\{cap\('save'\) && cap\('saveChrome'\) && \(\s*<button\s+className="qa-btn"/,
    )
  })
})

describe('closing the Comments pane', () => {
  it('List view hides Show Comments; Contextual keeps it, except for the server pane in the frame', () => {
    expect(closingPanelHidesComments('list', false)).toBe(true)
    expect(closingPanelHidesComments('contextual', false)).toBe(false)
    expect(closingPanelHidesComments('contextual', true)).toBe(true)
    expect(closingPanelHidesComments('list', true)).toBe(true)
  })

  it('App closes through it with the frame server mode', () => {
    expect(appSrc).toMatch(
      /closingPanelHidesComments\(commentsMode, serverMode\?\.frame === true\)/,
    )
  })
})
