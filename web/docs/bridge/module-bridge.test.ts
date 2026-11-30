// @vitest-environment jsdom
// GO-B4/B5/B6: the generic pieces (safe-api, capability-object) and the module installer.
import { afterEach, describe, expect, it } from 'vitest'
import { capEnabled, createCapabilityObject } from './capability-object'
import { frameHostChrome, sharedMembers, installModuleBridge } from './module-bridge'
import { fallbackFor, mergeModules, safeApi } from './safe-api'
import { createMockPort } from './testing/mock-port'

afterEach(() => {
  document.documentElement.removeAttribute('data-theme')
})

const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve()
}

describe('safe-api', () => {
  it('fills missing members: on* -> disposer, others -> async undefined', async () => {
    const api = safeApi<Record<string, unknown>>({ real: () => 42 })
    expect((api.real as () => number)()).toBe(42)
    const off = (api.onSomething as (h: () => void) => () => void)(() => {})
    expect(typeof off).toBe('function')
    expect(off()).toBeUndefined()
    await expect((api.readFile as () => Promise<unknown>)()).resolves.toBeUndefined()
    // cached: the same fallback on the next read
    expect(api.readFile).toBe(api.readFile)
  })

  it('never makes the object a thenable and leaves symbols alone', async () => {
    const api = safeApi<Record<string, unknown>>({})
    expect(api.then).toBeUndefined()
    expect(await Promise.resolve(api)).toBe(api)
    expect((api as Record<symbol, unknown>)[Symbol.toPrimitive]).toBeUndefined()
  })

  it('fallbackFor + mergeModules: later modules win', () => {
    expect(typeof (fallbackFor('onX') as () => unknown)()).toBe('function')
    expect(mergeModules([{ a: 1, b: 1 }, null, { b: 2 }])).toEqual({ a: 1, b: 2 })
  })
})

describe('capability-object', () => {
  it('starts with the defaults and receives the host grants in place', async () => {
    const mock = createMockPort()
    const caps = createCapabilityObject<{ ai: boolean; open: boolean }>(
      { ai: false, open: false },
      mock.port,
      (g) => ({
        open: g?.filePick === true,
      }),
    )
    const ref = caps
    expect(caps).toEqual({ ai: false, open: false })
    mock.init({ capabilities: { filePick: true } })
    await flush()
    expect(ref).toBe(caps)
    expect(caps).toEqual({ ai: false, open: true })
  })

  it('capEnabled: on unless explicitly false (desktop sets no object)', () => {
    expect(capEnabled(undefined, 'ai')).toBe(true)
    expect(capEnabled({ ai: false }, 'ai')).toBe(false)
    expect(capEnabled({ ai: true }, 'ai')).toBe(true)
    expect(capEnabled({}, 'ai')).toBe(true)
  })
})

describe('installModuleBridge', () => {
  it('installs the globals with appearance members, capabilities and safe fallbacks', async () => {
    const mock = createMockPort()
    const target: Record<string, unknown> = {}
    const seen: string[] = []
    const { globals, capabilities } = installModuleBridge({
      module: 'pdf',
      frameCapabilities: { save: true },
      client: mock.port,
      target,
      capabilities: {
        defaults: { ai: false, open: false },
        grants: (g) => ({ open: g?.filePick === true }),
      },
      globals: {
        pdfApi: (ctx) => {
          seen.push(ctx.module)
          return { isUntitled: () => true }
        },
      },
    })
    expect(seen).toEqual(['pdf'])
    const pdfApi = target.pdfApi as Record<string, unknown>
    expect(pdfApi).toBe(globals.pdfApi)
    for (const key of Object.keys(sharedMembers())) expect(typeof pdfApi[key]).toBe('function')
    expect((pdfApi.isUntitled as () => boolean)()).toBe(true)
    // a member the scaffold does not implement: never throws
    await expect((pdfApi.readFile as () => Promise<unknown>)()).resolves.toBeUndefined()
    expect(typeof (pdfApi.onPrintRequest as (h: () => void) => () => void)(() => {})).toBe(
      'function',
    )
    expect(pdfApi.capabilities).toBe(capabilities)
    expect(capabilities).toEqual({ platform: 'web', ai: false, open: false })
    // C10: the autosave preference is pinned off on the web
    expect(await (pdfApi.getAutoSaveDefault as () => Promise<unknown>)()).toEqual({
      on: false,
      updatedAt: 0,
    })
    expect(target.projectApi).toBeDefined()
    expect(target.__officeWebModule).toBe('pdf')

    mock.init({ theme: 'dark', locale: 'vi', capabilities: { filePick: true } })
    expect(await (pdfApi.getTheme as () => Promise<string>)()).toBe('dark')
    expect(await (pdfApi.getLanguage as () => Promise<string>)()).toBe('vi')
    expect(capabilities.open).toBe(true)
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark')
  })

  it.each([
    ['is off until the host grants it', { filePick: true }, false],
    ['follows an explicit host grant', { desktopOpen: true }, true],
  ])('desktopOpen %s (A7)', async (_name, granted, expected) => {
    const mock = createMockPort()
    const { capabilities } = installModuleBridge({
      module: 'pdf',
      frameCapabilities: {},
      client: mock.port,
      globals: { pdfApi: () => ({}) },
      target: {},
    })
    expect(capabilities.desktopOpen).toBe(false)
    mock.init({ capabilities: granted })
    await flush()
    expect(capabilities.desktopOpen).toBe(expected)
  })

  it('several globals; `capabilities.on` limits which ones carry the object', () => {
    const mock = createMockPort()
    const target: Record<string, unknown> = {}
    installModuleBridge({
      module: 'slides',
      frameCapabilities: {},
      client: mock.port,
      target,
      capabilities: { defaults: { ai: false }, on: ['slidesApi'] },
      globals: { slidesApi: () => ({}), desktop: () => ({}) },
    })
    expect((target.slidesApi as Record<string, unknown>).capabilities).toBeDefined()
    expect(Object.keys(target.desktop as object)).not.toContain('capabilities')
  })
})

