/** Crop is not offered where its bitmap would take the place of a picture's SVG. */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { NodeSelection } from '@tiptap/pm/state'
import { describe, expect, it } from 'vitest'
import { Ribbon } from '../src/renderer/components/Ribbon'
import { computeFormatState } from '../src/renderer/components/ribbon-format-state'
import { t } from '../src/renderer/i18n/locale'
import { openXml } from './helpers/hidden-editor'
import { ribbonProps } from './helpers/ribbon-props'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEElEQVR42mNkYGD4z8DAwAAABQABAfmB5wAAAABJRU5ErkJggg=='
const SVG = `data:image/svg+xml;base64,${btoa('<svg xmlns="http://www.w3.org/2000/svg" width="2" height="1"/>')}`

async function cropButton(vector: { url: string; for: string } | null) {
  const { editor } = await openXml('<w:p><w:r><w:t>Here</w:t></w:r></w:p>')
  const node = editor.schema.nodes.docInlineImage!.create({
    dataUrl: PNG,
    vector,
    widthPx: 2,
    heightPx: 1,
  })
  editor.view.dispatch(editor.state.tr.insert(1, node))
  editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, 1)))
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  const props = ribbonProps(editor, computeFormatState(editor, undefined))
  await act(async () => root.render(createElement(Ribbon, props as never)))
  const button = (label: string) =>
    [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === label)
  const tab = button(t('ribbonTabPictureFormat'))
  if (tab) await act(async () => tab.click())
  const disabled = button(t('ribbonCrop'))!.disabled
  await act(async () => root.unmount())
  host.remove()
  editor.destroy()
  return disabled
}

describe('crop of a picture with a vector part', () => {
  it('is disabled for an SVG picture', async () => {
    expect(await cropButton({ url: SVG, for: PNG })).toBe(true)
  })

  it('stays on for a bitmap', async () => {
    expect(await cropButton(null)).toBe(false)
  })
})
