// A recovery draft serializes the deck without committing it. The ops that rewrite the archive
// and reparse it must still keep the edits made since.
import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import { openPptx, reparseDeck, savePptx, type OpenedPptx } from '@genoffice/pptx-engine'
import { runTxn } from '../src/ops/executor'
import '../src/ops/index'

const SLOTS = 'dk1 lt1 dk2 lt2 accent1 accent2 accent3 accent4 accent5 accent6 hlink folHlink'
const colors = Object.fromEntries(SLOTS.split(' ').map((slot) => [slot, '#333333']))

const rewrites = [
  { op: 'setThemeColors', name: 'Gray', colors },
  { op: 'applyTheme', name: 'Gray', colors },
  { op: 'replaceFont', from: 'Calibri', to: 'Arial' },
]

const retitle = (opened: OpenedPptx, text: string) => {
  const el = opened.deck.slides[0]!.elements[0]!.id
  const done = runTxn(opened, {
    ops: [{ op: 'setText', target: { slide: 0, el }, paragraphs: [{ runs: [{ text }] }] }],
  })
  expect(done.failures ?? []).toEqual([])
}

describe('archive rewrites after a recovery draft', () => {
  it.each(rewrites)('$op keeps the edits made since the draft', async (rewrite) => {
    let opened = await openPptx(
      await readFile(
        new URL('../../pptx-engine/tests/fixtures/01_standard_business.pptx', import.meta.url),
      ),
    )
    retitle(opened, 'Before the draft')
    await savePptx(opened)
    retitle(opened, 'After the draft')

    expect(runTxn(opened, { ops: [rewrite] }).failures ?? []).toEqual([])
    opened = reparseDeck(opened)

    const saved = await openPptx(await savePptx(opened))
    expect(saved.archive.readText(saved.deck.slides[0]!.path)).toContain('After the draft')
  })
})
