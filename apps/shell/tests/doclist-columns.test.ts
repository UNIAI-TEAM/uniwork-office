import { describe, expect, it } from 'vitest'
import {
  columnsFor,
  COLUMN_LABEL_KEY,
  defaultSort,
  DOC_LIST_SCREENS,
  isCompact,
  isSortable,
  nextSort,
  showsEditorFace,
  specialColumn,
  sortRows,
  type ColumnId,
  type DocListScreen,
} from '../src/renderer/src/doclist/columns'
import { docListText } from '../src/renderer/src/doclist/text'

const WIDE = 2000

describe('column order (Chọn · Tên · [đặc trưng] · Ai thấy · Sửa gần nhất · Thao tác), as the web', () => {
  const SPECIAL: Record<string, string | null> = {
    workspace: null,
    recent: 'activity',
    starred: 'starred',
    shared: 'shared',
    'shared-by-me': 'shared_with',
    shelved: 'shelved',
    trash: 'deleted',
  }

  it.each(Object.entries(SPECIAL))('%s', (screen, special) => {
    // the merged "Sửa gần nhất" is the `updated` column: no editor or size column of their own
    const expected = [
      'select',
      'name',
      ...(special ? [special] : []),
      'access',
      'updated',
      'actions',
    ]
    expect(columnsFor(screen as DocListScreen, WIDE)).toEqual(expected)
    expect(specialColumn(screen as DocListScreen)).toBe(special)
  })

  it('the local device list has no access, editor or special column', () => {
    expect(columnsFor('device', WIDE)).toEqual(['select', 'name', 'updated', 'size', 'actions'])
  })

  it('knows the 7 UniWork screens, Từ nơi khác (UNI-2047 B4), Từ workspace khác (UNI-3045) and the device list', () => {
    expect([...DOC_LIST_SCREENS]).toEqual([
      'workspace',
      'recent',
      'starred',
      'shared',
      'shared-by-me',
      'shelved',
      'trash',
      'elsewhere',
      'other-workspaces',
      'device',
    ])
  })

  // A-FIX4 m3: Trash and Lưu trữ draw a 176px actions track (a button before the …), 100px more
  // than the others, so every rung is 100px further out or the row overflows the table. V-LAYOUT F-05:
  // Trash's Deleted cell is 160px (a name over "date · countdown"), 42px more than the other screen columns
  it('narrows Trash and Lưu trữ with their wide actions track in mind', () => {
    const rungs = { shelved: [736, 880], trash: [784, 928] } as const
    for (const screen of ['trash', 'shelved'] as const) {
      const [face, access] = rungs[screen]
      expect(showsEditorFace(screen, face - 1)).toBe(false)
      expect(showsEditorFace(screen, face)).toBe(true)
      expect(columnsFor(screen, access - 1)).not.toContain('access')
      expect(columnsFor(screen, access)).toContain('access')
    }
    // a screen with the three-button actions track (108px, the web's)
    expect(columnsFor('recent', 815)).not.toContain('access')
    expect(columnsFor('recent', 816)).toContain('access')
  })

  it('no width means the full table', () => {
    expect(columnsFor('workspace')).toEqual(columnsFor('workspace', WIDE))
  })

  it('every column has a label key in the shard', () => {
    const t = docListText('en')
    for (const screen of DOC_LIST_SCREENS) {
      for (const col of columnsFor(screen, WIDE)) expect(t(COLUMN_LABEL_KEY[col])).not.toBe('')
    }
  })
})

