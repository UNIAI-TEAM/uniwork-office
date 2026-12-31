/**
 * @vitest-environment jsdom
 *
 * UNI-3045: a person's initials take the colour their id picks wherever a list names them, as the
 * web's; the sharer, the shelver and a source file's owner were left gray.
 */
import { act, createElement, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { columnsFor } from '../src/renderer/src/doclist/columns'
import { DocRow } from '../src/renderer/src/doclist/DocRow'
import { LocaleProvider } from '../src/renderer/src/locale'
import type { DocumentsHomeDoc } from '../src/renderer/src/uniwork-home/documents-home-model'
import { DocumentsSourceRow } from '../src/renderer/src/uniwork-home/DocumentsSourceRow'
import type { UniworkSourceFile } from '../src/shared/home-api'

const actEnvironment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
actEnvironment.IS_REACT_ACT_ENVIRONMENT = true

describe('the faces a list draws are tinted by the person', () => {
  let host: HTMLDivElement
  let root: Root
  beforeEach(() => {
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
  })
  afterEach(() => {
    act(() => root.unmount())
    host.remove()
  })

  const draw = (element: ReactElement) =>
    act(() => root.render(createElement(LocaleProvider, null, element)))
  const tint = (col: string) =>
    host.querySelector(`[data-col="${col}"] .dh-avatar`)?.getAttribute('data-tint')

  const row = (over: Partial<DocumentsHomeDoc>, screen: 'shared' | 'shelved') =>
    draw(
      createElement(DocRow, {
        doc: {
          id: 'd1',
          workspaceId: 'ws-1',
          title: 'Plan.docx',
          updatedAt: '2026-10-01T00:00:00Z',
          kind: 'file',
          parentId: null,
          ...over,
        } as unknown as DocumentsHomeDoc,
        screen,
        columns: columnsFor(screen),
        now: new Date('2026-10-21T05:00:00Z'),
        selected: false,
        onSelectedChange: () => undefined,
        opening: false,
        subline: null,
        rename: null,
        menu: [],
        menuOpen: false,
        onMenuOpenChange: () => undefined,
        onOpen: () => undefined,
      }),
    )

  it('tints who shared the row', () => {
    row({ shared: { at: '2026-10-19T00:00:00Z', byId: 'u-quan', byName: 'Trần Quân' } }, 'shared')
    expect(tint('shared')).toBeTruthy()
  })

  it('tints who shelved the row', () => {
    row(
      { shelvedAt: '2026-10-19T00:00:00Z', shelvedById: 'u-lan', shelvedByName: 'Lan Anh' },
      'shelved',
    )
    expect(tint('shelved')).toBeTruthy()
  })

  it("tints a source file's owner", () => {
    draw(
      createElement(DocumentsSourceRow, {
        source: {
          id: 's1',
          name: 'Lich.pdf',
          extension: 'pdf',
          parent: { kind: 'chat_channel', title: 'Kinh doanh' },
          updatedAt: '2026-10-19T00:00:00Z',
          owner: { id: 'u-lan', name: 'Lan Anh' },
        } as unknown as UniworkSourceFile,
        columns: ['name', 'editor', 'updated', 'actions'],
        menuOpen: false,
        onMenuOpenChange: () => undefined,
        onOpen: () => undefined,
        onDownload: () => undefined,
      }),
    )
    expect(tint('editor')).toBeTruthy()
  })
})
