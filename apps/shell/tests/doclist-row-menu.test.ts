import { describe, expect, it, vi } from 'vitest'
import {
  buildRowMenu,
  type RowMenuActionId,
  type RowMenuItem,
} from '../src/renderer/src/doclist/row-menu'
import type { DocListScreen } from '../src/renderer/src/doclist/columns'
import type { DocumentsHomeDoc } from '../src/renderer/src/uniwork-home/documents-home-model'
import type { StringKey } from '../src/renderer/src/locale'

const doc = (partial: Partial<DocumentsHomeDoc> = {}): DocumentsHomeDoc => ({
  id: 'd1',
  workspaceId: 'ws-1',
  title: 'Kế hoạch.docx',
  format: 'docx',
  updatedAt: '2026-10-21T02:00:00.000Z',
  kind: 'file',
  parentId: null,
  ...partial,
})

/** a host that can run every phase-1 action */
const ALL: RowMenuActionId[] = [
  'open',
  'offline',
  'copy-link',
  'rename',
  'move',
  'shelve',
  'unshelve',
  'trash',
  'restore',
  'details',
]

function menu(
  screen: DocListScreen,
  d: DocumentsHomeDoc,
  opts: { run?: RowMenuActionId[]; offlineLabel?: string | null } = {},
): RowMenuItem[] {
  const run: Partial<Record<RowMenuActionId, () => void>> = {}
  for (const id of opts.run ?? ALL) run[id] = vi.fn()
  return buildRowMenu({
    screen,
    doc: d,
    run,
    offlineLabel: opts.offlineLabel === undefined ? 'Dùng khi không có mạng' : opts.offlineLabel,
    label: (key: StringKey) => key,
  })
}
const ids = (items: RowMenuItem[]) => items.map((i) => i.id)

const MANAGER = doc({ canEdit: true, canManage: true, myLevel: 'manage' })

describe('row menu: item order on the shared rules (UNI-2047 A4)', () => {
  it.each<DocListScreen>(['workspace', 'recent', 'shared', 'shared-by-me'])(
    '%s: Open, offline, Copy link | Rename, Move | Shelve, Trash',
    (screen) => {
      expect(ids(menu(screen, MANAGER))).toEqual([
        'open',
        'offline',
        'copy-link',
        'rename',
        'move',
        'shelve',
        'trash',
      ])
    },
  )

  it('draws the rules groups: open+offline | link | edit | keep', () => {
    const items = menu('workspace', MANAGER)
    const groups = items.map((i) => i.group)
    // non-decreasing: a group never comes back
    expect([...groups].sort((a, b) => a - b)).toEqual(groups)
    expect(new Set(groups).size).toBeGreaterThanOrEqual(3)
    const of = (id: string) => items.find((i) => i.id === id)!.group
    expect(of('open')).toBe(of('offline'))
    expect(of('copy-link')).not.toBe(of('open'))
    expect(of('rename')).toBe(of('move'))
    expect(of('shelve')).toBe(of('trash'))
    expect(of('rename')).not.toBe(of('shelve'))
  })

  it('shelved: Open, Unshelve | Move to trash', () => {
    const items = menu('shelved', doc({ canManage: true, shelvedAt: '2026-10-20T00:00:00.000Z' }))
    expect(ids(items)).toEqual(['open', 'unshelve', 'trash'])
    expect(items[1]!.group).toBe(items[0]!.group)
    expect(items[2]!.group).toBeGreaterThan(items[1]!.group)
  })

  it('trash: Restore, Details (no permanent delete: the app has no such action yet)', () => {
    expect(ids(menu('trash', doc({ canManage: true, archived: true })))).toEqual([
      'restore',
      'details',
    ])
  })

  it('uses the shared label keys, never a screen-private wording', () => {
    const items = menu('workspace', MANAGER)
    const label = (id: string) => items.find((i) => i.id === id)!.label
    expect(label('open')).toBe('dlActOpen')
    expect(label('copy-link')).toBe('dlActCopyLink')
    expect(label('rename')).toBe('dlActRename')
    expect(label('move')).toBe('dlActMove')
    expect(label('shelve')).toBe('dlActShelve')
    expect(label('trash')).toBe('dlActTrash')
    expect(label('offline')).toBe('Dùng khi không có mạng')
    expect(menu('shelved', doc({ canManage: true }))[1]!.label).toBe('dlActUnshelve')
    const trash = menu('trash', doc({ canManage: true, archived: true }))
    expect(trash.map((i) => i.label)).toEqual(['dlActRestore', 'dlActDetails'])
  })
})

