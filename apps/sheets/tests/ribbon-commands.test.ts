import { describe, expect, it } from 'vitest'

import { CellValueType, EDITOR_ACTIVATED, HorizontalAlign, covertCellValue } from '@univerjs/core'

import {
  handleRibbonCommand,
  parseStyleCommand,
  type RibbonCommandContext,
} from '../src/renderer/ribbon-actions'
import { inBatchTurn } from '../src/renderer/undo-batch'
import { t } from '../src/renderer/i18n/locale'

describe('redo-or-repeat', () => {
  it('redoes before considering repeat and keeps plain redo independent of the repeat stack', () => {
    for (const hasRedo of [true, false]) {
      const calls: string[] = []
      const runtime = {
        univer: {
          __getInjector: () => ({
            get: () => ({ pitchTopRedoElement: () => (hasRedo ? {} : null) }),
          }),
        },
        univerAPI: {
          redo: () => {
            calls.push('redo')
          },
          executeCommand: (id: string) => {
            calls.push(id)
          },
        },
      }
      const ctx = { univerRef: { current: runtime } } as unknown as RibbonCommandContext
      handleRibbonCommand(ctx, 'redo-or-repeat')
      expect(calls).toEqual([hasRedo ? 'redo' : 'sheet.command.repeat-last-action'])
      calls.length = 0
      handleRibbonCommand(ctx, 'redo')
      expect(calls).toEqual(['redo'])
    }
  })
})

describe('copy-above uses the active cell and guarded facade writes', () => {
  it('copies formulas verbatim and preserves literal cached values', () => {
    const literal = (v: string | number | boolean, t: CellValueType) => ({
      v,
      t,
      f: null,
      si: null,
      p: null,
    })
    for (const [source, command, expected] of [
      [{ f: '=SUM(A1:B2)', v: 3 }, 'copy-above:formula', { f: '=SUM(A1:B2)' }],
      [{ f: '=1-1', v: 0 }, 'copy-above:value', literal(0, CellValueType.NUMBER)],
      [{ v: false }, 'copy-above:value', literal(false, CellValueType.BOOLEAN)],
      [
        { v: '=Status', t: CellValueType.STRING },
        'copy-above:value',
        literal('=Status', CellValueType.STRING),
      ],
      [{ v: '00123' }, 'copy-above:formula', literal('00123', CellValueType.STRING)],
      [{ v: '' }, 'copy-above:value', literal('', CellValueType.STRING)],
    ] as const) {
      const writes: unknown[] = []
      const sheet = {
        getSelection: () => ({ getCurrentCell: () => ({ actualRow: 3, actualColumn: 2 }) }),
        getRange: (row: number, column: number) => {
          expect(column).toBe(2)
          return {
            getCellData: () => {
              expect(row).toBe(2)
              return source
            },
            setValue: (value: unknown) => {
              expect(row).toBe(3)
              writes.push(covertCellValue(value as Parameters<typeof covertCellValue>[0]))
            },
          }
        },
      }
      const range = { getRow: () => 0, getColumn: () => 0, getCellStyleData: () => ({}) }
      const ctx = {
        univerRef: {
          current: {
            univerAPI: {
              getActiveWorkbook: () => ({
                getActiveSheet: () => sheet,
                getActiveRange: () => range,
              }),
            },
          },
        },
        setMessage: () => {},
      } as unknown as RibbonCommandContext
      handleRibbonCommand(ctx, command)
      expect(writes).toEqual([expected])
    }
  })
})

