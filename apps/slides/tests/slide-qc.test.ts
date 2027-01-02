/**
 * Post-generation layout QC helpers:
 *  - generatedPageRange / mergeQcPages: which pages a landing marks for QC (incl. insert_at shifting)
 *  - createSlideFixSkill: tool allowlist wraps the full slides skill without losing the executor
 */
import { describe, it, expect } from 'vitest'
import type { AgentStreamRequest, AgentTransport } from '@genoffice/agent-core'
import {
  generatedPageRange,
  mergeQcPages,
  createSlideFixSkill,
  isQcEnabled,
  qcSlidePage,
} from '../src/renderer/ai/slide-qc'
import type { DeckAccess } from '../src/renderer/ai/slides-skill'

const access: DeckAccess = {
  getSlides: () => [],
  getCurrent: () => 0,
  getSelectedIds: () => [],
  applySlide: () => {},
  applyDeck: () => {},
  fitWidthPx: 1280,
}

describe('generatedPageRange', () => {
  it('replace covers the whole deck', () => {
    expect(generatedPageRange('replace', { pages: 3 })).toEqual([0, 1, 2])
  })

  it('append covers only the new tail', () => {
    expect(generatedPageRange('append', { pages: 5, appendedFrom: 3 })).toEqual([3, 4])
  })

  it('replace_at / insert_at cover the single touched page', () => {
    expect(generatedPageRange('replace_at', { pages: 5, insertedIndex: 2 })).toEqual([2])
    expect(generatedPageRange('insert_at', { pages: 5, insertedIndex: 0 })).toEqual([0])
  })

  it('missing insertedIndex yields nothing', () => {
    expect(generatedPageRange('insert_at', { pages: 5 })).toEqual([])
  })
})

describe('mergeQcPages', () => {
  it('replace discards earlier pendings', () => {
    expect(mergeQcPages([7, 8], 'replace', { pages: 2 })).toEqual([0, 1])
  })

  it('append unions and dedupes', () => {
    expect(mergeQcPages([1, 3], 'append', { pages: 5, appendedFrom: 3 })).toEqual([1, 3, 4])
  })

  it('insert_at shifts pendings at/after the insertion point', () => {
    expect(mergeQcPages([1, 3], 'insert_at', { pages: 5, insertedIndex: 2 })).toEqual([1, 2, 4])
  })

  it('replace_at adds the page without shifting', () => {
    expect(mergeQcPages([1], 'replace_at', { pages: 5, insertedIndex: 3 })).toEqual([1, 3])
  })
})

describe('createSlideFixSkill', () => {
  it('exposes only read_slide and execute_slide_script', () => {
    const skill = createSlideFixSkill(access)
    expect(skill.tools.map((t) => t.name).sort()).toEqual(['execute_slide_script', 'read_slide'])
  })

  it('delegates execution to the slides executor (read_slide works)', async () => {
    const one: DeckAccess = {
      ...access,
      getSlides: () => [
        {
          widthPx: 1280,
          heightPx: 720,
          nodes: [],
        } as never,
      ],
    }
    const skill = createSlideFixSkill(one)
    const r = await skill.executeTool({ id: 't1', name: 'read_slide', input: { slideIndex: 0 } })
    expect(r.isError).toBeFalsy()
    expect(r.output).toContain('Canvas 1280×720px')
  })

  it('uses the geometry-only prompt: no screenshot is ever sent', () => {
    const skill = createSlideFixSkill(access)
    expect(skill.systemPrompt).toContain('NO rendered screenshot is attached')
    expect(skill.systemPrompt).toContain('DO NOT judge or change contrast')
  })
})

describe('isQcEnabled', () => {
  it("localStorage 'ai-slides-qc'='0' is the kill switch", () => {
    localStorage.removeItem('ai-slides-qc')
    expect(isQcEnabled()).toBe(true)
    localStorage.setItem('ai-slides-qc', '0')
    expect(isQcEnabled()).toBe(false)
    localStorage.removeItem('ai-slides-qc')
  })
})

describe('geometry-only QC (UniWork AI takes no screenshot in a QC turn)', () => {
  it('skips the model entirely when a geometry-only page passes the deterministic audit', async () => {
    let streamed = false
    const transport: AgentTransport = {
      stream: () => {
        streamed = true
        return { cancel: () => {} }
      },
    }
    const one: DeckAccess = {
      ...access,
      getSlides: () => [
        {
          widthPx: 1280,
          heightPx: 720,
          scale: 1,
          nodes: [],
        } as never,
      ],
    }
    const result = await qcSlidePage({
      access: one,
      transport,
      pageIndex: 0,
    })
    expect(result).toMatchObject({ ok: true, edited: false, reply: 'OK' })
    expect(streamed).toBe(false)
  })

  it('starts no loop when it was stopped before it began', async () => {
    let streamed = false
    const transport: AgentTransport = {
      stream: (_next, callbacks) => {
        streamed = true
        queueMicrotask(() => callbacks.onDone())
        return { cancel: () => {} }
      },
    }
    const off = { id: 'p', sourceId: 'p', type: 'picture' }
    const box = { x: 1200, y: 20, w: 300, h: 200, rotationDeg: 0, flipH: false, flipV: false }
    const one: DeckAccess = {
      ...access,
      getSlides: () => [
        { widthPx: 1280, heightPx: 720, scale: 1, nodes: [{ ...off, box }] } as never,
      ],
    }
    const stopped = new AbortController()
    stopped.abort()
    const result = await qcSlidePage({
      access: one,
      transport,
      pageIndex: 0,
      signal: stopped.signal,
    })
    expect(result).toMatchObject({ ok: false, edited: false })
    expect(streamed).toBe(false)
  })

  it('runs an audited geometry issue without attaching an image', async () => {
    let request: AgentStreamRequest | undefined
    const transport: AgentTransport = {
      stream: (next, callbacks) => {
        request = next
        queueMicrotask(() => {
          callbacks.onDelta('OK')
          callbacks.onDone()
        })
        return { cancel: () => {} }
      },
    }
    const one: DeckAccess = {
      ...access,
      getSlides: () => [
        {
          widthPx: 1280,
          heightPx: 720,
          scale: 1,
          nodes: [
            {
              type: 'picture',
              sourceId: 'picture-1',
              box: { x: 1270, y: 20, w: 100, h: 100, rotationDeg: 0 },
            },
          ],
        } as never,
      ],
    }
    const result = await qcSlidePage({
      access: one,
      transport,
      pageIndex: 0,
    })
    expect(result.error).toBeUndefined()
    const message = request?.messages[0]
    expect(message).toMatchObject({ role: 'user' })
    expect(message).not.toHaveProperty('images')
    expect(request?.system).toContain('NO rendered screenshot is attached')
    expect(message?.role === 'user' ? message.text : '').toContain('No image is attached')
  })
})
