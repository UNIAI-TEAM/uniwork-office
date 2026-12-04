import { describe, it, expect } from 'vitest'
import { resolveColorNode } from '../src/color'
import { sysColorHex } from '../src/theme'

describe('repeated color modifiers', () => {
  it('keeps the last alpha on imported gradient stops, including percent values', () => {
    expect(
      resolveColorNode(
        {
          'a:srgbClr': {
            '@_val': 'FFFFFF',
            'a:alpha': [{ '@_val': '0' }, { '@_val': '39870' }],
          },
        },
        undefined,
      ),
    ).toBe('#FFFFFF66')
    expect(
      resolveColorNode(
        {
          'a:srgbClr': {
            '@_val': '000000',
            'a:alpha': [{ '@_val': '90%' }, { '@_val': '50%' }],
          },
        },
        undefined,
      ),
    ).toBe('#00000080')
    expect(
      resolveColorNode(
        {
          'a:srgbClr': {
            '@_val': '000000',
            'a:alpha': [{ '@_val': '90%' }, { '@_val': '-100' }],
          },
        },
        undefined,
      ),
    ).toBe('#00000000')
  })

  it('compounds repeated multipliers and adds offsets without changing percentage semantics', () => {
    const color = (mods: object, hex = '808080') =>
      resolveColorNode({ 'a:srgbClr': { '@_val': hex, ...mods } }, undefined)
    expect(color({ 'a:lumMod': [{ '@_val': '50000' }, { '@_val': '50%' }] })).toBe(
      color({ 'a:lumMod': { '@_val': '25%' } }),
    )
    expect(color({ 'a:lumOff': [{ '@_val': '10%' }, { '@_val': '10000' }] })).toBe(
      color({ 'a:lumOff': { '@_val': '20%' } }),
    )
    expect(color({ 'a:hueOff': [{ '@_val': '5400000' }, { '@_val': '5400000' }] }, 'CC4488')).toBe(
      color({ 'a:hueOff': { '@_val': '10800000' } }, 'CC4488'),
    )
  })
})

describe('a:sysClr resolution', () => {
  it('window/windowText ignore a stale lastClr (PowerPoint paints the live system colors)', () => {
    // A lecture deck: lt1 = sysClr window lastClr=C0C0C0, PowerPoint background is white
    expect(sysColorHex('window', 'C0C0C0')).toBe('#FFFFFF')
    expect(sysColorHex('windowText', '808080')).toBe('#000000')
    expect(
      resolveColorNode({ 'a:sysClr': { '@_val': 'window', '@_lastClr': 'C0C0C0' } }, undefined),
    ).toBe('#FFFFFF')
  })

  it('other system colors keep the cached lastClr, modifiers still apply', () => {
    expect(sysColorHex('highlight', '3399FF')).toBe('#3399FF')
    expect(sysColorHex('highlight', undefined)).toBe('#000000')
    expect(
      resolveColorNode(
        {
          'a:sysClr': {
            '@_val': 'windowText',
            '@_lastClr': '000000',
            'a:alpha': { '@_val': '50000' },
          },
        },
        undefined,
      ),
    ).toBe('#00000080')
  })
})
