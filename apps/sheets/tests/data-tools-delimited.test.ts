import { CellValueType } from '@univerjs/core'
import { expect, it, vi } from 'vitest'
import { handleImportCsv, type DataToolsContext } from '../src/renderer/data-tools-actions'

it.each([
  ['samples.TSV', 'id\tnote\n007\tNorth, South, East, West\n42\t"one\ttwo"'],
  ['samples.csv', 'sep=;\nid;note\n007;North, South, East, West\n42;"one\ttwo"'],
])('imports %s into the selection without splitting its notes', async (name, text) => {
  const bytes = new TextEncoder().encode('\uFEFF' + text)
  const file = { name, size: bytes.byteLength, arrayBuffer: async () => bytes.buffer }
  const input = {
    files: [file],
    onchange: null as (() => void) | null,
    click() {
      this.onchange?.()
    },
  }
  const setValues = vi.fn()
  const getRange = vi.fn(() => ({ setValues }))
  vi.stubGlobal('document', { createElement: () => input })
  vi.stubGlobal('window', { desktopApi: { getCsvImportLimit: async () => 64 } })
  try {
    handleImportCsv({
      univerRef: {
        current: {
          univerAPI: {
            getActiveWorkbook: () => ({
              getActiveSheet: () => ({ getRange }),
              getActiveRange: () => ({ getRow: () => 2, getColumn: () => 3 }),
            }),
          },
        },
      },
      setMessage: vi.fn(),
    } as unknown as DataToolsContext)
    await vi.waitFor(() => expect(setValues).toHaveBeenCalledTimes(1))
    expect(getRange).toHaveBeenCalledWith(2, 3, 3, 2)
    expect(setValues).toHaveBeenCalledWith([
      [
        { v: 'id', t: CellValueType.STRING },
        { v: 'note', t: CellValueType.STRING },
      ],
      [
        { v: '007', t: CellValueType.STRING },
        { v: 'North, South, East, West', t: CellValueType.STRING },
      ],
      [{ v: 42 }, { v: 'one\ttwo', t: CellValueType.STRING }],
    ])
  } finally {
    vi.unstubAllGlobals()
  }
})
