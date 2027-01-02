// @vitest-environment jsdom
// UNI-3062: a picture Mind makes or finds during a turn ends up in the document. The real panel,
// turn, tools, editor history and docx save; only the server, the download and the decoder stand in.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { Editor } from '@tiptap/core'
import { createImageUrlRegistry, type ImageUrlRegistry } from '@genoffice/agent-core'
import { parseDocx } from '@genoffice/docx-engine'
import JSZip from 'jszip'

import { ack } from '../../../packages/ui/src/ai-uniwork-composer/ack-store'
import { answer, clientTools, fakeHost } from '../../../packages/ui/tests/mind-document-kit'
import { buildDocx } from '../../../packages/docx-engine/tests/helpers/build-docx'
import { DocsMindPanel } from '../src/renderer/ai/DocsMindPanel'
import {
  createMindImageUrls,
  MAX_MIND_PICTURE_BYTES,
  MIND_PICTURE_REFUSAL,
} from '../src/renderer/ai/mind-images'
import { executeTool, type AiDocExtras } from '../src/renderer/ai/tools'
import { blocksToPmDoc } from '../src/renderer/editor/convert'
import { editorExtensions } from '../src/renderer/editor/extensions'
import { buildDocBytes, type FileActionContext } from '../src/renderer/file-actions'
import type { AiSettings } from '../src/shared/ipc'

const settings: AiSettings = { provider: 'uniwork', providers: {} }

const PICTURE_ID = '01KABCDEFGHJKMNPQRSTVWXYZ0'
const ADDRESS = `mind-image:${PICTURE_ID}`
const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
const FOUND = 'https://img.example/found.png'

let root: Root
let el: HTMLDivElement
let editor: Editor
const realImage = globalThis.Image

/** jsdom decodes nothing: every picture reads as 2 x 1 */
class StandInImage {
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  naturalWidth = 2
  naturalHeight = 1
  set src(_url: string) {
    queueMicrotask(() => this.onload?.())
  }
}

beforeAll(() => {
  Element.prototype.scrollTo ??= () => {}
})
beforeEach(() => {
  globalThis.Image = StandInImage as unknown as typeof Image
  ;(window as unknown as { uniworkCloudStatus: unknown }).uniworkCloudStatus = {
    get: async () => ({ signedIn: true, accountId: 'a', orgId: 'o', orgName: 'O' }),
  }
  ack({ account: 'a', org: 'o' })
  el = document.createElement('div')
  document.body.append(el)
  root = createRoot(el)
})
afterEach(() => {
  act(() => root.unmount())
  el.remove()
  editor.destroy()
  vi.useRealTimers()
  globalThis.Image = realImage
  delete (window as unknown as { desktop?: unknown }).desktop
})

const settle = async () => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(50)
  })
}

async function openDocument() {
  const source = await buildDocx({ bodyXml: '<w:p><w:r><w:t>Before</w:t></w:r></w:p>' })
  const parsed = await parseDocx(source)
  editor = new Editor({
    element: document.createElement('div'),
    extensions: editorExtensions,
    content: blocksToPmDoc(parsed.blocks) as never,
  })
  return parsed
}

type Parsed = Awaited<ReturnType<typeof openDocument>>

/** the file as the app's own save would write it now */
async function savedFile(parsed: Parsed) {
  const bytes = await buildDocBytes({
    doc: { parsed },
    editor,
    inkAnnotations: [],
    sectionsDirty: [],
    pgNumDirtySections: [],
    sections: [],
    sectionHfEdits: {},
    hfLinks: {},
    styleUpserts: {},
  } as unknown as FileActionContext)
  const zip = await JSZip.loadAsync(bytes!)
  const parts = Object.values(zip.files).filter((f) => !f.dir)
  const xml = await Promise.all(
    parts.filter((f) => /\.(xml|rels)$/.test(f.name)).map((f) => f.async('string')),
  )
  const media = await Promise.all(
    parts.filter((f) => f.name.startsWith('word/media/')).map((f) => f.async('base64')),
  )
  return {
    media,
    xml: xml.join('\n'),
    body: await zip.file('word/document.xml')!.async('string'),
  }
}

/** one turn of the panel in which the server asks for `calls` */
async function askMind(
  parsed: Parsed,
  calls: { id: string; name: string; input: Record<string, unknown> }[],
) {
  const { host, server } = fakeHost({}, [{ frames: [clientTools(1, 1, calls)] }])
  server.segments[1] = [answer('Done.')]
  server.picture = { mime: 'image/png', data: PNG }
  // the panel's clock only: the docx zip needs the real one
  vi.useFakeTimers()
  await act(async () =>
    root.render(
      createElement(DocsMindPanel, {
        editor,
        blocks: parsed.blocks,
        settings,
        host,
        documentName: 'Report.docx',
      }),
    ),
  )
  await settle()
  const box = el.querySelector('textarea')!
  await act(async () => {
    const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
    set.call(box, 'Add a picture')
    box.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => {
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  })
  await settle()
  await settle()
  vi.useRealTimers()
  return server
}

const pictures = (): number => {
  let found = 0
  editor.state.doc.descendants((node) => {
    const url = node.attrs.dataUrl ?? node.attrs.imageDataUrl
    if (typeof url === 'string' && url.startsWith('data:image/')) found++
  })
  return found
}

async function pressCtrlZ() {
  await act(async () => {
    editor.view.dom.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }),
    )
  })
}

