/**
 * Inline content controls of a paragraph the editor wrote again: they come
 * back around the same text (a dropdown or date picker of a form template
 * used to turn into plain text after any edit in its paragraph).
 */
import { describe, expect, it } from 'vitest'
import JSZip from 'jszip'
import { parseDocx, saveDocx } from '../src/index'
import { restoreParagraphControls } from '../src/inline-sdt-restore'
import { buildDocx } from './helpers/build-docx'

const run = (t: string) => `<w:r><w:t xml:space="preserve">${t}</w:t></w:r>`
const drop =
  '<w:sdtPr><w:alias w:val="Skema"/><w:id w:val="101"/><w:dropDownList>' +
  '<w:listItem w:displayText="Penelitian Dasar" w:value="PD"/></w:dropDownList></w:sdtPr>'
const date =
  '<w:sdtPr><w:id w:val="102"/><w:date w:fullDate="2026-12-05T00:00:00Z">' +
  '<w:dateFormat w:val="d MMMM yyyy"/></w:date></w:sdtPr>'
const sdt = (props: string, inner: string) =>
  `<w:sdt>${props}<w:sdtContent>${inner}</w:sdtContent></w:sdt>`

const original =
  '<w:p>' +
  run('Skema hibah ') +
  sdt(drop, run('Penelitian Dasar')) +
  run(' diajukan pada ') +
  sdt(date, run('5 Desember 2026')) +
  run(' oleh pengusul.') +
  '</w:p>'