describe('C10: no autosave on the web', () => {
  it('default capabilities turn every autosave key off', () => {
    const mock = createMockPort()
    const { capabilities } = installModuleBridge({
      module: 'markdown',
      frameCapabilities: {},
      client: mock.port,
      target: {},
      globals: { markdownApi: () => ({}) },
    })
    expect(capabilities).toMatchObject({ autoSave: false, autoSaveToDisk: false, ai: false })
  })
})

describe('FRAME-RO-01: readOnly profile & Escape forwarder in installModuleBridge', () => {
  it('createCapabilityObject forces save/saveAs/saveCopy/edit/htmlVisualEdit off in readOnly profile while keeping print and exportPdf', async () => {
    const mock = createMockPort()
    const caps = createCapabilityObject(
      {
        save: false,
        saveAs: false,
        saveCopy: false,
        edit: false,
        htmlVisualEdit: false,
        print: false,
        exportPdf: false,
      },
      mock.port,
      (g) => ({
        save: g?.save === true,
        saveAs: g?.saveAs === true,
        saveCopy: g?.saveCopy === true,
        edit: g?.save === true,
        htmlVisualEdit: g?.save === true,
        print: g?.print === true,
        exportPdf: g?.exportPdf === true,
      }),
    )
    mock.init({
      profile: 'readOnly',
      capabilities: { save: true, saveAs: true, saveCopy: true, print: true, exportPdf: true },
    })
    await flush()
    expect(caps).toEqual({
      save: false,
      saveAs: false,
      saveCopy: false,
      edit: false,
      htmlVisualEdit: false,
      print: true,
      exportPdf: true,
    })

    // a locked-out tab (save:false + saveCopy:true) is NOT the readOnly profile: saveCopy survives
    const locked = createMockPort()
    const lockedCaps = createCapabilityObject({ saveCopy: false }, locked.port, (g) => ({
      saveCopy: g?.saveCopy === true,
    }))
    locked.init({ capabilities: { save: false, saveCopy: true } })
    await flush()
    expect(lockedCaps.saveCopy).toBe(true)
  })

  it('createCapabilityObject marks readOnlyProfile for the profile only, not for save:false alone (RFW2-3)', async () => {
    const defaults = { save: false, readOnlyProfile: false }
    const grants = (g: { save?: boolean } | undefined): Partial<typeof defaults> => ({
      save: g?.save === true,
    })

    const profile = createMockPort()
    const profileCaps = createCapabilityObject(defaults, profile.port, grants)
    profile.init({ profile: 'readOnly', capabilities: { save: true } })

    const viewer = createMockPort()
    const viewerCaps = createCapabilityObject(defaults, viewer.port, grants)
    viewer.init({ capabilities: {} })

    await flush()
    expect(profileCaps.readOnlyProfile).toBe(true)
    expect(viewerCaps).toEqual({ save: false, readOnlyProfile: false })
  })

  it('installModuleBridge forwards unhandled Escape on target to reportCloseRequested("escape") and skips [data-esc-local]', async () => {
    const mock = createMockPort()
    installModuleBridge({
      module: 'markdown',
      frameCapabilities: {},
      client: mock.port,
      target: window as unknown as Record<string, unknown>,
      globals: { markdownApi: () => ({}) },
    })

    const local = document.createElement('div')
    local.setAttribute('data-esc-local', '')
    const btn = document.createElement('button')
    local.appendChild(btn)
    document.body.appendChild(local)

    btn.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    )
    await new Promise((r) => setTimeout(r, 0))
    expect(mock.closeRequested).toEqual([])

    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    )
    await new Promise((r) => setTimeout(r, 0))
    expect(mock.closeRequested).toEqual(['escape'])
    local.remove()
  })
})

