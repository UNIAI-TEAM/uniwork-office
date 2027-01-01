import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createBlankPptx,
  getSlideAnimations,
  openPptx,
  savePptx,
  setSlideAnimations,
  type OpenedPptx,
} from '@genoffice/pptx-engine'
import type { AnimationItem } from '../src/shared/ipc'
import type { ActionCtx } from '../src/renderer/action-context'
import { patchAnimTiming } from '../src/renderer/animation-actions'
import { AnimationPane } from '../src/renderer/components/AnimationPane'
import { Ribbon } from '../src/renderer/components/Ribbon'
import { RIBBON_STATE } from './helpers/ribbon-state'

vi.mock('../src/renderer/i18n/locale', async (original) => ({
  ...(await original<typeof import('../src/renderer/i18n/locale')>()),
  useI18n: () => ({ t: (key: string) => key }),
}))

const TARGET = '<p:tgtEl><p:spTgt spid="7"/></p:tgtEl>'
const block = (preset: string, behavior: string) =>
  '<p:par><p:cTn id="1" fill="hold"><p:stCondLst><p:cond delay="indefinite"/></p:stCondLst><p:childTnLst><p:par><p:cTn id="2" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>' +
  `<p:par><p:cTn id="3" ${preset} fill="hold" grpId="0" nodeType="clickEffect"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>${behavior}</p:childTnLst></p:cTn></p:par>` +
  '</p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par>'
/** PowerPoint's "Lines" motion path, easing and path points included. */
const LINES = (dur: string) =>
  block(
    'presetID="42" presetClass="path" presetSubtype="0" accel="50000" decel="50000"',
    `<p:animMotion origin="layout" path="M 0 0 L 0 0.25 E" pathEditMode="relative" ptsTypes="AA"><p:cBhvr><p:cTn id="4" ${dur} fill="hold"/>${TARGET}<p:attrNameLst><p:attrName>ppt_x</p:attrName><p:attrName>ppt_y</p:attrName></p:attrNameLst></p:cBhvr><p:rCtr x="0" y="125"/></p:animMotion>`,
  )
const PLAY = block(
  'presetID="1" presetClass="mediacall" presetSubtype="0"',
  `<p:cmd type="call" cmd="playFrom(0.0)"><p:cBhvr><p:cTn id="4" dur="1" fill="hold"/>${TARGET}</p:cBhvr></p:cmd>`,
)
/** A diagonal Fly In has no counterpart in the app. */
const DIAGONAL = block(
  'presetID="2" presetClass="entr" presetSubtype="5"',
  `<p:set><p:cBhvr><p:cTn id="4" dur="1" fill="hold"/>${TARGET}<p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst></p:cBhvr><p:to><p:strVal val="visible"/></p:to></p:set>`,
)
/** Starts when the behavior with timing node id 4 ends. */
const WAITING = DIAGONAL.replace(
  / id="(\d)"/g,
  (_, id: string) => ` id="${Number(id) + 4}"`,
).replace('<p:cond delay="indefinite"/>', '<p:cond evt="onEnd" delay="0"><p:tn val="4"/></p:cond>')

async function deckWith(group: string): Promise<OpenedPptx> {
  const opened = await openPptx(await createBlankPptx())
  const slide = opened.deck.slides[0]!
  slide.bodySuffix = slide.bodySuffix.replace(
    '</p:sld>',
    `<p:timing><p:tnLst><p:par><p:cTn id="10" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst><p:seq concurrent="1" nextAc="seek"><p:cTn id="11" dur="indefinite" nodeType="mainSeq"><p:childTnLst>${group}</p:childTnLst></p:cTn></p:seq></p:childTnLst></p:cTn></p:par></p:tnLst></p:timing></p:sld>`,
  )
  slide.structureDirty = true
  return opened
}
const items = (opened: OpenedPptx): AnimationItem[] =>
  getSlideAnimations(opened.deck.slides[0]!).map(
    ({ spid: _s, ...a }) => ({ ...a, sourceId: 'shape', targetName: 'Shape' }) as AnimationItem,
  )

describe('animations imported from PowerPoint', () => {
  let root: Root
  let host: HTMLElement
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
  })
  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  })

  it.each([
    ['a motion path', LINES('dur="2000"'), 'paneAnimEffMotionPath'],
    ['playing a video', PLAY, 'paneAnimEffMediaPlay'],
    ['an effect the app does not have', DIAGONAL, 'PowerPoint · ribbonGroupAnimation #2'],
  ])('the pane names %s', async (_what, group, label) => {
    const props = { slideIndex: 0, items: items(await deckWith(group)), selected: [] }
    act(() => root.render(createElement(AnimationPane, props as never)))
    expect(host.querySelector('.anim-row-effect')!.textContent).toBe(label)
  })

  it.each([
    ['open for a motion path', LINES('dur="2000"'), false],
    ['closed for an effect kept as PowerPoint wrote it', DIAGONAL, true],
  ])('the duration box is %s', async (_what, group, disabled) => {
    const [timingAnim] = items(await deckWith(group))
    vi.stubGlobal('slidesApi', {})
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      },
    )
    act(() =>
      root.render(createElement(Ribbon, { ...RIBBON_STATE, hasDoc: true, timingAnim } as never)),
    )
    const tab = [...host.querySelectorAll('button')].find(
      (b) => b.textContent === 'ribbonTabAnimations',
    )!
    act(() => tab.click())
    const box = host.querySelector<HTMLInputElement>('input[title="ribbonAnimDurationTip"]')!
    expect(box.disabled).toBe(disabled)
  })

  it.each([
    ['dur="2000"', 'dur="3500"'],
    ['dur="2000" autoRev="1"', 'dur="1750" autoRev="1"'],
  ])('changes only the duration of a motion path (%s)', async (before, after) => {
    const opened = await deckWith(LINES(before) + WAITING)
    const original = opened.deck.slides[0]!.bodySuffix
    const setAnimations = vi.fn(async (op: { items: AnimationItem[] }) => {
      setSlideAnimations(
        opened.deck.slides[0]!,
        op.items.map(({ sourceId: _id, targetName: _n, ...a }) => ({ ...a, spid: 7 })),
      )
      return true
    })
    vi.stubGlobal('window', { slidesApi: { setAnimations, getAnimations: async () => [] } })
    patchAnimTiming(
      {
        current: 0,
        timingIdx: 0,
        selAnims: [],
        animations: items(opened),
        setDirty: () => {},
        setAnimations: () => {},
      } as unknown as ActionCtx,
      { durationMs: 3500 },
    )
    await vi.waitFor(() => expect(setAnimations).toHaveBeenCalled())
    const saved = (await openPptx(await savePptx(opened))).deck.slides[0]!
    expect(getSlideAnimations(saved)[0]!.durationMs).toBe(3500)
    // The timing node ids stay too: the second effect waits for one of them
    expect(saved.bodySuffix).toBe(original.replace(LINES(before), LINES(after)))
  })
})