describe('parseStyleCommand', () => {
  it('splits plain name:argument commands', () => {
    expect(parseStyleCommand('fill:#00aa55')).toEqual({
      name: 'fill',
      argument: '#00aa55',
      extra: '',
    })
    expect(parseStyleCommand('align:right')).toEqual({
      name: 'align',
      argument: 'right',
      extra: '',
    })
  })

  it('handles commands without an argument', () => {
    expect(parseStyleCommand('bold')).toEqual({ name: 'bold', argument: '', extra: '' })
  })

  it('keeps colons inside number-format patterns intact', () => {
    expect(parseStyleCommand('format:h:mm:ss AM/PM')).toEqual({
      name: 'format',
      argument: 'h:mm:ss AM/PM',
      extra: '',
    })
    expect(parseStyleCommand('format:hh:mm:ss')).toEqual({
      name: 'format',
      argument: 'hh:mm:ss',
      extra: '',
    })
  })

  it('still splits the extra segment for three-part commands', () => {
    expect(parseStyleCommand('border:all:#112233')).toEqual({
      name: 'border',
      argument: 'all',
      extra: '#112233',
    })
    expect(parseStyleCommand('cellprot:locked-on:hidden-off')).toEqual({
      name: 'cellprot',
      argument: 'locked-on',
      extra: 'hidden-off',
    })
    expect(parseStyleCommand('cellprot:locked-on:')).toEqual({
      name: 'cellprot',
      argument: 'locked-on',
      extra: '',
    })
    expect(parseStyleCommand('sort-custom:1:2a,3d')).toEqual({
      name: 'sort-custom',
      argument: '1',
      extra: '2a,3d',
    })
  })
})

/// Mirrors transformFacadeHorizontalAlignment in @univerjs/sheets' facade:
/// only these three values are accepted, and 'normal' means RIGHT — anything
/// else (such as a raw 'right') hits the throwing default branch.
function facadeHorizontalAlignment(value: string): HorizontalAlign {
  switch (value) {
    case 'left':
      return HorizontalAlign.LEFT
    case 'center':
      return HorizontalAlign.CENTER
    case 'normal':
      return HorizontalAlign.RIGHT
    default:
      throw new Error(`Invalid horizontal alignment: ${value}`)
  }
}

interface DispatchHarness {
  ctx: RibbonCommandContext
  model: { ht?: HorizontalAlign; numberFormat?: string }
  messages: string[]
}

function makeDispatchHarness(): DispatchHarness {
  const model: DispatchHarness['model'] = {}
  const messages: string[] = []
  const range = {
    getCellStyleData: () => ({}),
    setHorizontalAlignment: (value: string) => {
      model.ht = facadeHorizontalAlignment(value)
    },
    setNumberFormat: (pattern: string) => {
      model.numberFormat = pattern
    },
  }
  const workbook = {
    getActiveSheet: () => undefined,
    getActiveRange: () => range,
  }
  const ctx = {
    univerRef: { current: { univerAPI: { getActiveWorkbook: () => workbook } } },
    setMessage: (message: string) => {
      messages.push(message)
    },
  } as unknown as RibbonCommandContext
  return { ctx, model, messages }
}

describe('handleRibbonCommand alignment', () => {
  it.each([
    ['align:left', HorizontalAlign.LEFT],
    ['align:center', HorizontalAlign.CENTER],
    ['align:right', HorizontalAlign.RIGHT],
  ])('%s lands in the model', (command, expected) => {
    const { ctx, model, messages } = makeDispatchHarness()
    handleRibbonCommand(ctx, command)
    expect(model.ht).toBe(expected)
    // The dispatcher reports the applied-style message, not a caught error.
    expect(messages).toHaveLength(1)
    expect(messages[0]).not.toMatch(/Invalid horizontal alignment/)
  })
})

describe('handleRibbonCommand number format', () => {
  it('passes patterns containing colons through unclipped', () => {
    const { ctx, model } = makeDispatchHarness()
    handleRibbonCommand(ctx, 'format:h:mm:ss AM/PM')
    expect(model.numberFormat).toBe('h:mm:ss AM/PM')
  })
})

