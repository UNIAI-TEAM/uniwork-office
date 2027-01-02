// UNI-3062: what the card of "ask" says before a PDF edit. A deletion is said as one, in a batch
// too, and a place is a page as the person counts them on screen.
import { describe, expect, it } from 'vitest'
import { describeEdit, type DescribeEditDeps } from '../src/renderer/ai/describe-edit'
import { strings } from '../src/renderer/i18n/strings'
import { createI18n } from '@genoffice/i18n'

const translate = createI18n(strings)
const deps: DescribeEditDeps = {
  lang: 'en',
  t: (key, params) => translate('en', key, params),
  pageCount: () => 4,
  // the third page was dragged to the front
  pageOrder: () => [2, 0, 1, 3],
  pendingItems: () => [
    { id: 't1', pageIndex: 1 },
    { id: 't2', pageIndex: 3 },
    { id: 'm1', pageIndex: 0 },
    { id: 't3', pageIndex: 2, text: 'Paid in full' },
  ],
  formFieldKind: (name) => (name === 'Agree' ? 'checkbox' : 'text'),
}
const said = (name: string, input: Record<string, unknown>): string[] =>
  describeEdit({ id: 'c', name, input }, deps).map((line) => line.where)

describe('the card of a PDF edit', () => {
  it('says a page goes as a page, and a highlight as a highlight', () => {
    expect(said('apply_ops', { ops: [{ op: 'deletePage', page: 3 }] })).toEqual(['Delete page 1'])
    expect(said('markup_text', { page: 3, text: 'Total due', type: 'highlight' })).toEqual([
      'Highlight “Total due”, page 1',
    ])
    // another markup keeps the general word: no other is said to be a highlight
    expect(said('markup_text', { page: 3, text: 'Total due', type: 'strikeout' })[0]).not.toContain(
      'Highlight',
    )
  })

  it('names every deletion of a batch beside what else it does', () => {
    const ops = [
      { op: 'rotatePages', pages: [1, 2], dir: 90 },
      { op: 'deletePage', page: 3 },
      { op: 'removeMarkup', id: 'Pm1' },
      { op: 'removeTextInsert', id: 'Tt1' },
      { op: 'removeTextInsert', id: 'Tt2' },
    ]

    expect(said('apply_ops', { ops })).toEqual([
      'Edit content, pages 2-3',
      'Delete page 1',
      'Delete content, page 2',
      'Delete content, page 3',
      'Delete content, page 4',
    ])
  })

  it('lists every deletion, two alike too, and names what is emptied', () => {
    const ops = [
      { op: 'removeMarkup', id: 'gone' },
      { op: 'removeMarkup', id: 'also-gone' },
      { op: 'setFormValue', value: { name: 'Customer', value: '' } },
      { op: 'setMetadata', metadata: { title: '', author: 'An' } },
    ]

    expect(said('apply_ops', { ops })).toEqual([
      'Delete content',
      'Delete content',
      'Delete content, form field “Customer”',
      'Delete content, document property “title”',
      'Edit content, document property “author”',
    ])
  })

  it('goes by the kind of a form field, and by an id over a page said beside it', () => {
    const ops = [
      { op: 'setFormValue', value: { name: 'Customer', value: '', checked: false } },
      { op: 'setFormValue', value: { name: 'Agree', checked: false } },
      { op: 'removeTextInsert', id: 'Tt2', page: 1 },
      { op: 'setMetadata', metadata: null },
    ]

    expect(said('apply_ops', { ops })).toEqual([
      'Delete content, form field “Customer”',
      'Edit content, form field “Agree”',
      'Delete content, page 4',
      'Edit content, the whole document',
    ])
    expect(said('delete_inserted_text', { id: 't2', page: 1 })).toEqual(['Delete content, page 4'])
  })

  it('goes by the pages of a call an id means nothing to', () => {
    const ops = [{ op: 'deletePage', page: 1, id: 'Tt2' }]

    expect(said('apply_ops', { ops })).toEqual(['Delete page 2'])
  })

  it('does not spread a range over pages the file has not got', () => {
    expect(said('crop_pages', { pages: '1-999999999' })).toEqual(['Change the page setup'])
  })

  it('says where a new page goes only when that page is there', () => {
    expect(said('insert_blank_page', { after_page: 0 })).toEqual(['Add a blank first page'])
    expect(said('insert_blank_page', { after_page: 3 })).toEqual(['Add a blank page after page 1'])
    expect(said('insert_blank_page', { after_page: 9 })).toEqual(['Add a blank page'])
  })

  it('says a new page is blank, not that content is added, in a batch and in Vietnamese', () => {
    const vietnamese: DescribeEditDeps = {
      ...deps,
      lang: 'vi',
      t: (key, params) => translate('vi', key, params),
    }
    const ops = [{ op: 'insertBlankPage', after: 3 }]

    expect(said('apply_ops', { ops })).toEqual(['Add a blank page after page 1'])
    expect(
      describeEdit({ id: 'c', name: 'apply_ops', input: { ops } }, vietnamese).map((l) => l.where),
    ).toEqual(['Thêm trang trắng sau trang 1'])
  })

  it('reads a page range as the tools do', () => {
    expect(said('crop_pages', { pages: '1，3–4' })).toEqual([
      'Change the page setup, pages 1, 2, 4',
    ])
  })

  it('counts pages as they stand on screen', () => {
    expect(said('markup_text', { page: 3, text: 'x', type: 'highlight' })).toEqual([
      'Highlight “x”, page 1',
    ])
    expect(said('delete_inserted_text', { id: 't1' })).toEqual(['Delete content, page 3'])
    expect(said('extract_pages', { pages: '1-2' })).toEqual(['Create a new file, pages 2-3'])
  })

  it('says as a deletion what only takes something away', () => {
    expect(said('edit_text', { page: 1, old_text: 'a', new_text: ' \r\n ' })).toEqual([
      'Delete “a”, page 2',
    ])
    expect(said('set_watermark', { text: '  ' })).toEqual([
      'Remove the watermark, the whole document',
    ])
    expect(said('set_header_footer', {})).toEqual(['Delete content, the whole document'])
  })

  it('quotes the file’s own words, on one line and cut where they are long', () => {
    const long = 'Revenue grew twelve percent over the third quarter and costs stayed flat'
    expect(said('edit_text', { page: 1, old_text: 'Draft\nfigures', new_text: 'Final' })).toEqual([
      'Replace “Draft figures” with “Final”, page 2',
    ])
    expect(said('edit_block', { page: 1, paragraph_text: long, new_text: 'x' })).toEqual([
      'Rewrite the paragraph containing “Revenue grew twelve percent over the third quarter and…”, page 2',
    ])
    expect(said('edit_block', { page: 1, paragraph_text: 'Draft', new_text: '' })).toEqual([
      'Delete the whole paragraph containing “Draft”, page 2',
    ])
    expect(said('move_text_block', { page: 1, paragraph_text: 'Draft', dx: 0, dy: 9 })).toEqual([
      'Move the whole block of text containing “Draft”, page 2',
    ])
    expect(
      said('insert_text', { page: 1, text: 'x', anchor_text: 'Name:', placement: 'above' }),
    ).toEqual(['Add content before “Name:”, page 2'])
    expect(said('add_note', { page: 1, text: 'check', anchor_text: 'Total' })).toEqual([
      'Comment on “Total”, page 2',
    ])
    // nothing of the file to quote: the plain line
    expect(said('add_note', { page: 1, text: 'check', x: 1, y: 1 })).toEqual([
      'Add a comment, page 2',
    ])
    expect(said('apply_ops', { ops: [{ op: 'removeTextInsert', id: 'Tt3' }] })).toEqual([
      'Delete “Paid in full”, page 1',
    ])
  })

  it('has a line for a tool it does not know', () => {
    expect(said('something_new', {})).toEqual(['Edit content'])
  })
})
