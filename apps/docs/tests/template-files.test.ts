// @vitest-environment node
import { mkdtemp, readFile, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import JSZip from 'jszip'
import { docxAsTemplate, templateAsDocx, docxAutoTextEntries } from '@genoffice/docx-engine'
import { createTemplateFiles, type TemplateFilesHost } from '../src/main/templates'
import { glossaryTemplate } from './fixtures/glossary-template'

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'uniwork-templates-'))
  const bytes = await docxAsTemplate(await glossaryTemplate())
  const original = join(dir, 'Letter.dotx')
  await writeFile(original, bytes)
  const output = join(dir, 'Saved.dotx')
  const host: TemplateFilesHost = {
    directory: () => dir,
    chooseOpen: vi.fn(async () => original),
    chooseSave: vi.fn(async () => output),
    blocked: vi.fn(() => false),
    targetAllowed: vi.fn(() => true),
    openBytes: vi.fn(async (_id, path) => new Uint8Array(await readFile(path))),
    encrypted: vi.fn(() => false),
    decrypt: vi.fn(async (value) => value),
    handOff: (value) => Buffer.from(value).toString('base64'),
    materialize: async (value) => value,
    protectCopy: vi.fn((_id, _source, value) => value),
    write: vi.fn(async (path, value) => {
      await writeFile(path, value)
    }),
  }
  return { dir, bytes, original, output, host, files: createTemplateFiles(host) }
}
describe('ordinary DOCX/DOTX template file flows', () => {
  it('lists user templates, opens a pathless candidate, and saves an independent DOTX while leaving its source unchanged', async () => {
    const { files, bytes, original, output, dir } = await setup()
    await mkdir(join(dir, 'Directory.dotx'))
    await writeFile(join(dir, '~$Letter.dotx'), bytes)
    expect((await files.list()).map((entry) => entry.name)).toEqual(['Letter.dotx'])
    const opened = await files.open(1, 'Letter.dotx')
    expect(opened).toMatchObject({ template: true, path: '', name: 'Letter.dotx' })
    const ordinary = await templateAsDocx(bytes)
    const saved = await files.save(1, 'Working.docx', ordinary.slice().buffer, original)
    expect(saved).toEqual({ ok: true, path: output })
    const zip = await JSZip.loadAsync(await readFile(output))
    expect(await zip.file('[Content_Types].xml')!.async('string')).toContain(
      'wordprocessingml.template.main+xml',
    )
    expect(
      (await docxAutoTextEntries(new Uint8Array(await readFile(output)))).map((e) => e.name),
    ).toEqual(['Signature', 'Address'])
    expect(new Uint8Array(await readFile(original))).toEqual(bytes)
  })
  it('cancellation does not write or retarget an existing template', async () => {
    const { files, host, bytes, original } = await setup()
    vi.mocked(host.chooseSave).mockResolvedValue(null)
    expect(await files.save(1, 'Work.docx', bytes.slice().buffer, original)).toEqual({ ok: false })
    expect(host.write).not.toHaveBeenCalled()
    vi.mocked(host.chooseOpen).mockResolvedValue(null)
    expect(await files.open(1)).toBeNull()
  })
  it('rechecks source permission and destination permission after the dialog and materialization', async () => {
    const { files, host, bytes, original } = await setup()
    vi.mocked(host.blocked).mockReturnValue(true)
    expect(await files.save(1, 'Work.docx', bytes.slice().buffer, original)).toEqual({ ok: false })
    expect(host.chooseSave).not.toHaveBeenCalled()
    vi.mocked(host.blocked).mockReturnValue(false)
    vi.mocked(host.targetAllowed).mockReturnValue(false)
    await files.save(1, 'Work.docx', bytes.slice().buffer, original)
    expect(host.write).not.toHaveBeenCalled()
    vi.mocked(host.targetAllowed).mockReturnValue(true)
    host.materialize = async (value) => {
      vi.mocked(host.blocked).mockReturnValue(true)
      return value
    }
    await files.save(1, 'Work.docx', bytes.slice().buffer, original)
    expect(host.write).not.toHaveBeenCalled()
  })
  it('does not silently change the confirmed extension and preserves the source password snapshot through its existing host', async () => {
    const { files, host, bytes, original, dir } = await setup()
    vi.mocked(host.chooseSave).mockResolvedValue(join(dir, 'Other.docx'))
    await files.save(1, 'Work.docx', bytes.slice().buffer, original)
    expect(host.write).not.toHaveBeenCalled()
    vi.mocked(host.chooseSave).mockResolvedValue(join(dir, 'Other.dotx'))
    await files.save(1, 'Work.docx', bytes.slice().buffer, original)
    expect(host.protectCopy).toHaveBeenCalledWith(1, original, expect.any(Uint8Array))
  })
  it('binds a password retry to the pending template and releases it with the owner', async () => {
    const { files, host } = await setup()
    vi.mocked(host.encrypted).mockReturnValue(true)
    expect(await files.decrypt(1, 'test-password')).toBeNull()
    expect(await files.open(1, 'Letter.dotx')).toMatchObject({
      template: true,
      needsPassword: true,
    })
    expect(await files.decrypt(2, 'test-password')).toBeNull()
    expect(await files.decrypt(1, 'test-password')).toMatchObject({ template: true, path: '' })
    files.release(1)
    expect(await files.decrypt(1, 'test-password')).toBeNull()
  })
})
