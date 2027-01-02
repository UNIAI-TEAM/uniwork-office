// @vitest-environment jsdom
// UNI-3062: which AI panel Word shows. A rename must not take the Mind, and its turn, away.
import { afterEach, describe, expect, it } from 'vitest'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'

import { useMindHost } from '../src/renderer/ai/use-mind-host'

const HOST = { id: 'host' }
const seen: unknown[] = []

function Probe({ path }: { path: string | null | undefined }) {
  seen.push(useMindHost(path))
  return null
}

const root = createRoot(document.createElement('div'))
const show = (path: string | null | undefined) =>
  act(async () => root.render(createElement(Probe, { path })))

afterEach(() => {
  delete (window as unknown as { desktop?: unknown }).desktop
})

describe('useMindHost', () => {
  it('keeps the host over a rename, and leaves a document without a path to the earlier panel', async () => {
    ;(window as unknown as { desktop: unknown }).desktop = {
      mindHost: async (path: string) => (path.startsWith('web:one/') ? HOST : null),
      mindKey: (path: string) => path.split('/')[0],
    }
    await show(undefined)
    expect(seen.at(-1)).toBeNull()
    await show('web:one/Old.docx')
    expect(seen.at(-1)).toBe(HOST)

    seen.length = 0
    await show('web:one/New.docx')
    expect(seen).toEqual([HOST])

    seen.length = 0
    await show('web:two/Other.docx')
    expect(seen).not.toContain(HOST)
    await show(null)
    expect(seen.at(-1)).toBeUndefined()
  })
})
