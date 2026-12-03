// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { withAttachedSkills } from '@genoffice/agent-core'
import {
  useSkillAttachments,
  type PreparedSkillMessage,
  type SkillAttachmentApi,
} from '../src/skill-attachments'

const flush = () =>
  act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
const deferred = <T,>() => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}
let root: Root | undefined
let container: HTMLDivElement | undefined
let state: ReturnType<typeof useSkillAttachments>
let allowed = true
function mount(api: SkillAttachmentApi, enabled = true) {
  allowed = true
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  function Harness() {
    state = useSkillAttachments({ api: () => api, enabled, canSend: () => allowed })
    return null
  }
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  act(() => root!.render(createElement(Harness)))
}
const api = (read = vi.fn(async () => 'Use clear headings.')): SkillAttachmentApi => ({
  skillsList: async () => [{ name: 'outline', description: 'Clear headings' }],
  skillText: read,
})
afterEach(() => {
  act(() => root?.unmount())
  container?.remove()
  root = undefined
})

describe('per-message installed skill preparation', () => {
  it('keeps ordered selections bounded and consumes only a submitted message', async () => {
    const read = vi.fn(async (name: string) => `Guidance for ${name}.`)
    mount(api(read))
    act(() => {
      for (const name of ['outline', 'tone', 'tables', 'summary']) state.toggle(name)
    })
    expect(state.selected).toEqual(['outline', 'tone', 'tables'])
    const submit = vi.fn(() => true)
    act(() => {
      state.send('Draft the report', submit)
    })
    await flush()
    const prepared = submit.mock.calls[0]![0] as PreparedSkillMessage
    expect(prepared.instruction).toContain('<skill name="outline">')
    expect(prepared.instruction).toContain('User request:\nDraft the report')
    expect(prepared.names).toEqual(['outline', 'tone', 'tables'])
    expect(state.selected).toEqual([])
  })

  it('Stop during a skill read prevents sending and retains the draft selection', async () => {
    const read = deferred<string>()
    mount(api(vi.fn(() => read.promise)))
    act(() => state.toggle('outline'))
    const submit = vi.fn()
    act(() => {
      state.send('Draft the report', submit)
    })
    expect(state.preparing).toBe(true)
    await flush()
    act(() => state.cancel())
    await act(async () => read.resolve('Use clear headings.'))
    expect(submit).not.toHaveBeenCalled()
    expect(state.selected).toEqual(['outline'])
    expect(state.preparing).toBe(false)
  })

  it('Stop also invalidates the ticket during the app remaining preparation', async () => {
    mount(api())
    act(() => state.toggle('outline'))
    let prepared: PreparedSkillMessage | undefined
    act(() => {
      state.send('Draft the report', (value) => {
        prepared = value
        return true
      })
    })
    await flush()
    expect(prepared?.isCurrent()).toBe(true)
    act(() => state.cancel())
    expect(prepared?.isCurrent()).toBe(false)
  })

  it('retains the draft when the guarded catalog denies a read', async () => {
    mount(
      api(
        vi.fn(async () => {
          throw new Error('ipc_sender_refused')
        }),
      ),
    )
    act(() => state.toggle('outline'))
    let draft = 'Draft the report'
    const submit = vi.fn(() => {
      draft = ''
      return true
    })
    act(() => {
      state.send(draft, submit)
    })
    await flush()
    expect(submit).not.toHaveBeenCalled()
    expect(draft).toBe('Draft the report')
    expect(state.selected).toEqual(['outline'])
    expect(state.error).toBe('ipc_sender_refused')
  })

  it('uses the 8000-rune cap on the complete instruction and retains oversized drafts', async () => {
    const body = 'Use clear headings.'
    mount(api(vi.fn(async () => body)))
    act(() => state.toggle('outline'))
    const overhead = [...withAttachedSkills('', [{ name: 'outline', body }])].length
    const valid = '💡'.repeat(8000 - overhead)
    const submit = vi.fn(() => true)
    act(() => {
      state.send(valid, submit)
    })
    await flush()
    expect(submit).toHaveBeenCalledOnce()
    act(() => state.toggle('outline'))
    act(() => {
      state.send(valid + 'a', submit)
    })
    await flush()
    expect(submit).toHaveBeenCalledOnce()
    expect(state.tooLong).toBe(true)
    expect(state.selected).toEqual(['outline'])
  })

  it('rechecks the disclosure or permission gate after reading', async () => {
    const read = deferred<string>()
    mount(api(vi.fn(() => read.promise)))
    act(() => state.toggle('outline'))
    const submit = vi.fn()
    act(() => {
      state.send('Draft the report', submit)
    })
    await flush()
    allowed = false
    await act(async () => read.resolve('Use clear headings.'))
    expect(submit).not.toHaveBeenCalled()
    expect(state.selected).toEqual(['outline'])
  })

  it('does not expose or read installed skills on an unsupported hosted bridge', () => {
    const read = vi.fn(async () => 'Use clear headings.')
    mount(api(read), false)
    expect(state.enabled).toBe(false)
    const submit = vi.fn(() => true)
    act(() => {
      state.send('Draft the report', submit)
    })
    expect(submit).toHaveBeenCalledWith()
    expect(read).not.toHaveBeenCalled()
  })

  it('retains selections when the app refuses to begin and clears them on new chat', async () => {
    mount(api())
    act(() => state.toggle('outline'))
    act(() => {
      state.send('Draft the report', () => false)
    })
    await flush()
    expect(state.selected).toEqual(['outline'])
    act(() => state.clear())
    expect(state.selected).toEqual([])
  })

  it('restores consumed skill chips when the backend refuses the question', async () => {
    mount(api())
    act(() => state.toggle('outline'))
    let prepared: PreparedSkillMessage | undefined
    act(() => {
      state.send('Draft the report', (value) => {
        prepared = value
        return true
      })
    })
    await flush()
    expect(state.selected).toEqual([])
    act(() => prepared?.restore())
    expect(state.selected).toEqual(['outline'])
  })

  it('does not submit after the panel unmounts', async () => {
    const read = deferred<string>()
    mount(api(vi.fn(() => read.promise)))
    act(() => state.toggle('outline'))
    const submit = vi.fn()
    act(() => {
      state.send('Draft the report', submit)
    })
    await flush()
    act(() => root?.unmount())
    root = undefined
    await act(async () => read.resolve('Use clear headings.'))
    expect(submit).not.toHaveBeenCalled()
  })
})
