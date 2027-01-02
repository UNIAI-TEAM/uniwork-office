import JSZip from 'jszip'
import { expect, it } from 'vitest'
import { compareDocuments, parseDocx, redactProps, withheldInXml } from '../src/index'
import { buildDocx } from './helpers/build-docx'

/** Words hidden from Mind stay hidden in the document a comparison makes. */

const run = (text: string, rPr = '') =>
  `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ''}<w:t xml:space="preserve">${text}</w:t></w:r>`
const HIDDEN = redactProps('client')
const p = (...runs: string[]) => `<w:p>${runs.join('')}</w:p>`
const LINK = `<w:hyperlink w:anchor="x">${run('site')}</w:hyperlink>`
const table = (...rows: string[]) =>
  '<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="2000"/></w:tblGrid>' +
  `${rows.map((r) => `<w:tr><w:tc><w:tcPr/>${p(r)}</w:tc></w:tr>`).join('')}</w:tbl><w:p/>`

async function shownText(original: string, revised: string, settings = {}) {
  const { bytes } = await compareDocuments(
    await parseDocx(await buildDocx({ bodyXml: original })),
    await parseDocx(await buildDocx({ bodyXml: revised })),
    { author: 'Rae', date: '2026-11-18T00:00:00Z', settings },
  )
  const xml = await (await JSZip.loadAsync(bytes)).file('word/document.xml')!.async('string')
  return (withheldInXml(xml)?.shown ?? xml).replace(/<[^>]*>/g, '')
}

it.each([
  [
    'the same in both',
    p(run('Call '), run('SECRET-1', HIDDEN)),
    p(run('Ring '), run('SECRET-1', HIDDEN)),
  ],
  [
    'hidden only in the revised',
    p(run('Call '), run('SECRET-1')),
    p(run('Call '), run('SECRET-1', HIDDEN)),
  ],
  ['changed', p(run('Call '), run('SECRET-1', HIDDEN)), p(run('Call '), run('SECRET-2', HIDDEN))],
  ['taken out', p(run('Call ')) + p(run('SECRET-1', HIDDEN)), p(run('Call '))],
  ['put in', p(run('Call ')), p(run('Call ')) + p(run('SECRET-1', HIDDEN))],
  ['bold in the revised', p(run('SECRET-1', HIDDEN)), p(run('SECRET-1', `<w:b/>${HIDDEN}`))],
  [
    'in a table',
    table(run('Call ') + run('SECRET-1', HIDDEN)),
    table(run('Ring ') + run('SECRET-1', HIDDEN)),
  ],
  [
    'in a row taken out, beside a link',
    table(run('Call '), LINK + run('SECRET-1', HIDDEN)),
    table(run('Call ')),
  ],
  ['in a table taken out', p(run('Call ')) + table(run('SECRET-1', HIDDEN)), p(run('Call '))],
])('a hidden word that is %s', async (_name, original, revised) => {
  for (const settings of [{}, { formatting: false }, { moves: false, tables: false }]) {
    const out = await shownText(original, revised, settings)
    expect(out).not.toMatch(/SECRET|-\d/)
  }
})
