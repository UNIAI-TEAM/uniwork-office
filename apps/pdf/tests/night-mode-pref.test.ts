import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  NIGHT_MODE_KEY,
  readNightModePref,
  resolveNightMode,
  uiThemeIsDark,
  writeNightModePref,
} from '../src/renderer/night-mode-pref'

describe('pdf night mode preference', () => {
  beforeEach(() => localStorage.clear())
  afterEach(() => document.documentElement.removeAttribute('data-theme'))

  // GenOffice's default is on; ours waits for the product owner, so pages look as they did before
  it('is off until the reader turns it on, in either theme', () => {
    expect(resolveNightMode(true)).toBe(false)
    expect(resolveNightMode(false)).toBe(false)
  })

  it('an explicit choice sticks in the dark theme', () => {
    writeNightModePref(false)
    expect(localStorage.getItem(NIGHT_MODE_KEY)).toBe('0')
    expect(resolveNightMode(true)).toBe(false)
    writeNightModePref(true)
    expect(readNightModePref()).toBe(true)
    expect(resolveNightMode(false)).toBe(false)
  })

  it('reads the effective theme from data-theme', () => {
    document.documentElement.setAttribute('data-theme', 'dark')
    expect(uiThemeIsDark()).toBe(true)
    document.documentElement.setAttribute('data-theme', 'light')
    expect(uiThemeIsDark()).toBe(false)
  })
})
