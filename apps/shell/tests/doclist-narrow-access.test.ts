/**
 * @vitest-environment jsdom
 *
 * UNI-3045: until the "Ai thấy" column joins the table, the line under the name says who sees the
 * document, as the web's narrow line does: nothing for the plain home workspace (except under
 * Chia sẻ › Bởi tôi, where it is the answer asked for), nothing in Thùng rác, nothing for a folder.
 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { columnsFor } from '../src/renderer/src/doclist/columns'
import { DocRow, type DocRowProps } from '../src/renderer/src/doclist/DocRow'
import { LocaleProvider } from '../src/renderer/src/locale'
import type { DocumentsHomeDoc } from '../src/renderer/src/uniwork-home/documents-home-model'

const actEnvironment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
actEnvironment.IS_REACT_ACT_ENVIRONMENT = true

const PLAIN = {
  homeWorkspace: true,
  users: 0,
  workspaces: 0,
  organization: false,
  publicLink: false,
}

describe('the line under the name while the table has no "Ai thấy" column', () => {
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

  const base = {
    id: 'd1',
    workspaceId: 'ws-1',
    title: 'Plan.docx',
    format: 'docx',
    updatedAt: '2026-10-01T00:00:00Z',
    kind: 'file',
    parentId: null,
    archived: false,
    visibility: 'workspace',
    shareScope: { ...PLAIN, users: 1 },
  } as unknown as DocumentsHomeDoc

  const line = (
    over: Partial<DocumentsHomeDoc> = {},
    screen: DocRowProps['screen'] = 'workspace',
    columns: DocRowProps['columns'] = ['name', 'updated', 'actions'],
  ) => {
    act(() =>
      root.render(
        createElement(
          LocaleProvider,
          null,
          createElement(DocRow, {
            doc: { ...base, ...over } as DocumentsHomeDoc,
            screen,
            columns,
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
        ),
      ),
    )
    return host.querySelector<HTMLElement>('[data-col="name"] .dh-doc-who')
  }

  it('says who sees it, with the mark of the first part and the whole text as its tooltip', () => {
    const who = line()
    expect(who?.textContent).toBe('Workspace, 1 person')
    expect(who?.title).toBe('Workspace, 1 person')
    expect(who?.querySelector('svg')).not.toBeNull()
  })

  it('says nothing for the plain home workspace, or for a workspace row with no known scope', () => {
    expect(line({ shareScope: PLAIN })).toBeNull()
    expect(line({ shareScope: undefined })).toBeNull()
  })

  it('says a private document is private', () => {
    expect(line({ visibility: 'private', shareScope: undefined })?.textContent).toBe('Private')
  })

  it('says even the plain home workspace under Shared by me', () => {
    expect(line({ shareScope: PLAIN }, 'shared-by-me')?.textContent).toBe('Workspace')
  })

  it('is not there beside the column, in the trash, for a folder or in the device list', () => {
    expect(line({}, 'workspace', columnsFor('workspace'))).toBeNull()
    expect(line({}, 'trash')).toBeNull()
    expect(line({ kind: 'folder' } as Partial<DocumentsHomeDoc>)).toBeNull()
    expect(line({}, 'device')).toBeNull()
  })
})