describe('a picture in a Mind turn on Word', () => {
  it.each(['insert_image', 'insert_picture'])(
    'a generated picture ends up in the document, one Ctrl+Z takes it out, and the saved file holds the picture and no mind-image: address (%s)',
    async (tool) => {
      const fetchImage = vi.fn(async () => null)
      ;(window as unknown as { desktop: unknown }).desktop = { fetchImage }
      const parsed = await openDocument()
      const before = editor.state.doc

      const server = await askMind(parsed, [{ id: 'a', name: tool, input: { url: ADDRESS } }])

      expect(server.pictures).toEqual([PICTURE_ID])
      expect(server.sent[0]!.results[0]!.content).toMatch(/^Inserted/)
      expect(JSON.stringify(server.sent)).not.toContain('data:image')
      expect(fetchImage).not.toHaveBeenCalled()
      expect(pictures()).toBe(1)

      const saved = await savedFile(parsed)
      expect(saved.media).toEqual([PNG])
      expect(saved.body).toContain('<a:blip r:embed=')
      expect(saved.xml).not.toContain('mind-image:')
      expect(saved.xml).not.toContain('data:image')

      await pressCtrlZ()
      expect(pictures()).toBe(0)
      expect(editor.state.doc.textContent).toBe('Before')
      expect(editor.state.doc.childCount).toBe(before.childCount)
      const undone = await savedFile(parsed)
      expect(undone.body).not.toContain('<a:blip')
      expect(undone.media).toEqual([])
    },
  )

  it.each(['insert_image', 'insert_picture'])(
    'a picture found on the web goes in, without the window holding a list of addresses (%s)',
    async (tool) => {
      const fetchImage = vi.fn(async () => ({ base64: PNG, mime: 'image/png' }))
      ;(window as unknown as { desktop: unknown }).desktop = { fetchImage }
      const parsed = await openDocument()

      await askMind(parsed, [{ id: 'a', name: tool, input: { url: FOUND } }])

      expect(fetchImage).toHaveBeenCalledWith(FOUND)
      expect(pictures()).toBe(1)
      expect((await savedFile(parsed)).media).toEqual([PNG])
    },
  )
})

describe('the limits of a data: picture in Word', () => {
  const run = async (name: string, url: string, rule: ImageUrlRegistry) => {
    await openDocument()
    const watermark = vi.fn(() => null)
    const execution = await executeTool(
      editor,
      { id: 't', name, input: name === 'set_watermark' ? { image: url } : { url } },
      { bullet: null, ordered: null },
      undefined,
      undefined,
      null,
      undefined,
      undefined,
      undefined,
      undefined,
      { watermark: { set: watermark } } as unknown as AiDocExtras,
      undefined,
      undefined,
      rule,
    )
    expect(pictures()).toBe(0)
    expect(watermark).not.toHaveBeenCalled()
    return execution.output
  }

  /** these are `image/` addresses, which every tool's own shape rule lets through */
  const BAD = [
    ['an SVG', `data:image/svg+xml;base64,${PNG}`],
    ['not base64', 'data:image/png,%89PNG'],
    [
      'too big',
      `data:image/png;base64,${'A'.repeat(Math.ceil(MAX_MIND_PICTURE_BYTES / 3) * 4 + 4)}`,
    ],
  ] as const

  it.each(['insert_image', 'insert_picture', 'set_watermark'])(
    '%s takes no data: address that is not a picture of a sane size',
    async (name) => {
      for (const [why, url] of BAD) {
        expect(await run(name, url, createMindImageUrls()), why).toBe(MIND_PICTURE_REFUSAL)
      }
    },
  )

  it.each(['insert_image', 'insert_picture', 'set_watermark'])(
    '%s takes no data: address of anything but a picture',
    async (name) => {
      const output = await run(name, `data:text/html;base64,${PNG}`, createMindImageUrls())
      expect(output).not.toMatch(/^Inserted|watermark set/)
    },
  )

  it('insert_image reads no data: address outside a Mind turn, whatever the allow list says', async () => {
    const anything = createImageUrlRegistry({ enforce: () => false })
    expect(await run('insert_image', `data:image/png;base64,${PNG}`, anything)).toBe('invalid url')
  })
})
