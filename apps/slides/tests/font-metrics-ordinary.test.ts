// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import * as opentype from 'opentype.js'

vi.mock('@genoffice/ui/fonts/Carlito-Regular.ttf?asset', () => ({
  default: resolve(import.meta.dirname, '../../../packages/ui/src/fonts/Carlito-Regular.ttf'),
}))
vi.mock('@genoffice/ui/fonts/Carlito-Bold.ttf?asset', () => ({
  default: resolve(import.meta.dirname, '../../../packages/ui/src/fonts/Carlito-Bold.ttf'),
}))
vi.mock('@genoffice/ui/fonts/Carlito-Italic.ttf?asset', () => ({
  default: resolve(import.meta.dirname, '../../../packages/ui/src/fonts/Carlito-Italic.ttf'),
}))
vi.mock('@genoffice/ui/fonts/Carlito-BoldItalic.ttf?asset', () => ({
  default: resolve(import.meta.dirname, '../../../packages/ui/src/fonts/Carlito-BoldItalic.ttf'),
}))
vi.mock('../src/main/shaped-metrics', () => ({
  initShapedMetrics: () => {},
  shapedMeasure: () => null,
  shapedFamily: () => null,
  gtMeasure: () => null,
  complexScriptOf: () => null,
}))
import {
  createSystemFontMetrics,
  extractFace,
  fontFileKey,
  wrapSafeAdvance,
} from '../src/main/fonts'

function fontBytes(tables: Record<string, Buffer>): Buffer {
  const entries = Object.entries(tables)
  let offset = 12 + 16 * entries.length
  const result = Buffer.alloc(
    offset + entries.reduce((sum, [, bytes]) => sum + ((bytes.length + 3) & ~3), 0),
  )
  result.writeUInt32BE(0x00010000)
  result.writeUInt16BE(entries.length, 4)
  entries.forEach(([name, bytes], i) => {
    result.write(name, 12 + 16 * i, 'ascii')
    result.writeUInt32BE(offset, 20 + 16 * i)
    result.writeUInt32BE(bytes.length, 24 + 16 * i)
    bytes.copy(result, offset)
    offset += (bytes.length + 3) & ~3
  })
  return result
}
function tables(bytes: ArrayBuffer): Map<string, Buffer> {
  const buf = Buffer.from(bytes)
  return new Map(
    Array.from({ length: buf.readUInt16BE(4) }, (_, i) => {
      const at = 12 + 16 * i,
        offset = buf.readUInt32BE(at + 8),
        length = buf.readUInt32BE(at + 12)
      return [buf.toString('ascii', at, at + 4), buf.subarray(offset, offset + length)]
    }),
  )
}

describe('ordinary font metrics and memory', () => {
  it.runIf(process.platform === 'win32' && existsSync('C:/Windows/Fonts/constan.ttf'))(
    'resolves a Windows short filename to the authored family',
    () => {
      const metrics = createSystemFontMetrics()
      expect(
        metrics.displayFamily!({
          fontFamily: 'Constantia',
          fontSizePx: 24,
          bold: false,
          italic: false,
        }),
      ).toBe('Constantia')
    },
  )
  it('indexes vendor directory fonts by their filename and strips variable axes', () => {
    expect(fontFileKey(join('vendor', 'Inter[wght].ttf'))).toBe('inter')
    expect(fontFileKey(join('truetype', 'vendor', 'Arial-Bold.ttf'))).toBe('arialbold')
    expect(fontFileKey('readme.txt')).toBeNull()
  })
  it('drops outline variations while retaining axes and advance tables', () => {
    const fvar = Buffer.alloc(16)
    fvar.writeUInt16BE(2, 8)
    const hvar = Buffer.from('advance variations')
    const bytes = fontBytes({
      fvar,
      gvar: Buffer.alloc(2048, 7),
      cvar: Buffer.alloc(64),
      HVAR: hvar,
    })
    const lean = tables(extractFace(bytes, 0, undefined, true))
    expect(lean.get('gvar')).toHaveLength(22)
    expect(lean.get('gvar')!.readUInt16BE(4)).toBe(2)
    expect(lean.has('cvar')).toBe(false)
    expect(lean.get('HVAR')).toEqual(hvar)
    expect(lean.get('fvar')).toEqual(fvar)
    expect(tables(extractFace(bytes, 0)).get('gvar')).toHaveLength(2048)
  })
  it('lazy metrics preserve ordinary Latin advances from the bundled font', () => {
    const bytes = readFileSync(
      resolve(import.meta.dirname, '../../../packages/ui/src/fonts/Carlito-Regular.ttf'),
    )
    const full = opentype.parse(extractFace(bytes, 0))
    const lean = opentype.parse(extractFace(bytes, 0, undefined, true), { lowMemory: true })
    for (const text of ['Annual review', 'Revenue 2026', 'Te Va']) {
      expect(wrapSafeAdvance(lean).getAdvanceWidth(text, 24)).toBe(
        wrapSafeAdvance(full).getAdvanceWidth(text, 24),
      )
    }
  })
  const base = () => ({
    unitsPerEm: 1000,
    ascender: 800,
    descender: -200,
    charToGlyph: (char: string) => ({ index: char === 'A' ? 1 : 2, advanceWidth: 600 }),
    getAdvanceWidth: () => 1200,
    getKerningValue: () => 0,
  })
  it('uses legacy kern pairs when GPOS has no kern feature and honors disabled kerning', () => {
    const font = wrapSafeAdvance({
      ...base(),
      position: { getKerningTables: () => [] },
      kerningPairs: { '1,2': -100 },
    } as any)
    expect(font.getAdvanceWidth('AV', 100)).toBeCloseTo(110, 10)
    expect(font.getAdvanceWidth('AV', 100, { kerning: false })).toBe(120)
  })
  it('uses Extension-wrapped GPOS pair positioning', () => {
    const lookup = vi.fn(() => [{ subtables: [{ lookupType: 2, extension: { posFormat: 1 } }] }])
    const kern = vi.fn(() => -80)
    const font = wrapSafeAdvance({
      ...base(),
      position: { getKerningTables: () => [], getLookupTables: lookup, getKerningValue: kern },
    } as any)
    expect(font.getAdvanceWidth('AV', 100)).toBeCloseTo(112, 10)
    expect(lookup).toHaveBeenCalledWith('latn', undefined, 'kern', 9)
    expect(kern).toHaveBeenCalledWith([{ subtables: [{ posFormat: 1 }] }], 1, 2)
  })
})
