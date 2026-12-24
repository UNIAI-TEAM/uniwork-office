import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

import { applyStructuralOps } from '../src/gateway/xlsx-structure'

/// Every move of one to three rows around A5:A8, read off desktop Excel: first
/// row, row count, target row, the formula's range after the move, and the rows
/// a validation on B5:B8 covers after it.
const moves = readFileSync(resolve(__dirname, 'fixtures/excel-row-moves.txt'), 'utf8')
  .trim()
  .split('\n')
  .map((line) => line.split(' '))

const sheet =
  '<worksheet><sheetData><row r="30"><c r="D30"><f>SUM(A5:A8)</f></c></row></sheetData>' +
  '<conditionalFormatting sqref="C5:C8"><cfRule type="expression"><formula>1</formula></cfRule></conditionalFormatting>' +
  '<dataValidations count="1"><dataValidation type="whole" sqref="B5:B8"><formula1>1</formula1></dataValidation></dataValidations></worksheet>'

function coveredRows(sqref: string): number[] {
  return sqref
    .split(' ')
    .flatMap((ref) => {
      const [first = 0, last = first] = ref.split(':').map((cell) => Number(cell.slice(1)))
      return Array.from({ length: last - first + 1 }, (_, offset) => first + offset)
    })
    .sort((a, b) => a - b)
}

describe('ranges after rows move', () => {
  it('match desktop Excel for every move around them', () => {
    expect(moves).toHaveLength(321)
    const wrong: string[] = []
    for (const [index, count, before, range, rows] of moves) {
      const xml = applyStructuralOps(
        sheet,
        [
          {
            kind: 'move-rows',
            index: Number(index) - 1,
            count: Number(count),
            before: Number(before) - 1,
          },
        ],
        'Data',
      )
      const formula = /<f>SUM\((.*?)\)<\/f>/.exec(xml)?.[1]
      const validation = coveredRows(/<dataValidation [^>]*sqref="([^"]*)"/.exec(xml)?.[1] ?? '')
      const format = coveredRows(/<conditionalFormatting sqref="([^"]*)"/.exec(xml)?.[1] ?? '')
      const got = `${formula} ${validation.join(',')} ${format.join(',')}`
      if (got !== `${range} ${rows} ${rows}`) {
        wrong.push(`${index} ${count} ${before}: ${got}, Excel ${range} ${rows}`)
      }
    }
    expect(wrong).toEqual([])
  })
})