describe('row menu: hidden by permission, never dead', () => {
  it('a viewer gets Open, offline and Copy link only', () => {
    const viewer = doc({ canEdit: false, canManage: false, myLevel: 'view' })
    expect(ids(menu('workspace', viewer))).toEqual(['open', 'offline', 'copy-link'])
  })

  it('an editor (not manager) cannot shelve or trash', () => {
    const editor = doc({ canEdit: true, canManage: false, myLevel: 'edit' })
    expect(ids(menu('workspace', editor))).toEqual([
      'open',
      'offline',
      'copy-link',
      'rename',
      'move',
    ])
  })

  it('shared with me: Shelve and Trash only with the manage right', () => {
    const edit = doc({ canEdit: true, canManage: false, myLevel: 'edit' })
    expect(ids(menu('shared', edit))).not.toContain('trash')
    expect(ids(menu('shared', edit))).not.toContain('shelve')
    expect(ids(menu('shared', MANAGER))).toEqual(expect.arrayContaining(['shelve', 'trash']))
  })

  it('a page has no offline file; a folder has no copy link, shelve or offline', () => {
    expect(ids(menu('workspace', { ...MANAGER, kind: 'page' }, { offlineLabel: null }))).toEqual([
      'open',
      'copy-link',
      'rename',
      'move',
      'shelve',
      'trash',
    ])
    expect(ids(menu('workspace', { ...MANAGER, kind: 'folder' }, { offlineLabel: null }))).toEqual([
      'open',
      'rename',
      'move',
      'trash',
    ])
  })

  it('a shelved search hit in a live list is read-only: no rename, move or shelve', () => {
    const hit = { ...MANAGER, shelvedAt: '2026-10-20T00:00:00.000Z' }
    expect(ids(menu('workspace', hit))).toEqual(['open', 'copy-link', 'trash'])
  })

  it('shelved list: nobody below manage can unshelve or trash; a folder never opens', () => {
    const edit = doc({ canEdit: true, canManage: false, myLevel: 'edit', shelvedAt: 'x' })
    expect(ids(menu('shelved', edit))).toEqual(['open'])
    const folder = doc({ kind: 'folder', canManage: true, shelvedAt: 'x' })
    expect(ids(menu('shelved', folder))).toEqual(['unshelve', 'trash'])
    // the admin scope of a restricted row counts as manage, as the shelf says today
    const admin = doc({ adminScope: true, shelvedAt: 'x' })
    expect(ids(menu('shelved', admin))).toEqual(['open', 'unshelve', 'trash'])
  })

  it('trash: Restore needs manage; Details stays for a reader', () => {
    expect(ids(menu('trash', doc({ archived: true, canManage: false })))).toEqual(['details'])
  })

  it('an archived row in any list behaves as the trash row', () => {
    expect(ids(menu('workspace', doc({ archived: true, canManage: true })))).toEqual([
      'restore',
      'details',
    ])
  })

  it('no dead item: an action the host cannot run leaves no entry', () => {
    const items = menu('workspace', MANAGER, { run: ['open', 'trash'], offlineLabel: null })
    expect(ids(items)).toEqual(['open', 'trash'])
    expect(menu('workspace', MANAGER, { run: [], offlineLabel: null })).toEqual([])
  })

  it('every entry runs its own handler and nothing else', () => {
    const run: Partial<Record<RowMenuActionId, () => void>> = {}
    const spies = new Map<RowMenuActionId, ReturnType<typeof vi.fn>>()
    for (const id of ALL) {
      const spy = vi.fn()
      spies.set(id, spy)
      run[id] = spy
    }
    const items = buildRowMenu({
      screen: 'workspace',
      doc: MANAGER,
      run,
      offlineLabel: null,
      label: (k) => k,
    })
    for (const item of items) {
      item.onSelect()
      expect(spies.get(item.id as RowMenuActionId)).toHaveBeenCalledTimes(1)
    }
    const called = [...spies.entries()].filter(([, s]) => s.mock.calls.length > 0).map(([id]) => id)
    expect(called.sort()).toEqual(ids(items).sort())
  })

  it('the offline toggle runs through the host (its own handler key)', () => {
    const offline = vi.fn()
    const items = buildRowMenu({
      screen: 'workspace',
      doc: MANAGER,
      run: { open: vi.fn(), offline },
      offlineLabel: 'Bỏ ghim ngoại tuyến',
      label: (k) => k,
    })
    items.find((i) => i.id === 'offline')!.onSelect()
    expect(offline).toHaveBeenCalledTimes(1)
  })
})