describe('host chrome (UNI-2918)', () => {
  it('saveChrome turns off only when the host draws the save chrome (unset reads as on)', async () => {
    const defaults = { save: false }
    const grants = (g: { save?: boolean } | undefined) => ({ save: g?.save === true })

    const taken = createMockPort()
    const takenCaps = createCapabilityObject(defaults, taken.port, grants)
    taken.init({ capabilities: { save: true }, chrome: { save: 'host' } })

    const old = createMockPort()
    const oldCaps = createCapabilityObject(defaults, old.port, grants)
    old.init({ capabilities: { save: true } })

    const other = createMockPort()
    const otherCaps = createCapabilityObject(defaults, other.port, grants)
    other.init({ capabilities: { save: true }, chrome: { discussion: 'host' } })

    await flush()
    expect(takenCaps).toEqual({ save: true, saveChrome: false })
    expect(oldCaps).toEqual({ save: true })
    expect(otherCaps).toEqual({ save: true })
  })

  it('each frame offers discussion with its Discussion panel, save and pages where it draws that chrome', () => {
    expect(frameHostChrome('docs', true)).toEqual(['discussion', 'save', 'pages'])
    expect(frameHostChrome('sheets', true)).toEqual(['discussion', 'save', 'pages'])
    expect(frameHostChrome('slides', false)).toEqual(['save', 'pages'])
    expect(frameHostChrome('markdown', true)).toEqual(['discussion'])
    expect(frameHostChrome('html', true)).toEqual(['discussion'])
    expect(frameHostChrome('pdf', false)).toEqual([])
  })
})

describe('page-only view (UNI-2923)', () => {
  const install = (mock: ReturnType<typeof createMockPort>) =>
    installModuleBridge({
      module: 'sheets',
      frameCapabilities: {},
      client: mock.port,
      target: {},
      globals: { sheetsApi: () => ({}) },
    })

  afterEach(() => document.documentElement.classList.remove('uw-pages-only'))

  it("marks the page with uw-pages-only only for chrome.pages 'only'", async () => {
    const taken = createMockPort()
    install(taken)
    taken.init({ capabilities: { save: true }, chrome: { pages: 'only' }, profile: 'readOnly' })
    await flush()
    expect(document.documentElement.classList.contains('uw-pages-only')).toBe(true)
  })

  it('an old host (no chrome.pages) leaves the page as it was', async () => {
    const old = createMockPort()
    install(old)
    old.init({ capabilities: { save: true }, chrome: { save: 'host' } })
    await flush()
    expect(document.documentElement.classList.contains('uw-pages-only')).toBe(false)
  })
})

describe('page-only view turns AI off (UNI-2923)', () => {
  it("ai, uniworkAi and the cloud tools are off for chrome.pages 'only', whatever the grants", async () => {
    const AI = { uniworkAi: true, webSearch: true, imageSearch: true, imageGeneration: true }
    const none = {
      ai: false,
      uniworkAi: false,
      webSearch: false,
      imageSearch: false,
      imageGeneration: false,
    }
    const grants = (g: Record<string, boolean | undefined> | undefined) => ({
      ai: g?.uniworkAi === true,
      uniworkAi: g?.uniworkAi === true,
      webSearch: g?.webSearch === true,
      imageSearch: g?.imageSearch === true,
      imageGeneration: g?.imageGeneration === true,
    })

    const pages = createMockPort()
    const pagesCaps = createCapabilityObject(none, pages.port, grants)
    pages.init({ capabilities: AI, chrome: { pages: 'only' }, profile: 'readOnly' })

    const old = createMockPort()
    const oldCaps = createCapabilityObject(none, old.port, grants)
    old.init({ capabilities: AI, profile: 'readOnly' })

    await flush()
    const off = {
      ai: false,
      uniworkAi: false,
      webSearch: false,
      imageSearch: false,
      imageGeneration: false,
    }
    expect(pagesCaps).toMatchObject(off)
    expect(oldCaps).toMatchObject({ ai: true, uniworkAi: true, webSearch: true })
  })
})
