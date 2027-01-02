/** Compare is not offered where no result of it can be shown. */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'
import { Editor } from '@tiptap/core'
import { Ribbon } from '../src/renderer/components/Ribbon'
import { computeFormatState } from '../src/renderer/components/ribbon-format-state'
import { editorExtensions } from '../src/renderer/editor/extensions'
import { t } from '../src/renderer/i18n/locale'
import { resetCapabilitiesForTest } from '../src/renderer/capabilities'
import { ribbonProps } from './helpers/ribbon-props'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const host_ = window as unknown as { desktop?: unknown }

afterEach(() => {
  delete host_.desktop
  resetCapabilitiesForTest()
  document.body.innerHTML = ''
})

async function compareButton(editable: boolean, resultTabs: boolean) {
  host_.desktop = { capabilities: { platform: 'web', resultTabs } }
  resetCapabilitiesForTest()
  const editor = new Editor({
    element: document.createElement('div'),
    extensions: editorExtensions,
    editable,
  })
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  await act(async () =>
    root.render(
      createElement(Ribbon, {
        ...ribbonProps(editor, computeFormatState(editor, undefined)),
        isProtected: !editable,
      } as never),
    ),
  )
  const button = (label: string) =>
    [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === label)
  await act(async () => button(t('ribbonTabReview'))!.click())
  const disabled = button(t('ribbonCompare'))!.disabled
  await act(async () => root.unmount())
  editor.destroy()
  return disabled
}

describe('Compare in the web frame', () => {
  it('is disabled when the document is read-only and no result tab can open', async () => {
    expect(await compareButton(false, false)).toBe(true)
  })

  it('stays on where either the document or a result tab can take the result', async () => {
    expect(await compareButton(true, false)).toBe(false)
    expect(await compareButton(false, true)).toBe(false)
  })
})
