import { expect, it, vi } from 'vitest'

import {
  installedVisualFrames,
  installSparklines,
  installWorkbookVisuals,
} from '../src/renderer/WorkbookVisuals'
import type { createUniver } from '../src/renderer/create-univer'
import type { WorkbookVisualObject } from '../src/shared/desktop-api'

function host(width: number) {
  const worksheet = {
    getSheetId: () => 'sheet-1',
    getSheetName: () => 'One',
    getSheet: () => ({ getConfig: () => ({}) }),
    getMaxRows: () => 20,
    getMaxColumns: () => 10,
    getRowHeight: () => 20,
    getColumnWidth: () => width,
    getRange: () => ({ getValues: () => [[1, 2, 3]] }),
    addFloatDomToRange: vi.fn(() => ({ dispose: vi.fn() })),
  }
  const byId = vi.fn(() => worksheet)
  const runtime = {
    univerAPI: {
      getActiveWorkbook: () => ({ getSheetBySheetId: byId, getSheets: () => [worksheet] }),
      registerComponent: vi.fn(() => ({ dispose: vi.fn() })),
    },
  } as unknown as ReturnType<typeof createUniver>
  return { runtime, byId, worksheet }
}

function visual(id: string, sheetId = 'sheet-1'): WorkbookVisualObject {
  return {
    id,
    sheetId,
    kind: 'shape',
    anchor: {
      fromRow: 1,
      fromColumn: 1,
      fromRowOffset: 0,
      fromColumnOffset: 0,
      toRow: 2,
      toColumn: 2,
      toRowOffset: 0,
      toColumnOffset: 0,
    },
  }
}

it('releases print and arrange frames with their floats, including out-of-order disposal', () => {
  const install = (id: string, width: number) =>
    installWorkbookVisuals(
      host(width).runtime,
      { sessionId: id, visuals: [visual('same-id')] },
      'sheet-1',
    )
  const first = install('first-document', 64)
  const second = install('second-document', 92)
  first.forEach((entry) => entry.dispose())
  expect(installedVisualFrames('sheet-1').map((entry) => entry.width)).toEqual([92])
  second.forEach((entry) => entry.dispose())
  expect(installedVisualFrames('sheet-1')).toEqual([])
})

it('resolves one drawing worksheet per install, preserving sheet ownership and z-order', () => {
  const { runtime, byId, worksheet } = host(76)
  const pool = installWorkbookVisuals(
    runtime,
    { sessionId: 'file', visuals: [visual('a'), visual('b', 'sheet-2'), visual('c')] },
    'sheet-1',
  )
  try {
    expect(installedVisualFrames('sheet-1').map((entry) => entry.visual.id)).toEqual(['a', 'c'])
    expect(worksheet.addFloatDomToRange).toHaveBeenCalledTimes(2)
    expect(byId).toHaveBeenCalledTimes(1)
  } finally {
    pool.forEach((entry) => entry.dispose())
  }
})

it('uses the named source worksheet already supplied by the workbook for qualified sparklines', () => {
  const { runtime, byId, worksheet } = host(76)
  installSparklines(
    runtime,
    [{ type: 'line', cells: ['B2', 'B3'].map((cell) => ({ cell, sourceRef: 'One!A1:C1' })) }],
    'sheet-1',
  ).forEach((entry) => entry.dispose())
  expect(worksheet.addFloatDomToRange).toHaveBeenCalledTimes(2)
  expect(byId).toHaveBeenCalledTimes(1)
})
