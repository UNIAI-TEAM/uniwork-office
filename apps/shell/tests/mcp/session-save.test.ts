import { it, expect } from 'vitest'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import JSZip from 'jszip'
import { createSessionHost, createSessionTools } from '../../src/main/mcp/tools/session-tools'

it('a completed earlier save leaves the replacement session available to save its own file', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'session-save-'))
  let id = 0
  let release!: () => void
  const gate = new Promise<void>((ok) => {
    release = ok
  })
  const path = (n: number) => join(dir, 'record-' + n + '.docx')
  const host = createSessionHost()
  const [create, save] = createSessionTools(
    [
      {
        family: 'docx',
        openBlankTab: async () => ++id,
        async save(wcId, filePath, overwrite) {
          expect(overwrite).toBe(false)
          if (wcId === 1) await gate
          const zip = new JSZip()
          zip.file(
            '[Content_Types].xml',
            '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
          )
          zip.file(
            '_rels/.rels',
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
          )
          const xml =
            '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Session ' +
            wcId +
            '</w:t></w:r></w:p></w:body></w:document>'
          zip.file('word/document.xml', xml)
          await writeFile(filePath, await zip.generateAsync({ type: 'nodebuffer' }), { flag: 'wx' })
          return { ok: true, path: filePath }
        },
      },
    ],
    host,
  )
  const content = async (n: number) =>
    (await JSZip.loadAsync(await readFile(path(n)))).file('word/document.xml')!.async('string')
  try {
    await create!.handler({ family: 'docx' })
    const previous = save!.handler({ path: path(1) })
    await create!.handler({ family: 'docx' })
    release()
    await previous
    expect(await content(1)).toContain('<w:t>Session 1</w:t>')
    expect(host.current()?.wcId).toBe(2)
    await save!.handler({ path: path(2) })
    expect(await content(2)).toContain('<w:t>Session 2</w:t>')
    expect(host.current()).toBeNull()
  } finally {
    release()
    await rm(dir, { recursive: true, force: true })
  }
})