describe('the narrow ladder hides Ai thấy first, then the face of Sửa gần nhất', () => {
  it('walks the ladder on the workspace screen as the table narrows (35 / 43 rem)', () => {
    expect(columnsFor('workspace', 688)).toContain('access')
    expect(columnsFor('workspace', 687)).not.toContain('access')
    expect(showsEditorFace('workspace', 560)).toBe(true)
    expect(showsEditorFace('workspace', 559)).toBe(false)
    expect(showsEditorFace('workspace')).toBe(true)
    // the device list has its own date column and no editor
    expect(showsEditorFace('device', WIDE)).toBe(false)
    expect(showsEditorFace('elsewhere', WIDE)).toBe(true)
  })

  // RV-3 / UNI-3045: Từ nơi khác draws no Chọn (32px less than the workspace list) and merges who
  // and when, as the web: Ai thấy joins at 41 rem
  it('Từ nơi khác budgets no Chọn column in its rungs', () => {
    const at = (w: number) => columnsFor('elsewhere', w)
    expect(at(2000)).toEqual(['name', 'access', 'updated', 'actions'])
    expect(at(656)).toContain('access')
    expect(at(655)).not.toContain('access')
  })

  it('Từ nơi khác goes compact only once Tên cannot keep its floor next to Cập nhật + Thao tác', () => {
    expect(isCompact('elsewhere', 416)).toBe(false)
    expect(isCompact('elsewhere', 415)).toBe(true)
    // the workspace list still pays for its Chọn column
    expect(isCompact('workspace', 448)).toBe(false)
    expect(isCompact('workspace', 447)).toBe(true)
  })

  it('never hides Chọn, Tên, the screen column, Cập nhật or Thao tác', () => {
    for (const screen of DOC_LIST_SCREENS.filter((s) => s !== 'device')) {
      const cols = columnsFor(screen, 0)
      // Từ nơi khác files cannot be selected: that page has no Chọn column. Từ workspace khác
      // dates a row by the day it was sent, which joins the table with its width (UNI-3045)
      const keeps: ColumnId[] =
        screen === 'elsewhere'
          ? ['name', 'updated', 'actions']
          : screen === 'other-workspaces'
            ? ['select', 'name', 'actions']
            : ['select', 'name', 'updated', 'actions']
      for (const keep of keeps) {
        expect(cols).toContain(keep)
      }
      const special = specialColumn(screen)
      if (special) expect(cols).toContain(special)
    }
  })

  it('a screen with a screen column needs a wider table for each step (42 / 51 rem)', () => {
    expect(columnsFor('workspace', 688)).toContain('access')
    expect(columnsFor('recent', 688)).not.toContain('access')
    expect(columnsFor('recent', 816)).toContain('access')
    expect(showsEditorFace('recent', 672)).toBe(true)
    expect(showsEditorFace('recent', 671)).toBe(false)
  })

  // Trash and Lưu trữ have their own, wider rungs (A-FIX4 m3, pinned above)
  const PLAIN_ACTIONS = DOC_LIST_SCREENS.filter(
    (s) => s !== 'device' && s !== 'trash' && s !== 'shelved',
  )

  it('a ~880 px list shows every column on the screens without a row button', () => {
    for (const screen of PLAIN_ACTIONS) {
      expect(columnsFor(screen, 880)).toEqual(columnsFor(screen, WIDE))
    }
  })

  // Từ nơi khác has its own ladder (RV-3, pinned above): ~710 px hides nothing there
  it('a ~710 px list hides at most Ai thấy, and only with a screen column', () => {
    for (const screen of PLAIN_ACTIONS.filter(
      (s) => s !== 'elsewhere' && s !== 'other-workspaces',
    )) {
      const full = columnsFor(screen, WIDE)
      const hidden = full.filter((c) => !columnsFor(screen, 710).includes(c))
      expect(hidden).toEqual(specialColumn(screen) ? ['access'] : [])
    }
  })

  it('Từ workspace khác walks the web ladder: Từ and Ngày gửi at 40 rem, the rest at 53', () => {
    const at = (w: number) => columnsFor('other-workspaces', w)
    expect(at(2000)).toEqual(['select', 'name', 'from', 'sender', 'level', 'sent', 'actions'])
    expect(at(848)).toEqual(at(2000))
    expect(at(847)).toEqual(['select', 'name', 'from', 'sent', 'actions'])
    expect(at(639)).toEqual(['select', 'name', 'actions'])
  })

  it('on the device list only Dung lượng goes', () => {
    expect(columnsFor('device', 100)).toEqual(['select', 'name', 'updated', 'actions'])
  })

  it('a bad width reads as the full table', () => {
    expect(columnsFor('workspace', Number.NaN)).toContain('access')
  })
})

describe('defaultSort', () => {
  it('is the screen column descending, except trash which runs oldest first (Q2)', () => {
    expect(defaultSort('recent')).toEqual({ column: 'activity', dir: 'desc' })
    expect(defaultSort('starred')).toEqual({ column: 'starred', dir: 'desc' })
    expect(defaultSort('shared')).toEqual({ column: 'shared', dir: 'desc' })
    expect(defaultSort('shared-by-me')).toEqual({ column: 'shared_with', dir: 'desc' })
    expect(defaultSort('shelved')).toEqual({ column: 'shelved', dir: 'desc' })
    expect(defaultSort('trash')).toEqual({ column: 'deleted', dir: 'asc' })
  })

  it('is Cập nhật descending with no screen column', () => {
    expect(defaultSort('workspace')).toEqual({ column: 'updated', dir: 'desc' })
    expect(defaultSort('device')).toEqual({ column: 'updated', dir: 'desc' })
  })
})