describe('inline content controls of a rewritten paragraph', () => {
  it('a dropdown and a date picker come back around their text after another word changed', () => {
    // what the generator writes for the edited paragraph: plain runs only
    const rewritten =
      '<w:p>' +
      run('Skema hibah Penelitian Dasar diajukan pada 5 Desember 2026 oleh tim pengusul.') +
      '</w:p>'
    const out = restoreParagraphControls(original, rewritten)
    expect(out).toContain(sdt(drop, run('Penelitian Dasar')))
    expect(out).toContain(sdt(date, run('5 Desember 2026')))
    expect(out.replace(/<[^>]+>/g, '')).toBe(
      'Skema hibah Penelitian Dasar diajukan pada 5 Desember 2026 oleh tim pengusul.',
    )
  })

  it('an empty control goes back to where it stood', () => {
    const props = '<w:sdtPr><w:tag w:val="goog_rdk_0"/><w:id w:val="7"/></w:sdtPr>'
    const before =
      '<w:p>' + run('Judul ') + `<w:sdt>${props}<w:sdtContent/></w:sdt>` + run('naskah') + '</w:p>'
    const after = '<w:p>' + run('Judul naskah baru') + '</w:p>'
    const out = restoreParagraphControls(before, after)
    expect(out).toContain(`<w:sdt>${props}<w:sdtContent/></w:sdt>`)
    expect(out.indexOf('<w:sdt>')).toBeGreaterThan(out.indexOf('Judul '))
    expect(out.replace(/<[^>]+>/g, '')).toBe('Judul naskah baru')
  })

  it('a control whose own text the user changed is not wrapped around other text', () => {
    const rewritten =
      '<w:p>' +
      run('Skema hibah Penelitian Terapan diajukan pada 5 Desember 2026 oleh pengusul.') +
      '</w:p>'
    const out = restoreParagraphControls(original, rewritten)
    expect(out).not.toContain('w:dropDownList')
    expect(out).toContain(sdt(date, run('5 Desember 2026')))
  })

  it('text that appears twice is wrapped where the control stood', () => {
    const before = '<w:p>' + run('ya, ') + sdt(drop, run('ya')) + run(' dan tidak') + '</w:p>'
    const after = '<w:p>' + run('ya, ya dan tidak juga') + '</w:p>'
    const out = restoreParagraphControls(before, after)
    // the second "ya" (offset 4), not the first
    expect(out).toMatch(/ya, <\/w:t><\/w:r><w:sdt>/)
  })

  it('a control holding a field is left out rather than cut through the field', () => {
    const fldChar = (type: string) => `<w:r><w:fldChar w:fldCharType="${type}"/></w:r>`
    const field =
      fldChar('begin') +
      '<w:r><w:instrText xml:space="preserve"> REF _Ref1 </w:instrText></w:r>' +
      fldChar('separate') +
      run('Bab 1') +
      fldChar('end')
    const before = '<w:p>' + run('Lihat ') + sdt(drop, field) + run(' saja') + '</w:p>'
    const after = '<w:p>' + run('Lihat ') + field + run(' saja ya') + '</w:p>'
    expect(restoreParagraphControls(before, after)).toBe(after)
  })

  describe('two controls showing the same text', () => {
    const yes1 =
      '<w:sdtPr><w:id w:val="201"/><w:dropDownList><w:listItem w:value="Yes"/></w:dropDownList></w:sdtPr>'
    const yes2 =
      '<w:sdtPr><w:id w:val="202"/><w:dropDownList><w:listItem w:value="Yes"/></w:dropDownList></w:sdtPr>'
    const before = '<w:p>' + sdt(yes1, run('Yes')) + run(' / ') + sdt(yes2, run('Yes')) + '</w:p>'
    const nested = /<w:sdtContent>(?:(?!<\/w:sdtContent>)[\s\S])*<w:sdt>/

    it('the first one deleted: the second comes back alone, not wrapped around the first', () => {
      const out = restoreParagraphControls(before, '<w:p>' + run(' / Yes') + '</w:p>')
      expect(out).not.toMatch(nested)
      expect(out).not.toContain('<w:id w:val="201"/>')
      expect(out).toContain(sdt(yes2, run('Yes')))
      expect(out.replace(/<[^>]+>/g, '')).toBe(' / Yes')
    })

    it('text typed in front: neither control wraps the other', () => {
      const out = restoreParagraphControls(before, '<w:p>' + run('0123456789Yes / Yes') + '</w:p>')
      expect(out).not.toMatch(nested)
      expect(out).toContain(sdt(yes2, run('Yes')))
      expect(out.replace(/<[^>]+>/g, '')).toBe('0123456789Yes / Yes')
    })

    const spaced =
      '<w:p>' +
      run('Hadir ') +
      sdt(yes1, run('Yes')) +
      run(' ') +
      sdt(yes2, run('Yes')) +
      run(' .') +
      '</w:p>'

    it('both stand between spaces and one Yes is left: only one control takes it', () => {
      const spaced =
        '<w:p>' +
        run('Hadir ') +
        sdt(yes1, run('Yes')) +
        run(' / ') +
        sdt(yes2, run('Yes')) +
        run(' .') +
        '</w:p>'
      const out = restoreParagraphControls(spaced, '<w:p>' + run('Hadir Yes .') + '</w:p>')
      expect(out).not.toMatch(nested)
      expect(out.match(/<w:sdt>/g)?.length).toBe(1)
      expect(out).toContain(sdt(yes1, run('Yes')))
      expect(out.replace(/<[^>]+>/g, '')).toBe('Hadir Yes .')
    })

    it('both stand between spaces and both are left: each keeps its own place', () => {
      const both = sdt(yes1, run('Yes')) + run(' ') + sdt(yes2, run('Yes'))
      // a shorter word in front: the first control's old offset is nearer the second Yes
      const out = restoreParagraphControls(spaced, '<w:p>' + run('Ya Yes Yes .') + '</w:p>')
      expect(out).toBe('<w:p>' + run('Ya ') + both + run(' .') + '</w:p>')
      const longer = restoreParagraphControls(
        spaced,
        '<w:p>' + run('Tidak hadir Yes Yes .') + '</w:p>',
      )
      expect(longer).toContain(both)
    })
  })

  it('a control whose text was typed on to (Bob → Bobby) is not wrapped around part of it', () => {
    const name = '<w:sdtPr><w:id w:val="301"/><w:text/></w:sdtPr>'
    const before = '<w:p>' + run('Nama: ') + sdt(name, run('Bob')) + run(' (ketua)') + '</w:p>'
    const out = restoreParagraphControls(before, '<w:p>' + run('Nama: Bobby (ketua)') + '</w:p>')
    expect(out).not.toContain('<w:sdt>')
    expect(out.replace(/<[^>]+>/g, '')).toBe('Nama: Bobby (ketua)')
    // at the paragraph's end too: `Bob` followed by `by` is not the old value
    const atEnd = '<w:p>' + run('Nama: ') + sdt(name, run('Bob')) + '</w:p>'
    expect(restoreParagraphControls(atEnd, '<w:p>' + run('Nama: Bobby') + '</w:p>')).not.toContain(
      '<w:sdt>',
    )
    // the same paragraph with only the text beside it changed keeps the control
    const kept = restoreParagraphControls(
      before,
      '<w:p>' + run('Nama lengkap: Bob (ketua)') + '</w:p>',
    )
    expect(kept).toContain(sdt(name, run('Bob')))
  })

  it('an empty control standing where a text control starts stays beside it, not inside', () => {
    const empty = '<w:sdtPr><w:tag w:val="goog_rdk_1"/><w:id w:val="8"/></w:sdtPr>'
    const before =
      '<w:p>' +
      run('Skema ') +
      `<w:sdt>${empty}<w:sdtContent/></w:sdt>` +
      sdt(drop, run('Penelitian Dasar')) +
      '</w:p>'
    const out = restoreParagraphControls(before, '<w:p>' + run('Skema Penelitian Dasar') + '</w:p>')
    expect(out).toContain(
      `<w:sdt>${empty}<w:sdtContent/></w:sdt>` + sdt(drop, run('Penelitian Dasar')),
    )
  })

  it('an empty control follows the edit and never splits a surrogate pair', () => {
    const empty = '<w:sdt><w:sdtPr><w:id w:val="9"/></w:sdtPr><w:sdtContent/></w:sdt>'
    const before = '<w:p>' + run('A') + empty + run('B') + '</w:p>'
    const out = restoreParagraphControls(before, '<w:p>' + run('\u{1d538}B') + '</w:p>')
    expect(out).not.toMatch(/\p{Surrogate}/u)
    expect(out).toContain(`\u{1d538}</w:t></w:r>${empty}`)
    const shifted = restoreParagraphControls(before, '<w:p>' + run('Judul AB') + '</w:p>')
    expect(shifted).toContain(`Judul A</w:t></w:r>${empty}`)
  })

  it.each([
    ['deleted with its space', 'A B Yes C'],
    ['deleted alone', 'A  B Yes C'],
    ['deleted or left, it cannot be told', 'A Yes C'],
  ])('a dropdown whose text was %s does not move onto a plain Yes', (_, now) => {
    const before = '<w:p>' + run('A ') + sdt(drop, run('Yes')) + run(' B Yes C') + '</w:p>'
    const after = '<w:p>' + run(now) + '</w:p>'
    expect(restoreParagraphControls(before, after)).toBe(after)
  })

  it('two dropdowns removed around a plain Yes do not move onto it', () => {
    const before =
      '<w:p>' +
      run('A ') +
      sdt(drop, run('Yes')) +
      run(' Yes ') +
      sdt(drop, run('Yes')) +
      run(' C') +
      '</w:p>'
    const after = '<w:p>' + run('A Yes C') + '</w:p>'
    expect(restoreParagraphControls(before, after)).toBe(after)
  })

  it('plain text typed like the dropdown beside it leaves it open which one is which', () => {
    const before = '<w:p>' + run('A ') + sdt(drop, run('X')) + run(' C') + '</w:p>'
    const after = '<w:p>' + run('A X X C') + '</w:p>'
    expect(restoreParagraphControls(before, after)).toBe(after)
  })

  it('two very long equal controls reduced to one do not hold up the save', () => {
    const long = 'a'.repeat(30_000) + 'b'
    const ctl = sdt('<w:text/>', run(long))
    const started = performance.now()
    restoreParagraphControls(
      '<w:p>' + ctl + run(' ') + ctl + '</w:p>',
      '<w:p>' + run(long) + '</w:p>',
    )
    expect(performance.now() - started).toBeLessThan(5_000)
  })

  it('one of two equal dropdowns side by side is still a dropdown', () => {
    const yes = sdt('<w:dropDownList/>', run('Yes'))
    const before = '<w:p>' + run('A ') + yes + run(' ') + yes + run(' C') + '</w:p>'
    const restored = restoreParagraphControls(before, '<w:p>' + run('A Yes C') + '</w:p>')
    expect(restored.match(/<w:sdt>/g)).toHaveLength(1)
    expect(restored).toMatch(/<w:sdtContent>.*Yes.*<\/w:sdtContent>/)
  })

  it('a very long rewritten paragraph is aligned at once and keeps its control', () => {
    const long = (char: string, end: string) => '<w:p>' + run(char.repeat(50_000)) + end + '</w:p>'
    const started = performance.now()
    const restored = restoreParagraphControls(
      long('A', sdt(drop, run('Yes')) + run('.')),
      long('B', run('Yes.')),
    )
    expect(performance.now() - started).toBeLessThan(5_000)
    expect(restored).not.toContain('<w:sdt>')
    const same = restoreParagraphControls(
      long('A', run(' ') + sdt(drop, run('Yes')) + run('.')),
      long('B', run(' Yes.')),
    )
    expect(same).toMatch(/<w:sdtContent>.*Yes.*<\/w:sdtContent>/)
  })

  it('a paragraph written back unchanged is left as it is', () => {
    expect(restoreParagraphControls(original, original)).toBe(original)
  })

  it("saveDocx keeps a form paragraph's controls when the paragraph is edited", async () => {
    const parsed = await parseDocx(
      await buildDocx({ bodyXml: original + '<w:p>' + run('Paragraf kedua.') + '</w:p>' }),
    )
    const p0 = parsed.blocks.find((b) => b.docxIndex === 0)!
    expect(p0.inlineContentControls?.length).toBe(2)
    // the editor rewrites the first paragraph from its model
    const saved = await saveDocx(parsed, [
      {
        kind: 'generated',
        docxIndex: 0,
        block: {
          kind: 'paragraph',
          runs: [
            {
              text: 'Skema hibah Penelitian Dasar diajukan pada 5 Desember 2026 oleh tim pengusul.',
            },
          ],
        },
      } as never,
      { kind: 'original', docxIndex: 1 },
    ])
    const xml = await (await JSZip.loadAsync(saved)).file('word/document.xml')!.async('string')
    expect(xml).toContain('w:dropDownList')
    expect(xml).toContain('<w:date w:fullDate="2026-12-05T00:00:00Z">')
    expect(xml).toContain('tim pengusul')
  })
})
