import { expect, it } from 'vitest'
import {
  buildTimingXml,
  patchSlideTimingIncrementalXml,
  patchSlideTimingXml,
  readSlideTimingXml,
  type SlideAnimation,
} from '../src/animation'

const first: SlideAnimation = {
  spid: 2,
  effect: 'fade',
  trigger: 'onClick',
  delayMs: 0,
  durationMs: 300,
}
const last: SlideAnimation = { ...first, spid: 3, durationMs: 500 }
const hidden =
  '<p:par><p:cTn id="700"><p:stCondLst><p:cond evt="onEnd" delay="0"><p:tn val="12"/></p:cond></p:stCondLst></p:cTn></p:par>'
const both = buildTimingXml([first, last]).replace(
  'nodeType="mainSeq"><p:childTnLst>',
  (open) => open + hidden,
)
const partial = both.replace(
  'presetID="10" presetClass="entr" presetSubtype="0"',
  'presetID="2" presetClass="entr" presetSubtype="9"',
)

it('echoes an unsupported subtype without treating an explicit gallery replacement as the same animation', () => {
  const rows = readSlideTimingXml(partial)
  expect(rows[0]).toMatchObject({ effect: 'flyIn', preset: { id: 2, sub: 9, cls: 'entr' } })
  expect(patchSlideTimingIncrementalXml(partial, rows)).toBe(partial)
  const replaced = patchSlideTimingIncrementalXml(partial, [{ ...first, effect: 'flyIn' }, last])!
  expect(replaced).not.toContain('presetSubtype="9"')
  expect(replaced).toContain(hidden)
})

it('changes only the duration of the independent modeled effect, keeping its referenced behavior ID', () => {
  const rows = readSlideTimingXml(partial)
  expect(patchSlideTimingIncrementalXml(partial, [rows[0]!, { ...last, durationMs: 860 }])).toBe(
    partial.replace('dur="500"', 'dur="860"'),
  )
})

it('relocates a forward condition reference within each independently placed copy of an imported block', () => {
  const source = buildTimingXml([first])
    .replace('presetID="10"', 'presetID="5"')
    .replace(
      '<p:cond delay="0"/></p:stCondLst></p:cTn><p:tgtEl>',
      '<p:cond evt="onEnd" delay="0"><p:tn val="6"/></p:cond></p:stCondLst></p:cTn><p:tgtEl>',
    )
  const [foreign] = readSlideTimingXml(source)
  const out = patchSlideTimingXml(source, [foreign!, foreign!])
  const copies = readSlideTimingXml(out)
  expect(copies).toHaveLength(2)
  for (const copy of copies) {
    const id = /<p:animEffect[^>]*><p:cBhvr><p:cTn id="(\d+)"/.exec(copy.presetXml!)![1]
    expect(copy.presetXml).toContain(`<p:tn val="${id}"/>`)
  }
})

it('retains the remaining independent group, its incoming reference, and the invisible step on removal and reorder', () => {
  const rows = readSlideTimingXml(partial)
  for (const items of [[last], [last, rows[0]!]]) {
    const result = patchSlideTimingXml(partial, items)
    expect(result).toContain(hidden)
    expect(result).toContain('<p:cTn id="12" dur="500"/>')
    expect(readSlideTimingXml(result).map((a) => a.spid)).toEqual(items.map((a) => a.spid))
  }
})

it('does not skip an explicit clear of a nonempty main sequence that projects to zero rows', () => {
  const invisible = buildTimingXml([first]).replaceAll('<p:spTgt spid="2"/>', '<p:sldTgt/>')
  expect(readSlideTimingXml(invisible)).toEqual([])
  expect(
    patchSlideTimingIncrementalXml(invisible, []) ?? patchSlideTimingXml(invisible, []),
  ).not.toContain('nodeType="mainSeq"')
})