describe('row menu: the destructive item is last, red, and asks first', () => {
  it.each<[DocListScreen, DocumentsHomeDoc]>([
    ['workspace', MANAGER],
    ['recent', MANAGER],
    ['shared', MANAGER],
    ['shared-by-me', MANAGER],
    ['shelved', doc({ canManage: true, shelvedAt: 'x' })],
  ])('%s: Move to trash is the last entry, danger and confirm', (screen, d) => {
    const items = menu(screen, d)
    const last = items[items.length - 1]!
    expect(last.id).toBe('trash')
    expect(last.danger).toBe(true)
    expect(last.confirm).toBe(true)
    // it never shares a group with the safe entries before it except Shelve (live lists)
    expect(items.filter((i) => i.danger)).toHaveLength(1)
  })

  it('no other entry is danger or asks for a confirm', () => {
    for (const screen of ['workspace', 'shelved', 'trash'] as const) {
      const d =
        screen === 'trash'
          ? doc({ canManage: true, archived: true })
          : { ...MANAGER, canManage: true }
      for (const item of menu(screen, d)) {
        if (item.id !== 'trash') {
          expect(item.danger).toBeUndefined()
          expect(item.confirm).toBeUndefined()
        }
      }
    }
  })

  it('a menu without the trash right has no danger entry at all', () => {
    expect(menu('workspace', doc({ canEdit: true })).some((i) => i.danger)).toBe(false)
  })
})

// UNI-2078 slice 1: Make a copy (web row-menu id `duplicate`)
describe('row menu: Make a copy (UNI-2078)', () => {
  const WITH_COPY: RowMenuActionId[] = [...ALL, 'duplicate']
  const EDITOR = doc({ canEdit: true, myLevel: 'edit' })

  it('sits in the edit group right after Move, before Shelve and Trash', () => {
    const items = menu('workspace', MANAGER, { run: WITH_COPY })
    expect(ids(items)).toEqual([
      'open',
      'offline',
      'copy-link',
      'rename',
      'move',
      'duplicate',
      'shelve',
      'trash',
    ])
    const of = (id: string) => items.find((i) => i.id === id)!.group
    expect(of('duplicate')).toBe(of('move'))
  })

  it('uses the existing "Make a copy" label key and is neither danger nor confirm', () => {
    const item = menu('workspace', EDITOR, { run: WITH_COPY }).find((i) => i.id === 'duplicate')!
    expect(item.label).toBe('dlActDuplicate')
    expect(item.danger).toBeUndefined()
    expect(item.confirm).toBeUndefined()
  })

  it.each<DocListScreen>(['workspace', 'recent', 'shared', 'shared-by-me'])(
    '%s: an editor of a live file is offered it',
    (screen) => {
      expect(ids(menu(screen, EDITOR, { run: WITH_COPY }))).toContain('duplicate')
    },
  )

  it('is offered to an edit-level person who cannot manage', () => {
    expect(ids(menu('workspace', EDITOR, { run: WITH_COPY }))).toContain('duplicate')
  })

  it('is hidden for a view-level row and for an unknown level', () => {
    expect(
      ids(menu('workspace', doc({ canEdit: false, myLevel: 'view' }), { run: WITH_COPY })),
    ).not.toContain('duplicate')
    expect(ids(menu('workspace', doc(), { run: WITH_COPY }))).not.toContain('duplicate')
  })

  it.each(['folder', 'page'] as const)('is hidden for a %s', (kind) => {
    expect(ids(menu('workspace', { ...MANAGER, kind }, { run: WITH_COPY }))).not.toContain(
      'duplicate',
    )
  })

  it('is hidden for another module’s document (ownerKind set): the server needs the owner seam', () => {
    expect(
      ids(menu('workspace', { ...MANAGER, ownerKind: 'work_product' }, { run: WITH_COPY })),
    ).not.toContain('duplicate')
  })

  it('is hidden for a shelved row on the workspace screen and on the shelf screen', () => {
    const shelved = { ...MANAGER, shelvedAt: '2026-10-20T00:00:00Z' }
    expect(ids(menu('workspace', shelved, { run: WITH_COPY }))).not.toContain('duplicate')
    expect(ids(menu('shelved', MANAGER, { run: WITH_COPY }))).not.toContain('duplicate')
  })

  it('is hidden on the trash screen and for a trashed row anywhere', () => {
    expect(ids(menu('trash', MANAGER, { run: WITH_COPY }))).not.toContain('duplicate')
    expect(
      ids(menu('workspace', { ...MANAGER, archived: true }, { run: WITH_COPY })),
    ).not.toContain('duplicate')
  })

  it('has no entry when the host gives the menu no handler', () => {
    expect(ids(menu('workspace', MANAGER))).not.toContain('duplicate')
  })

  it('runs the handler on select', () => {
    const run = { open: vi.fn(), duplicate: vi.fn() }
    const items = buildRowMenu({
      screen: 'workspace',
      doc: EDITOR,
      run,
      offlineLabel: null,
      label: (key: StringKey) => key,
    })
    items.find((i) => i.id === 'duplicate')!.onSelect()
    expect(run.duplicate).toHaveBeenCalledTimes(1)
  })
})

