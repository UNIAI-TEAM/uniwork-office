// A page with no text must never reach the model as an empty one: a scan is said to be unreadable,
// one still being recognised not ready, and only a page with no picture on it is called blank.
import { describe, expect, it } from 'vitest'
import { executePdfTool, type PdfAiDeps } from '../src/renderer/ai/tools'

const entry = (text: string) => ({
  text,
  lower: text.toLowerCase(),
  items: text ? [{ start: 0, end: text.length, x: 0, y: 0, w: 100, h: 10 }] : [],
})

/** page 1 has words, page 2 is a picture with none, page 3 is blank */
function deps(over: Partial<PdfAiDeps> = {}): PdfAiDeps {
  const index = [entry('Quarterly report'), entry(''), entry('')]
  return {
    doc: () => ({ numPages: 3 }),
    searchIndex: () => Promise.resolve(index),
    pageEntry: (i) => Promise.resolve(index[i]!),
    listImages: () => Promise.resolve([{ pageIndex: 1, rect: [0, 0, 100, 100] }]),
    textInserts: () => [],
    textEdits: () => [],
    ocrText: () => null,
    isDeleted: () => false,
    ...over,
  } as unknown as PdfAiDeps
}

const run = async (
  name: string,
  input: Record<string, unknown>,
  over: Partial<PdfAiDeps> = {},
): Promise<string> => (await executePdfTool(deps(over), { id: 'c', name, input })).output

/** what stands under each page of a read of the whole file */
const read = async (over: Partial<PdfAiDeps> = {}): Promise<string[]> =>
  (await run('read_pages', { start: 1, end: 3 }, over)).split(/\[Page \d\]\n/).slice(1)

describe('a page with no text', () => {
  it('is said to be a scan the model cannot read, and a blank one is not', async () => {
    const [words, scan, blank] = await read()

    expect(words).toContain('Quarterly report')
    expect(words).not.toContain('scan')
    expect(scan).toContain('probably a scan')
    expect(scan).toContain('tell the person')
    expect(blank).toContain('blank page')
    expect(blank).not.toContain('scan')
  })

  it('is handed to UniWork’s reading where that has the file on screen', async () => {
    const [, scan, blank] = await read({ serverPageRef: () => 'doc:7' })

    expect(scan).toContain('ref "doc:7" with range "2"')
    expect(scan).not.toContain('probably a scan')
    expect(blank).toContain('blank page')
    expect(blank).not.toContain('doc:7')
  })

  it('is not ready yet while recognition runs', async () => {
    const [, scan, blank] = await read({ ocrBusy: () => true })

    expect(scan).toContain('still being recognised')
    expect(scan).toContain('again shortly')
    expect(blank).toContain('blank page')
  })

  it('is called neither blank nor a scan where the pictures cannot be listed', async () => {
    const over = { listImages: () => Promise.reject(new Error('no')) }
    const [, scan, blank] = await read(over)

    for (const page of [scan, blank]) {
      expect(page).toContain('could not be checked')
      expect(page).not.toContain('probably')
      expect(page).not.toContain('blank page')
    }
    const miss = await run('search_text', { query: 'invoice' }, over)
    expect(miss).toContain('Not searched: pages 2-3 have no readable text.')
  })

  it('counts the pictures as pending edits leave them', async () => {
    const [, emptied, added] = await read({
      isImageClaimed: () => true,
      pendingPictures: () => [2],
    })

    expect(emptied).toContain('blank page')
    expect(added).toContain('probably a scan')
  })

  it('is not handed over empty when recognition finishes during the read', async () => {
    const [, scan] = await read({ ocrText: (i) => (i === 1 ? 'Invoice 42' : null) })

    expect(scan).toContain('no readable text')
    expect(scan).not.toContain('recovered by OCR')
  })

  it('names every page a search could not look into', async () => {
    const index = Array.from({ length: 44 }, () => entry(''))
    const miss = await run(
      'search_text',
      { query: 'invoice' },
      {
        doc: () => ({ numPages: 44 }) as never,
        searchIndex: () => Promise.resolve(index),
        listImages: () =>
          Promise.resolve(index.map((_, pageIndex) => ({ pageIndex, rect: [0, 0, 100, 100] }))),
      },
    )

    expect(miss).toContain('Not searched: pages 1-44 have no readable text')
  })

  it('does not call a short recognised page unsearched', async () => {
    const index = [entry('Quarterly report'), entry('Paid'), entry('')]
    const hit = await run(
      'search_text',
      { query: 'paid' },
      {
        searchIndex: () => Promise.resolve(index),
        ocrText: (i) => (i === 1 ? 'Paid' : null),
      },
    )

    expect(hit).toContain('Page 2:')
    expect(hit).not.toContain('Not searched')
  })

  it('reads as its words once recognition gave them', async () => {
    const recognised = entry('Invoice 42')
    const [, scan] = await read({
      pageEntry: (i) => Promise.resolve(i === 1 ? recognised : entry('')),
      ocrText: (i) => (i === 1 ? recognised.text : null),
    })

    expect(scan).toContain('Invoice 42')
    expect(scan).not.toContain('no readable text')
  })

  it('is named by a search that could not look into it', async () => {
    const miss = await run('search_text', { query: 'invoice' })
    expect(miss).toContain('No matches found')
    expect(miss).toContain('Not searched: page 2 has no readable text')

    const hit = await run('search_text', { query: 'report' }, { ocrBusy: () => true })
    expect(hit).toContain('Page 1:')
    expect(hit).toContain('recognition is still running')
  })
})