describe('use-in-formula cell guard', () => {
  function makeUseInFormulaHarness(cell: { formula?: string; value?: unknown }) {
    const messages: string[] = []
    const writes: unknown[] = []
    const cellRange = {
      getFormula: () => cell.formula ?? '',
      getValue: () => (cell.value === undefined ? null : cell.value),
      setValue: (value: unknown) => {
        writes.push(value)
      },
    }
    const active = { getRow: () => 0, getColumn: () => 0 }
    const worksheet = { getRange: () => cellRange }
    const workbook = { getActiveSheet: () => worksheet, getActiveRange: () => active }
    const runtime = { univerAPI: { getActiveWorkbook: () => workbook } }
    const setMessage = (message: string) => {
      messages.push(message)
    }
    const ctx = {
      univerRef: { current: runtime },
      setMessage,
      dataToolsContext: () => ({ univerRef: { current: runtime }, setMessage }),
    } as unknown as RibbonCommandContext
    return { ctx, writes, messages }
  }

  it('refuses to overwrite a cell holding a formula', () => {
    const { ctx, writes, messages } = makeUseInFormulaHarness({
      formula: '=SUM(A1:A3)*Rate',
      value: 42,
    })
    handleRibbonCommand(ctx, 'use-in-formula:Revenue')
    expect(writes).toHaveLength(0)
    expect(messages).toHaveLength(1)
  })

  it('refuses to overwrite a header label', () => {
    const { ctx, writes } = makeUseInFormulaHarness({ value: '销售额' })
    handleRibbonCommand(ctx, 'use-in-formula:销售额')
    expect(writes).toHaveLength(0)
  })

  it('writes the name into an empty cell', () => {
    const { ctx, writes } = makeUseInFormulaHarness({})
    handleRibbonCommand(ctx, 'use-in-formula:Revenue')
    expect(writes).toEqual([{ f: '=Revenue' }])
  })
})

describe('in-cell editor inline formatting', () => {
  function makeEditorHarness(editing: boolean) {
    const cellWrites: Record<string, unknown[]> = {
      fontColor: [],
      fontWeight: [],
      fontFamily: [],
      fontSize: [],
    }
    const inlineCommands: Array<{ id: string; params: unknown }> = []
    const range = {
      getCellStyleData: () => ({}),
      getFontSize: () => 11,
      setFontColor: (value: unknown) => cellWrites.fontColor!.push(value),
      setFontWeight: (value: unknown) => cellWrites.fontWeight!.push(value),
      setFontFamily: (value: unknown) => cellWrites.fontFamily!.push(value),
      setFontSize: (value: unknown) => cellWrites.fontSize!.push(value),
    }
    const workbook = {
      getActiveSheet: () => undefined,
      getActiveRange: () => range,
    }
    const contextService = {
      getContextValue: (key: string) => editing && key === EDITOR_ACTIVATED,
    }
    const runtime = {
      univerAPI: {
        getActiveWorkbook: () => workbook,
        executeCommand: (id: string, params?: unknown) => {
          inlineCommands.push({ id, params })
          return Promise.resolve(true)
        },
      },
      univer: { __getInjector: () => ({ get: () => contextService }) },
    }
    const ctx = {
      univerRef: { current: runtime },
      setMessage: () => {},
    } as unknown as RibbonCommandContext
    return { ctx, cellWrites, inlineCommands }
  }

  it('font color goes to the run-level inline command while editing', () => {
    const { ctx, cellWrites, inlineCommands } = makeEditorHarness(true)
    handleRibbonCommand(ctx, 'font-color:#C00000')
    expect(cellWrites.fontColor).toHaveLength(0)
    expect(inlineCommands).toEqual([
      { id: 'doc.command.set-inline-format-text-color', params: { value: '#C00000' } },
    ])
  })

  it('font color "auto" clears the run color while editing', () => {
    const { ctx, inlineCommands } = makeEditorHarness(true)
    handleRibbonCommand(ctx, 'font-color:auto')
    expect(inlineCommands).toEqual([
      { id: 'doc.command.set-inline-format-text-color', params: { value: null } },
    ])
  })

  it('font color still styles the whole cell when not editing', () => {
    const { ctx, cellWrites, inlineCommands } = makeEditorHarness(false)
    handleRibbonCommand(ctx, 'font-color:#C00000')
    expect(inlineCommands).toHaveLength(0)
    expect(cellWrites.fontColor).toEqual(['#C00000'])
  })

  it('bold toggle routes inline while editing, absolute :on stays cell-wide', () => {
    const { ctx, cellWrites, inlineCommands } = makeEditorHarness(true)
    handleRibbonCommand(ctx, 'bold')
    expect(inlineCommands).toEqual([
      { id: 'doc.command.set-inline-format-bold', params: undefined },
    ])
    expect(cellWrites.fontWeight).toHaveLength(0)
    handleRibbonCommand(ctx, 'bold:on')
    expect(cellWrites.fontWeight).toEqual(['bold'])
  })

  it('font family and size route inline with their values while editing', () => {
    const { ctx, cellWrites, inlineCommands } = makeEditorHarness(true)
    handleRibbonCommand(ctx, 'font-family:Arial')
    handleRibbonCommand(ctx, 'font-size:14')
    expect(inlineCommands).toEqual([
      { id: 'doc.command.set-inline-format-font-family', params: { value: 'Arial' } },
      { id: 'doc.command.set-inline-format-fontsize', params: { value: 14 } },
    ])
    expect(cellWrites.fontFamily).toHaveLength(0)
    expect(cellWrites.fontSize).toHaveLength(0)
  })
})