// UNI-2078 slice 2: Delete forever (web row-menu id `purge`) on the trash rows
describe('row menu: Delete forever on the trash (UNI-2078)', () => {
  const trashRow = (partial: Partial<DocumentsHomeDoc> = {}) =>
    doc({ archived: true, canManage: true, myLevel: 'manage', ...partial })
  const withPurge = (screen: DocListScreen, d: DocumentsHomeDoc) =>
    menu(screen, d, { run: [...ALL, 'purge'], offlineLabel: null })

  it('trash: Restore, Details | Delete forever, the purge in its own group after a divider', () => {
    const items = withPurge('trash', trashRow())
    expect(ids(items)).toEqual(['restore', 'details', 'purge'])
    expect(items[2]!.group).toBeGreaterThan(items[1]!.group)
    expect(items[0]!.group).toBe(items[1]!.group)
  })

  it('uses the existing "Delete permanently" label key, is danger and asks first', () => {
    const purge = withPurge('trash', trashRow()).find((i) => i.id === 'purge')!
    expect(purge.label).toBe('dlActPurge')
    expect(purge.danger).toBe(true)
    expect(purge.confirm).toBe(true)
  })

  it('is offered to a manager', () => {
    expect(ids(withPurge('trash', trashRow()))).toContain('purge')
  })

  it('is offered to an admin_scope row below manage (decision Q4), which still cannot restore', () => {
    const admin = trashRow({ canManage: false, myLevel: 'view', adminScope: true })
    expect(ids(withPurge('trash', admin))).toEqual(['details', 'purge'])
  })

  it.each([
    ['edit', { canManage: false, canEdit: true, myLevel: 'edit' }],
    ['view', { canManage: false, canEdit: false, myLevel: 'view' }],
    ['unknown', { canManage: false, canEdit: undefined, myLevel: undefined }],
  ] as const)('is hidden for a %s-level row with no admin scope', (_name, extra) => {
    expect(ids(withPurge('trash', trashRow(extra)))).toEqual(['details'])
  })

  it('adminScope false is no scope', () => {
    const none = trashRow({ canManage: false, adminScope: false })
    expect(ids(withPurge('trash', none))).toEqual(['details'])
  })

  it('a trashed row listed anywhere (a search hit) behaves as the trash row', () => {
    expect(ids(withPurge('workspace', trashRow()))).toEqual(['restore', 'details', 'purge'])
  })

  it('is never offered on a live row, the shelf or a folder-less live menu', () => {
    for (const screen of ['workspace', 'recent', 'shared', 'shared-by-me'] as const) {
      expect(ids(withPurge(screen, MANAGER))).not.toContain('purge')
    }
    expect(
      ids(withPurge('shelved', doc({ canManage: true, shelvedAt: '2026-10-20T00:00:00.000Z' }))),
    ).not.toContain('purge')
  })

  it('a trashed folder gets it too (the web gates all trash rows alike)', () => {
    // as the web: a folder has no details
    expect(ids(withPurge('trash', trashRow({ kind: 'folder' })))).toEqual(['restore', 'purge'])
  })

  it('has no entry when the host gives the menu no handler', () => {
    expect(ids(menu('trash', trashRow()))).toEqual(['restore', 'details'])
  })

  it('runs only its own handler on select', () => {
    const purge = vi.fn()
    const restore = vi.fn()
    const items = buildRowMenu({
      screen: 'trash',
      doc: trashRow(),
      run: { restore, purge },
      offlineLabel: null,
      label: (k) => k,
    })
    items.find((i) => i.id === 'purge')!.onSelect()
    expect(purge).toHaveBeenCalledTimes(1)
    expect(restore).not.toHaveBeenCalled()
  })

  it('no other trash entry is danger or asks for a confirm', () => {
    for (const item of withPurge('trash', trashRow())) {
      if (item.id !== 'purge') {
        expect(item.danger).toBeUndefined()
        expect(item.confirm).toBeUndefined()
      }
    }
  })
})
