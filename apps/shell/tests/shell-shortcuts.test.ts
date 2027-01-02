import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  SHORTCUT_NOTES,
  SHORTCUT_TABLES,
  findShortcut,
  type ShortcutPlatform,
} from '@genoffice/shortcuts'

import {
  devToolsAccelerator,
  editMenuAccelerators,
  fileMenuAccelerators,
  fullScreenAccelerator,
  interfaceScaleAccelerators,
  interfaceScaleAliasAccelerators,
  matchShellKey,
  menuAccelerator,
  shortcutPlatform,
  type ShellKeyContext,
  type ShellKeyInput,
} from '../src/main/shell-shortcuts'

const WIN: ShortcutPlatform = 'win'
const MAC: ShortcutPlatform = 'mac'

function input(over: Partial<ShellKeyInput> = {}): ShellKeyInput {
  return {
    type: 'keyDown',
    key: 'w',
    code: 'KeyW',
    control: false,
    alt: false,
    shift: false,
    meta: false,
    ...over,
  }
}

function ctx(over: Partial<ShellKeyContext> = {}): ShellKeyContext {
  return { platform: WIN, devTools: true, activeKind: 'pdf', ...over }
}

describe('shortcutPlatform', () => {
  it('maps macOS to mac and everything else to win', () => {
    expect(shortcutPlatform('darwin')).toBe('mac')
    expect(shortcutPlatform('win32')).toBe('win')
    expect(shortcutPlatform('linux')).toBe('win')
  })
})

