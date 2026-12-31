/**
 * @vitest-environment jsdom
 *
 * UNI-3045: every entry of a row menu draws its mark before the words, as the web's
 * (doclist/row-menu-items.tsx).
 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FolderMenu } from '../src/renderer/src/uniwork-folders/FolderMenu'

const actEnvironment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
actEnvironment.IS_REACT_ACT_ENVIRONMENT = true

// the web's entries, the folder menus' "new" and the app's own offline, versions and logs
const IDS = [
  'open',
  'offline',
  'share',
  'share-contents',
  'copy-link',
  'star',
  'unstar',
  'new',
  'new-subfolder',
  'rename',
  'move',
  'duplicate',
  'shelve',
  'unshelve',
  'trash',
  'restore',
  'purge',
  'download',
  'versions',
  'logs',
  'details',
]

describe('FolderMenu icons', () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(async () => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    await act(async () => {
      root.render(
        createElement(FolderMenu, {
          label: 'Thao tác',
          items: [...IDS, 'f-123'].map((id) => ({ id, label: id, onSelect: () => {} })),
          open: true,
          onOpenChange: () => {},
          dataFor: 'row',
        }),
      )
    })
  })

  afterEach(async () => {
    await act(async () => {
      root.unmount()
    })
    host.remove()
  })

  const entry = (id: string) => document.querySelector(`[data-folder-action="${id}"]`)!

  it.each(IDS)('%s has a mark that says nothing to a screen reader', (id) => {
    const icon = entry(id).querySelector('svg')
    expect(icon?.getAttribute('aria-hidden')).toBe('true')
    expect(entry(id).textContent).toBe(id)
  })

  it('an entry named by a record (a hidden crumb) has none', () => {
    expect(entry('f-123').querySelector('svg')).toBeNull()
  })
})