describe('isSortable', () => {
  it('Chọn, Truy cập and Thao tác never sort; the others do on their own screen only', () => {
    for (const c of ['select', 'access', 'actions'] as ColumnId[]) {
      expect(isSortable('workspace', c)).toBe(false)
    }
    for (const c of ['name', 'updated'] as ColumnId[]) {
      expect(isSortable('workspace', c)).toBe(true)
    }
    // no editor or size column on a merged screen, so a sort kept from before drops
    expect(isSortable('workspace', 'editor')).toBe(false)
    expect(isSortable('workspace', 'size')).toBe(false)
    expect(isSortable('recent', 'activity')).toBe(true)
    expect(isSortable('workspace', 'activity')).toBe(false)
    expect(isSortable('trash', 'activity')).toBe(false)
  })

  it('the device list sorts Tên, Cập nhật and Dung lượng; Từ nơi khác Tên and Sửa gần nhất', () => {
    expect(isSortable('device', 'editor')).toBe(false)
    expect(isSortable('device', 'size')).toBe(true)
    expect(isSortable('elsewhere', 'editor')).toBe(false)
    expect(isSortable('elsewhere', 'size')).toBe(false)
  })
})

describe('nextSort: a new column starts ascending for Tên/Người sửa, descending for the rest', () => {
  it('first click', () => {
    expect(nextSort('workspace', { column: 'updated', dir: 'desc' }, 'name')).toEqual({
      column: 'name',
      dir: 'asc',
    })
    expect(nextSort('elsewhere', { column: 'updated', dir: 'desc' }, 'name')).toEqual({
      column: 'name',
      dir: 'asc',
    })
    expect(nextSort('device', { column: 'name', dir: 'asc' }, 'size')).toEqual({
      column: 'size',
      dir: 'desc',
    })
    expect(nextSort('recent', { column: 'updated', dir: 'asc' }, 'activity')).toEqual({
      column: 'activity',
      dir: 'desc',
    })
  })

  it('a second click flips the direction', () => {
    expect(nextSort('workspace', { column: 'name', dir: 'asc' }, 'name')).toEqual({
      column: 'name',
      dir: 'desc',
    })
    expect(nextSort('trash', { column: 'deleted', dir: 'asc' }, 'deleted')).toEqual({
      column: 'deleted',
      dir: 'desc',
    })
  })

  it('a column that cannot sort leaves the sort as it was', () => {
    const cur = { column: 'name', dir: 'asc' } as const
    expect(nextSort('workspace', cur, 'access')).toEqual(cur)
  })
})

describe('sortRows (the order the server will give, until it does)', () => {
  interface Row {
    id: string
    name: string
    editor?: string | null
    size?: number | null
    updated?: string
  }
  const read = (r: Row, c: ColumnId): string | number | null => {
    if (c === 'name') return r.name
    if (c === 'editor') return r.editor ?? null
    if (c === 'size') return r.size ?? 0
    if (c === 'updated') return r.updated ? Date.parse(r.updated) : 0
    return null
  }
  const ids = (rows: Row[]) => rows.map((r) => r.id)

  it('sorts names with the Vietnamese collator: a before ă before â, ties by id', () => {
    const rows: Row[] = [
      { id: '3', name: 'Â' },
      { id: '2', name: 'Ă' },
      { id: '1', name: 'A' },
      { id: '0', name: 'a' },
    ]
    expect(ids(sortRows(rows, { column: 'name', dir: 'asc' }, read))).toEqual(['0', '1', '2', '3'])
    expect(ids(sortRows(rows, { column: 'name', dir: 'desc' }, read))).toEqual(['3', '2', '1', '0'])
  })

  it('a missing editor name sorts last in both directions', () => {
    const rows: Row[] = [
      { id: '1', name: 'x', editor: null },
      { id: '2', name: 'x', editor: 'Bình' },
      { id: '3', name: 'x', editor: 'An' },
    ]
    expect(ids(sortRows(rows, { column: 'editor', dir: 'asc' }, read))).toEqual(['3', '2', '1'])
    expect(ids(sortRows(rows, { column: 'editor', dir: 'desc' }, read))).toEqual(['2', '3', '1'])
  })

  it('sorts numbers and breaks a tie by id in the same direction; no file counts as 0', () => {
    const rows: Row[] = [
      { id: 'b', name: 'x', size: 5 },
      { id: 'a', name: 'x', size: 5 },
      { id: 'c', name: 'x', size: null },
      { id: 'd', name: 'x', size: 9 },
    ]
    expect(ids(sortRows(rows, { column: 'size', dir: 'asc' }, read))).toEqual(['c', 'a', 'b', 'd'])
    expect(ids(sortRows(rows, { column: 'size', dir: 'desc' }, read))).toEqual(['d', 'b', 'a', 'c'])
  })

  it('does not change the list it is given', () => {
    const rows: Row[] = [
      { id: '2', name: 'b' },
      { id: '1', name: 'a' },
    ]
    sortRows(rows, { column: 'name', dir: 'asc' }, read)
    expect(ids(rows)).toEqual(['2', '1'])
  })
})