describe('shell menu accelerators come from the tables', () => {
  it('Home: New, Open and Close', () => {
    expect(fileMenuAccelerators('home', WIN)).toEqual({
      new: 'CmdOrCtrl+N',
      open: 'CmdOrCtrl+O',
      close: 'CmdOrCtrl+W',
    })
    expect(fileMenuAccelerators('home', MAC)).toEqual(fileMenuAccelerators('home', WIN))
  })

  it('PDF keeps Ctrl+Shift+S for Save As (the table row decides, F12 stays with Docs)', () => {
    expect(fileMenuAccelerators('pdf', WIN)).toEqual({
      new: 'CmdOrCtrl+N',
      open: 'CmdOrCtrl+O',
      save: 'CmdOrCtrl+S',
      saveAs: 'CmdOrCtrl+Shift+S',
      print: 'CmdOrCtrl+P',
      close: 'CmdOrCtrl+W',
    })
  })

  it.each(['markdown', 'html'] as const)(
    '%s: Save As is F12 on Windows, Shift+Cmd+S on Mac',
    (kind) => {
      expect(fileMenuAccelerators(kind, WIN)).toMatchObject({
        open: 'CmdOrCtrl+O',
        save: 'CmdOrCtrl+S',
        saveAs: 'F12',
        print: 'CmdOrCtrl+P',
        close: 'CmdOrCtrl+W',
      })
      expect(fileMenuAccelerators(kind, MAC).saveAs).toBe('Shift+Command+S')
    },
  )

  it('every File menu row exists in its table', () => {
    for (const kind of ['home', 'pdf', 'markdown', 'html'] as const) {
      for (const platform of [WIN, MAC]) {
        expect(Object.keys(fileMenuAccelerators(kind, platform)).length).toBeGreaterThan(2)
      }
    }
  })

  it('no module menu keeps Back to Home on Ctrl+Shift+H (Word Hide, Excel Mac Replace)', () => {
    for (const kind of ['home', 'pdf', 'markdown', 'html'] as const) {
      expect(Object.values(fileMenuAccelerators(kind, WIN))).not.toContain('Shift+CmdOrCtrl+H')
    }
    const source = readFileSync(new URL('../src/main/index.ts', import.meta.url), 'utf8')
    expect(source).not.toMatch(/Shift\+CmdOrCtrl\+H/)
  })

  it('Redo is Ctrl+Y on Windows (CmdOrCtrl+Y, the macOS menu keeps its role)', () => {
    expect(editMenuAccelerators(WIN)).toEqual({ undo: 'CmdOrCtrl+Z', redo: 'CmdOrCtrl+Y' })
    expect(editMenuAccelerators(MAC).undo).toBe('CmdOrCtrl+Z')
  })

  it('the interface scale follows the zoom keys, not the AltGr-prone Ctrl+Alt chords', () => {
    expect(interfaceScaleAccelerators(WIN)).toEqual({
      zoomIn: 'CmdOrCtrl+=',
      zoomOut: 'CmdOrCtrl+-',
      zoomReset: 'CmdOrCtrl+0',
    })
  })

  it('Full screen is F11 on Windows and Ctrl+Cmd+F on macOS', () => {
    expect(fullScreenAccelerator(WIN)).toBe('F11')
    expect(fullScreenAccelerator(MAC)).toBe('Ctrl+Command+F')
  })

  it('Developer tools: Ctrl+Shift+I / Alt+Cmd+I', () => {
    expect(devToolsAccelerator(WIN)).toBe('Ctrl+Shift+I')
    expect(devToolsAccelerator(MAC)).toBe('Alt+Command+I')
  })

  it('an unknown row has no accelerator', () => {
    expect(menuAccelerator('common', 'common-does-not-exist', WIN)).toBeUndefined()
  })

  it('index.ts writes no accelerator literal in the shell-built menus', () => {
    const source = readFileSync(new URL('../src/main/index.ts', import.meta.url), 'utf8')
    const start = source.indexOf('function buildHomeMenu')
    const end = source.indexOf('Save As for pdf tabs')
    expect(start).toBeGreaterThan(0)
    expect(end).toBeGreaterThan(start)
    expect(source.slice(start, end)).not.toMatch(/accelerator:\s*'/)
  })
})

describe('File > Close in a page', () => {
  it('closes the page, not the window it is a tab of', () => {
    const source = readFileSync(new URL('../src/main/index.ts', import.meta.url), 'utf8')
    expect(source).toMatch(/case 'note':\s+buildHomeMenu\(\{ page: true \}\)/)
    const home = source.slice(source.indexOf('function buildHomeMenu'))
    expect(home.slice(0, home.indexOf('settingsMenuItem(labels),\n      ]'))).toMatch(
      /page\s+\? \{ label: tm\('menuClose'\), \.\.\.acc\(a\.close\), click: \(\) => closeFocusedEditor\(\) \}/,
    )
  })
})

describe('Close tab (common-07)', () => {
  it('Ctrl+W on Windows, Cmd+W on macOS', () => {
    expect(matchShellKey(input({ control: true }), ctx())).toEqual({ command: 'close-tab' })
    expect(matchShellKey(input({ meta: true }), ctx({ platform: MAC }))).toEqual({
      command: 'close-tab',
    })
  })

  it('the other platform’s modifier does not close', () => {
    expect(matchShellKey(input({ meta: true }), ctx())).toBeNull()
    expect(matchShellKey(input({ control: true }), ctx({ platform: MAC }))).toBeNull()
  })

  it('works under a non-Latin layout through the physical key', () => {
    expect(matchShellKey(input({ key: 'ц', control: true }), ctx())).toEqual({
      command: 'close-tab',
    })
  })

  it('ignores extra modifiers, repeat, key-up and composition', () => {
    for (const over of [
      { control: true, shift: true },
      { control: true, alt: true },
      { control: true, isAutoRepeat: true },
      { control: true, type: 'keyUp' },
      { control: true, isComposing: true },
      { control: true, key: 'q', code: 'KeyQ' },
    ]) {
      expect(matchShellKey(input(over), ctx())).toBeNull()
    }
  })
})

describe('Next / previous tab (shell-22, shell-23) and Ctrl+F4', () => {
  const tab = (over: Partial<ShellKeyInput> = {}) => input({ key: 'Tab', code: 'Tab', ...over })
  const next = { command: 'adjacent-tab', step: 1 }
  const previous = { command: 'adjacent-tab', step: -1 }

  it('is Ctrl+Tab / Ctrl+Shift+Tab on Windows, and Ctrl+F4 closes', () => {
    expect(matchShellKey(tab({ control: true }), ctx())).toEqual(next)
    expect(matchShellKey(tab({ control: true, shift: true }), ctx())).toEqual(previous)
    const f4 = { key: 'F4', code: 'F4' }
    expect(matchShellKey(input({ ...f4, control: true }), ctx())).toEqual({ command: 'close-tab' })
    expect(matchShellKey(input({ ...f4, alt: true }), ctx())).toBeNull()
  })

  it('is Shift+Cmd+] / [ on macOS, where Ctrl+Tab stays with the document', () => {
    const mac = ctx({ platform: MAC })
    const held = { meta: true, shift: true }
    expect(matchShellKey(input({ ...held, key: '}', code: 'BracketRight' }), mac)).toEqual(next)
    expect(matchShellKey(input({ ...held, key: '{', code: 'BracketLeft' }), mac)).toEqual(previous)
    // without Shift: the font size keys
    expect(matchShellKey(input({ meta: true, key: ']', code: 'BracketRight' }), mac)).toBeNull()
    expect(matchShellKey(tab({ control: true }), mac)).toBeNull()
  })

  it('leaves Ctrl+Shift+Tab to Slides (PowerPoint: outline and thumbnails)', () => {
    const slides = ctx({ activeKind: 'slides' })
    expect(matchShellKey(tab({ control: true, shift: true }), slides)).toBeNull()
    expect(matchShellKey(tab({ control: true }), slides)).toEqual(next)
  })

  it('ignores key-up, Alt and the Windows key', () => {
    for (const over of [{ type: 'keyUp' }, { alt: true }, { meta: true }]) {
      expect(matchShellKey(tab({ control: true, ...over }), ctx())).toBeNull()
    }
  })
})

describe('Region cycling (common-09)', () => {
  it('F6 goes forward and Shift+F6 backward', () => {
    expect(matchShellKey(input({ key: 'F6', code: 'F6' }), ctx())).toEqual({
      command: 'cycle-region',
      backwards: false,
    })
    expect(matchShellKey(input({ key: 'F6', code: 'F6', shift: true }), ctx())).toEqual({
      command: 'cycle-region',
      backwards: true,
    })
  })

  it('works on macOS and ignores a held key (a repeat would flip focus back and forth)', () => {
    expect(matchShellKey(input({ key: 'F6', code: 'F6' }), ctx({ platform: MAC }))).toEqual({
      command: 'cycle-region',
      backwards: false,
    })
    for (const platform of [WIN, MAC]) {
      expect(
        matchShellKey(input({ key: 'F6', code: 'F6', isAutoRepeat: true }), ctx({ platform })),
      ).toBeNull()
    }
  })

  it('Ctrl+F6 is not the shell’s key', () => {
    expect(matchShellKey(input({ key: 'F6', code: 'F6', control: true }), ctx())).toBeNull()
  })
})

describe('Developer tools (common-21)', () => {
  const f12 = input({ key: 'F12', code: 'F12' })

  it('F12 opens them on a tab whose module does not bind F12', () => {
    expect(matchShellKey(f12, ctx({ activeKind: 'pdf' }))).toEqual({ command: 'toggle-devtools' })
    expect(matchShellKey(f12, ctx({ activeKind: 'home' }))).toEqual({ command: 'toggle-devtools' })
  })

  it('F12 stays Save As in the modules that bind it (Sheets, Docs, HTML, Markdown)', () => {
    for (const kind of ['sheets', 'docs', 'html', 'markdown'] as const) {
      expect(matchShellKey(f12, ctx({ activeKind: kind }))).toBeNull()
    }
    // data-driven: whichever module table binds F12 keeps it
    for (const kind of ['docs', 'slides', 'pdf'] as const) {
      const owns = SHORTCUT_TABLES[kind].some(
        (a) => a.context === undefined && a.win.includes('F12'),
      )
      expect(matchShellKey(f12, ctx({ activeKind: kind }))).toEqual(
        owns ? null : { command: 'toggle-devtools' },
      )
    }
  })

  it('never in a packaged build', () => {
    expect(matchShellKey(f12, ctx({ devTools: false }))).toBeNull()
  })

  it('Ctrl+Shift+I is the menu item’s, not a key the shell takes twice', () => {
    expect(
      matchShellKey(input({ key: 'I', code: 'KeyI', control: true, shift: true }), ctx()),
    ).toBeNull()
  })

  it('has no F12 on macOS', () => {
    expect(matchShellKey(f12, ctx({ platform: MAC }))).toBeNull()
  })
})

describe('the rows the shell reads', () => {
  it.each([
    ['common', 'common-01'],
    ['common', 'common-03'],
    ['common', 'common-07'],
    ['common', 'common-09'],
    ['common', 'common-16'],
    ['common', 'common-17'],
    ['common', 'common-18'],
    ['common', 'common-20'],
    ['common', 'common-21'],
    ['shell', 'shell-04'],
    ['shell', 'shell-05'],
  ] as const)('%s %s exists', (scope, id) => {
    expect(findShortcut(scope, id)).toBeDefined()
  })
})

describe('zoom aliases and web keys of the common rows', () => {
  it.each([
    [
      'common-16',
      ['Ctrl+Equal', 'Ctrl+Shift+Equal', 'Ctrl+NumpadAdd'],
      ['Cmd+Equal', 'Shift+Cmd+Equal', 'Cmd+NumpadAdd'],
    ],
    ['common-17', ['Ctrl+Minus', 'Ctrl+NumpadSubtract'], ['Cmd+Minus', 'Cmd+NumpadSubtract']],
    ['common-18', ['Ctrl+0', 'Ctrl+Numpad0'], ['Cmd+0', 'Cmd+Numpad0']],
  ] as const)('%s keeps the main chord first and adds the aliases', (id, win, mac) => {
    const row = findShortcut('common', id)
    expect(row?.win).toEqual(win)
    expect(row?.mac).toEqual(mac)
  })

  it('the alias chords of the scale rows are hidden-item accelerators (RS-delta-core M2)', () => {
    expect(interfaceScaleAliasAccelerators(WIN)).toEqual({
      zoomIn: ['Ctrl+Shift+=', 'Ctrl+numadd'],
      zoomOut: ['Ctrl+numsub'],
      zoomReset: ['Ctrl+num0'],
    })
    expect(interfaceScaleAliasAccelerators(MAC)).toEqual({
      zoomIn: ['Shift+Command+=', 'Command+numadd'],
      zoomOut: ['Command+numsub'],
      zoomReset: ['Command+num0'],
    })
  })

  it('New and Close have no web chord, no temporary Alt+Shift stand-in, and say why', () => {
    for (const id of ['common-01', 'common-07']) {
      const row = findShortcut('common', id)
      expect(row?.web).toEqual({ win: [], mac: [] })
      expect(row?.webAlt).toBeUndefined()
      expect(SHORTCUT_NOTES.common.some((note) => note.id === id && note.part === 'web')).toBe(true)
    }
  })
})