describe('handleRibbonCommand row height and column width (genoffice#3300)', () => {
  function harness() {
    const calls: string[] = []
    const worksheet = {
      setRowHeightsForced: (start: number, count: number, px: number) =>
        calls.push(`rows ${start}+${count} ${px}px`),
      setColumnWidths: (start: number, count: number, px: number) =>
        calls.push(`cols ${start}+${count} ${px}px`),
      hideRows: (start: number, count: number) => calls.push(`hide rows ${start}+${count}`),
      hideColumns: (start: number, count: number) => calls.push(`hide cols ${start}+${count}`),
    }
    const range = {
      getRange: () => ({ startRow: 2, endRow: 4, startColumn: 1, endColumn: 2 }),
    }
    const workbook = { getActiveSheet: () => worksheet, getActiveRange: () => range }
    const ctx = {
      univerRef: { current: { univerAPI: { getActiveWorkbook: () => workbook } } },
      setMessage: () => {},
    } as unknown as RibbonCommandContext
    return { ctx, calls }
  }

  it('sets a height that comes to at least a pixel', () => {
    const { ctx, calls } = harness()
    handleRibbonCommand(ctx, 'row-height:15')
    expect(calls).toEqual(['rows 2+3 20px'])
  })

  it.each(['0', '0.1', '0.3'])('hides the rows for a height of %s, which is no pixels', (pt) => {
    const { ctx, calls } = harness()
    handleRibbonCommand(ctx, `row-height:${pt}`)
    expect(calls).toEqual(['hide rows 2+3'])
  })

  it('hides the columns for a width of 0', () => {
    const { ctx, calls } = harness()
    handleRibbonCommand(ctx, 'col-width:0')
    expect(calls).toEqual(['hide cols 1+2'])
  })

  it('refuses a size, AutoFit and a table while a change is being made', async () => {
    const { ctx, calls } = harness()
    const said: string[] = []
    ctx.setMessage = (message) => void said.push(message)
    let over = (): void => {}
    const change = inBatchTurn(() => new Promise<void>((resolve) => (over = resolve)))
    const commands = [
      'row-height:15',
      'col-width:0',
      'autofit-row-height',
      'autofit-col-width',
      'format-as-table',
      'format-as-table:TableStyleMedium2',
    ]
    for (const command of commands) handleRibbonCommand(ctx, command)
    await Promise.resolve()
    over()
    await change

    expect(calls).toEqual([])
    expect(said).toEqual(commands.map(() => t('appChangeRunning')))
  })
})
