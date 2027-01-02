// UNI-3062: the two long writers, as the earlier panel and the Mind panel both run them.
import { describe, expect, it, vi } from 'vitest'
import type {
  AgentStreamCallbacks,
  AgentStreamRequest,
  AgentTransport,
} from '@genoffice/agent-core'
import { writeBrief, writePage } from '../src/renderer/ai/writers'

const PAGE = '<!doctype html>\n<html><body><p>x</p></body></html>'
const PICTURE = `data:image/png;base64,${'A'.repeat(64)}`

const text = (reply: string) => (cb: AgentStreamCallbacks) => {
  cb.onDelta?.(reply)
  cb.onDone?.({ stopReason: 'end_turn' } as never)
}
const broken = (reply: string) => (cb: AgentStreamCallbacks) => {
  if (reply) cb.onDelta?.(reply)
  cb.onError?.('lost')
}

function transport(...scripts: Array<(cb: AgentStreamCallbacks) => void>) {
  const requests: AgentStreamRequest[] = []
  const made: AgentTransport = {
    stream: (req, cb) => {
      requests.push(req)
      queueMicrotask(() => scripts.shift()?.(cb))
      return { cancel: () => {} }
    },
  }
  return { made, requests }
}

const spec = { kind: 'content', plan: `Show ${PICTURE}`, instruction: 'write' } as const

const options = (t: AgentTransport) => ({
  transport: t,
  lang: 'vi' as const,
  preview: vi.fn(),
  onLines: vi.fn(),
  askKeep: vi.fn(async () => true),
})

describe('the page writer', () => {
  it('sets a picture’s bytes aside, and puts them where it wrote the picture', async () => {
    const t = transport(text(PAGE.replace('x', '<img src="mind-picture:1">')))
    const result = await writePage(spec, options(t.made))

    expect(JSON.stringify(t.requests[0])).not.toContain('base64')
    expect(JSON.stringify(t.requests[0])).toContain('mind-picture:1')
    expect(result.html).toContain(`<img src="${PICTURE}">`)
  })

  it('names the Mind turn it works for, and then is not asked again', async () => {
    const t = transport(broken(''), text(PAGE))
    const result = await writePage(spec, { ...options(t.made), mindTurn: 'T1' })

    expect(t.requests).toHaveLength(1)
    expect(t.requests[0]?.writer?.mindTurn).toBe('T1')
    expect(result.ok).toBe(false)
  })

  it('tries an empty reply once more outside a turn', async () => {
    const t = transport(broken(''), text(PAGE))
    const result = await writePage(spec, options(t.made))

    expect(t.requests).toHaveLength(2)
    expect(t.requests[0]?.writer).not.toHaveProperty('mindTurn')
    expect(result).toEqual({ ok: true, html: PAGE })
  })

  it.each([true, false])('asks about a page that stopped part way (kept: %s)', async (keep) => {
    const t = transport(broken('<!doctype html>\n<html><body>half'))
    const o = { ...options(t.made), askKeep: vi.fn(async () => keep) }
    const result = await writePage(spec, o)

    expect(o.askKeep).toHaveBeenCalledWith(2)
    expect(result.ok).toBe(keep)
    expect(o.preview).toHaveBeenLastCalledWith(null)
  })
})

describe('the brief writer', () => {
  const messages = [{ role: 'user' as const, text: `Dùng ${PICTURE}` }]

  it('sets a picture’s bytes aside, and gives them back in the brief', async () => {
    const t = transport(text('{"core_hook":"mind-picture:1"}'))
    const result = await writeBrief({ mode: 'new' }, messages, {
      transport: t.made,
      lang: 'vi',
    })

    expect(JSON.stringify(t.requests[0])).not.toContain('base64')
    expect(result).toEqual({ ok: true, raw: { core_hook: PICTURE } })
  })

  it('names the Mind turn it works for, and then is not asked again', async () => {
    const t = transport(broken(''), text('{}'))
    await writeBrief({ mode: 'new' }, messages, { transport: t.made, lang: 'vi', mindTurn: 'T1' })

    expect(t.requests).toHaveLength(1)
    expect(t.requests[0]?.writer?.mindTurn).toBe('T1')
  })
})
