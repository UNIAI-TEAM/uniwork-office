/**
 * UNI-3062: while a change is being made the person may look and nothing else. The list names what
 * may run, so this walks every command id the ribbon, the menus and the grid can send, and asks
 * that each is on the list or refused.
 */
import { CommandType, CustomCommandExecutionError, ICommandService, Univer } from '@univerjs/core'
import type { ICommand } from '@univerjs/core'
import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { t } from '../src/renderer/i18n/locale'
import {
  asBegun,
  installLookOnlyGate,
  LOOK_ONLY,
  looksOnly,
  refusedWhileChanging,
} from '../src/renderer/look-only'
import { handleRibbonCommand, type RibbonCommandContext } from '../src/renderer/ribbon-actions'
import { inBatchTurn } from '../src/renderer/undo-batch'
import { journalSuppression, type UniverRuntime } from '../src/renderer/univer-state'

const RENDERER = join(__dirname, '../src/renderer')

/** every id written out in the app: what it sends, and what its dispatchers answer to */
function writtenIds(): { ribbon: Set<string>; grid: Set<string> } {
  const ribbon = new Set<string>()
  const grid = new Set<string>()
  const files = (readdirSync(RENDERER, { recursive: true }) as string[]).filter(
    (file) => /\.tsx?$/.test(file) && !/(^|[\\/])(i18n|ai)[\\/]/.test(file),
  )
  for (const file of files) {
    const source = readFileSync(join(RENDERER, file), 'utf8')
    // an argument filled in at run time stands as `1`
    for (const [, id] of source.matchAll(
      /(?:onCommand|dispatchCommand(?:Ref\.current)?|ribbonCommandRef\.current|\bcommand)\(\s*['`]([^'`]+)['`]/g,
    ))
      ribbon.add(id!.replace(/\$\{[^`]*\}/g, '1'))
    for (const [, id] of source.matchAll(/command(?: ===|:) '([^']+)'/g)) ribbon.add(id!)
    for (const [, id] of source.matchAll(/command\.startsWith\('([^']+)'\)/g)) ribbon.add(`${id}1`)
    if (/^(ribbon-actions|threaded-comment-actions|cell-context-menu)\.ts$/.test(file))
      for (const [, id] of source.matchAll(/(?:case |, )'([a-z][a-z-]*(?::[a-z-]+)*)'/g))
        ribbon.add(id!)
    for (const [, id] of source.matchAll(
      /'((?:genoffice|sheets?|univer|ui|doc)\.[\w.-]*(?:command|operation|ctx|open)[\w.-]*)'/g,
    ))
      grid.add(id!)
  }
  return { ribbon, grid }
}

/** the commands and operations of every Univer package the editor loads, menus and keys included */
function univerIds(): Map<string, CommandType> {
  const ids = new Map<string, CommandType>()
  const scope = join(createRequire(__filename).resolve('@univerjs/core'), '../../../..')
  for (const name of readdirSync(scope)) {
    let source: string
    try {
      source = readFileSync(join(scope, name, 'lib/es/index.js'), 'utf8')
    } catch {
      continue
    }
    for (const [, body] of source.matchAll(/^(?:const|var|let) \w+ = \{\n([\s\S]*?)^\};/gm)) {
      const id = /^\tid: "([^"]+)"/m.exec(body!)?.[1]
      const type = /^\ttype: CommandType\.(COMMAND|OPERATION)\b/m.exec(body!)?.[1]
      if (id && type) ids.set(id, CommandType[type as 'COMMAND' | 'OPERATION'])
    }
  }
  return ids
}

/** a change that waits, as an apply does while cells load */
function waitingChange(): () => Promise<void> {
  let release = (): void => {}
  const done = inBatchTurn(() => new Promise<void>((resolve) => (release = resolve)))
  return async () => {
    // the turn starts a microtask after it was asked for
    await Promise.resolve()
    release()
    await done
  }
}

describe('a change is being made', () => {
  let finish = async (): Promise<void> => {}
  const begin = async (): Promise<void> => {
    finish = waitingChange()
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  afterEach(() => finish())

  it('every ribbon and menu command looks only or is refused, with the line and nothing else', async () => {
    const { ribbon } = writtenIds()
    for (const known of [
      'format-as-table',
      'format-as-table:1',
      'row-height:1',
      'autofit-col-width',
      'bold',
      'undo',
      'table-resize:1',
      'page-layout:1',
      'visual:1',
      'calculate-now',
      'paste-special:value',
    ])
      expect(ribbon, known).toContain(known)
    expect(ribbon.size).toBeGreaterThan(200)
    await begin()
    for (const id of ribbon) {
      if (looksOnly(id)) continue
      const sayRefused = vi.fn()
      // anything else the dispatcher asks of the app is a way past the check
      const ctx = new Proxy({ sayRefused } as unknown as RibbonCommandContext, {
        get(target, key) {
          if (key !== 'sayRefused') throw new Error(`${id} reached ctx.${String(key)}`)
          return target.sayRefused
        },
      })
      handleRibbonCommand(ctx, id)
      expect(sayRefused.mock.calls, id).toEqual([[t('appChangeRunning')]])
    }
  })

  it('every command of the grid, its menus and its keys looks only or is refused', async () => {
    const univer = new Univer()
    const runtime = { univer } as unknown as UniverRuntime
    const commands = univer.__getInjector().get(ICommandService)
    const ids = univerIds()
    for (const id of writtenIds().grid) if (!ids.has(id)) ids.set(id, CommandType.COMMAND)
    for (const known of [
      'sheet.command.delta-row-height',
      'sheet.command.auto-fill',
      'sheet.command.paste',
      'sheet.operation.set-cell-edit-visible',
      'sheet.command.set-range-values',
      'genoffice.command.hide-selected-rows',
      'genoffice.ctx.filter-by',
    ])
      expect([...ids.keys()], known).toContain(known)
    expect(ids.size).toBeGreaterThan(350)
    // what an id does is not the question here: it must not get as far as doing it
    const ran: string[] = []
    for (const [id, type] of ids) {
      const stub: ICommand = { id, type, handler: () => ran.push(id) > 0 }
      if (!commands.hasCommand(id)) commands.registerCommand(stub)
    }
    const line = vi.fn()
    installLookOnlyGate(runtime, line)
    const passed: string[] = []
    commands.beforeCommandExecuted(({ id }) => {
      passed.push(id)
      throw new CustomCommandExecutionError('seen')
    })

    await begin()
    const sent = [...ids.keys(), 'univer.command.undo', 'univer.command.redo']
    for (const id of sent) {
      expect(await commands.executeCommand(id, {}), id).toBe(false)
      expect(commands.syncExecuteCommand(id, {}), id).toBe(false)
    }
    expect(ran).toEqual([])
    expect(passed.filter((id) => !LOOK_ONLY.has(id))).toEqual([])
    expect(line).toHaveBeenCalledTimes(sent.length * 2 - passed.length)
    expect(new Set(line.mock.calls.flat())).toEqual(new Set([t('appChangeRunning')]))
    univer.dispose()
  })

  it('the list holds no command that is known to write', async () => {
    const { commandGuardKind } = await import('../src/renderer/sheet-protection')
    const { isViewOnlyBlocked } = await import('../src/renderer/view-only-guard')
    const guarded = [...LOOK_ONLY].filter((id) => commandGuardKind(id) || isViewOnlyBlocked(id))
    // a filter's panel is opened to look; setting it is refused
    expect(guarded).toEqual(['sheet.operation.open-filter-panel'])
  })

  it('an open cell editor may be left with Esc, and keeps its entry otherwise', () => {
    const editor = 'sheet.operation.set-cell-edit-visible'
    expect(looksOnly(editor, { visible: false, keycode: 27 })).toBe(true)
    expect(looksOnly(editor, { visible: false, keycode: 13 })).toBe(false)
    expect(looksOnly(editor, { visible: false })).toBe(false)
    expect(looksOnly(editor, { visible: true, keycode: 27 })).toBe(false)
  })

  it('lets the loader, a begun action and mutations through, and everything once it is over', async () => {
    const univer = new Univer()
    const runtime = { univer } as unknown as UniverRuntime
    const commands = univer.__getInjector().get(ICommandService)
    const ran = vi.fn(() => true)
    commands.registerCommand({ id: 'test.write', type: CommandType.COMMAND, handler: ran })
    commands.registerCommand({ id: 'test.mutation', type: CommandType.MUTATION, handler: ran })
    const line = vi.fn()
    installLookOnlyGate(runtime, line)
    await begin()
    expect(commands.syncExecuteCommand('test.write')).toBe(false)
    expect(line).toHaveBeenCalledOnce()
    expect(ran).not.toHaveBeenCalled()

    journalSuppression.active = true
    expect(commands.syncExecuteCommand('test.write')).toBe(true)
    journalSuppression.active = false
    expect(asBegun(() => commands.syncExecuteCommand('test.write'))).toBe(true)
    expect(commands.syncExecuteCommand('test.mutation')).toBe(true)
    expect(commands.syncExecuteCommand('test.write')).toBe(false)

    await finish()
    expect(commands.syncExecuteCommand('test.write')).toBe(true)
    expect(refusedWhileChanging('bold', line)).toBe(false)
    expect(line).toHaveBeenCalledTimes(2)
    univer.dispose()
  })
})
