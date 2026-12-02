import JSZip from 'jszip'
import { connectionWorkbook } from './fixtures/connection-workbook'
import { describe, expect, it } from 'vitest'

import {
  applyCellEditsToXlsx,
  assertOnlyTouchedEntriesChanged,
  inventoryXlsx,
} from '../src/gateway/xlsx-gateway'

/**
 * A workbook's data connections are not part of the grid: Power Query keeps its
 * M code in `customXml/item1.xml` (the DataMashup part) and the query and its
 * destination in `xl/connections.xml`, `xl/queryTables/` and `xl/tables/`.
 * GenOffice does not run those queries, but it must not damage them: the file
 * has to stay refreshable in Excel.
 *
 * So the save path may touch the worksheet and the workbook part, and nothing
 * else. These tests pin that down — without them, a save-path change that
 * rewrites or drops a connection part would look like a successful save and
 * only surface later, as "Excel can no longer refresh this workbook".
 */

const CONNECTIONS_PART = 'xl/connections.xml'
const QUERY_TABLE_PART = 'xl/queryTables/queryTable1.xml'
const TABLE_PART = 'xl/tables/table1.xml'
const DATA_MASHUP_PART = 'customXml/item1.xml'

/** every part a connection-bearing workbook carries besides the grid */
const CONNECTION_PARTS = [CONNECTIONS_PART, QUERY_TABLE_PART, TABLE_PART, DATA_MASHUP_PART]

function shaByPath(entries: readonly { path: string; sha256: string }[]): Map<string, string> {
  return new Map(entries.map((entry) => [entry.path, entry.sha256]))
}

describe('a save leaves the connection parts alone', () => {
  it('keeps connections, the query table, the table and the DataMashup byte-identical', async () => {
    const source = await connectionWorkbook()
    const before = shaByPath(await inventoryXlsx(source))

    const mutation = await applyCellEditsToXlsx(source, [
      {
        sheetName: 'Rates',
        row: 1,
        column: 1,
        writeValue: true,
        cell: { value: 'GBP' },
      },
    ])

    // the guard the save path already runs: nothing outside the touched parts
    // may change, and nothing may be dropped
    expect(() => assertOnlyTouchedEntriesChanged(mutation)).not.toThrow()

    const after = shaByPath(await inventoryXlsx(mutation.buffer))
    for (const part of CONNECTION_PARTS) {
      expect(after.has(part), `${part} disappeared from the package`).toBe(true)
      expect(after.get(part), `${part} was rewritten`).toBe(before.get(part))
    }
  })

  it('changed the grid, so the preservation above is not vacuous', async () => {
    const source = await connectionWorkbook()
    const before = shaByPath(await inventoryXlsx(source))

    const mutation = await applyCellEditsToXlsx(source, [
      {
        sheetName: 'Rates',
        row: 1,
        column: 1,
        writeValue: true,
        cell: { value: 'GBP' },
      },
    ])

    const after = shaByPath(await inventoryXlsx(mutation.buffer))
    expect(after.get('xl/worksheets/sheet1.xml')).not.toBe(before.get('xl/worksheets/sheet1.xml'))
    // every connection part still there
    for (const part of CONNECTION_PARTS) {
      expect(after.has(part)).toBe(true)
    }
  })

  it('keeps the connection parts when the edit lands inside the query table range', async () => {
    const source = await connectionWorkbook()
    const before = shaByPath(await inventoryXlsx(source))

    // A cell inside the table's ref: the table part describes the range the
    // query fills, so a careless save would rewrite it and break the binding
    // Excel relies on to refresh the table.
    const mutation = await applyCellEditsToXlsx(source, [
      {
        sheetName: 'Rates',
        row: 2,
        column: 1,
        writeValue: true,
        cell: { value: 'CHF' },
      },
    ])

    expect(() => assertOnlyTouchedEntriesChanged(mutation)).not.toThrow()

    const after = shaByPath(await inventoryXlsx(mutation.buffer))
    for (const part of CONNECTION_PARTS) {
      expect(after.has(part), `${part} disappeared from the package`).toBe(true)
      expect(after.get(part), `${part} was rewritten`).toBe(before.get(part))
    }
  })
})
