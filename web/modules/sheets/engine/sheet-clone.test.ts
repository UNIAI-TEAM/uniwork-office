import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'
import { workbookSaveRequestSchema } from '../../../../apps/sheets/src/shared/desktop-api'
import { parseRedactionPart } from '../../../../packages/xlsx-gateway/src/gateway/xlsx-redaction'
import {
  richSheetWorkbook,
  THREAD_ID,
} from '../../../../packages/xlsx-gateway/tests/fixtures/rich-sheet-workbook'
import { createDirectChannel } from './channel'
import { EngineHost } from './host'
import { createWasmTransport } from './wasm-transport'

const wasm = resolve(
  __dirname,
  '../../../../apps/sheets/native/xlsx-engine/wasm/dist/xlsx-sidecar.wasm',
)
const asBuffer = (bytes: Uint8Array): ArrayBuffer => Uint8Array.from(bytes).buffer

describe.skipIf(!existsSync(wasm))('web worksheet copy with the existing WASM engine', () => {
  it('saves and reopens owned parts, edits only the copy, and keeps saved redaction metadata', async () => {
    const host = await EngineHost.create(await WebAssembly.compile(readFileSync(wasm)))
    const transport = createWasmTransport({ connect: () => createDirectChannel(host) })
    try {
      const source = await richSheetWorkbook()
      const opened = await transport.open({
        name: 'Budget.xlsx',
        data: asBuffer(source),
        locale: 'en',
      })
      const sheetId = opened.sheets[0]!.id
      const request = workbookSaveRequestSchema.parse({
        sessionId: opened.sessionId,
        mode: 'save',
        sheetOps: [
          { kind: 'duplicate-sheet', sheetId: 'copy', sourceSheetId: sheetId, name: 'Data Copy' },
        ],
        sheetOrder: [sheetId, 'copy'],
        edits: [{ sheetId: 'copy', row: 1, column: 0, writeValue: true, value: 99 }],
        structuralOps: [],
        chartEdits: [],
        visualEdits: [],
        visualAdditions: [],
        tableAdditions: [],
        pivotAdditions: [],
        filterStates: [],
        hyperlinkEdits: [],
        cfStates: [],
        dvStates: [],
        pageSetupStates: [],
        noteStates: [],
        pivotCacheRefreshPaths: [],
        pivotRefreshUpdates: [],
        sheetProtections: [],
        sparklineAdditions: [],
        formulaValues: [],
        definedNamesState: null,
        themeState: null,
        workbookProtectionState: null,
        protectedRangeStates: [],
        redactionStates: null,
      })
      const saved = await transport.serialize(request)
      const zip = await JSZip.loadAsync(saved.data)
      const text = (path: string) => zip.file(path)!.async('text')
      expect(await text('xl/worksheets/sheet1.xml')).toContain('<c r="A2" s="1"><v>10</v></c>')
      expect(await text('xl/worksheets/sheet2.xml')).toContain('<c r="A2" s="1"><v>99</v></c>')
      expect(await text('xl/worksheets/sheet2.xml')).toContain(
        'SUM(Sales_2[Amount])+SUM(Rates_2[Rate])',
      )
      expect(await text('xl/charts/chart2.xml')).toContain("'Data Copy'!$A$2:$A$3")
      expect(await text('xl/tables/table3.xml')).toContain('displayName="Sales_2"')
      expect(await text('xl/drawings/_rels/drawing2.xml.rels')).toContain('../charts/chart2.xml')
      const thread = await text('xl/threadedComments/threadedComment2.xml')
      const copiedId = /\bid="(\{[^}]+\})"/.exec(thread)![1]
      expect(copiedId).not.toBe(THREAD_ID)
      expect(await text('xl/comments2.xml')).toContain(`tc=${copiedId}`)
      expect(
        parseRedactionPart(await text('xl/gxRedactions.json'))
          .map((state) => state.sheetName)
          .sort(),
      ).toEqual(['Data', 'Data Copy'])
      const reopened = await transport.replaceSession({
        sessionId: opened.sessionId,
        name: 'Budget copy.xlsx',
        data: saved.data,
        locale: 'en',
      })
      expect(reopened.sheets.map((sheet) => sheet.name)).toEqual(['Data', 'Data Copy'])
      expect(reopened.sheets[1]!.tables.map((table) => table.name).sort()).toEqual([
        'Rates_2',
        'Sales_2',
      ])
      expect(
        reopened.visuals
          .filter((visual) => visual.sheetId === reopened.sheets[1]!.id)
          .map((visual) => visual.kind)
          .sort(),
      ).toEqual(['chart', 'image'])
      await transport.close(reopened.sessionId)
    } finally {
      transport.dispose?.()
    }
  }, 30000)
})
