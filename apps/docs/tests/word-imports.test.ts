// @vitest-environment node
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { describe, expect, it, vi } from 'vitest'
import {
  buildBlankDocx,
  buildThmx,
  readDocxThemeXml,
  readThemeFileXml,
  themeOfXml,
  parseDocx,
  saveDocx,
} from '@genoffice/docx-engine'
import { createWordImports, type WordImportHost } from '../src/main/word-imports'

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'word-imports-'))
  const source = join(dir, 'Report.docx')
  const original = await buildBlankDocx()
  await writeFile(source, original)
  const themes = join(dir, 'Themes')
  await mkdir(themes)
  const target = join(themes, 'Report.thmx')
  const host: WordImportHost = {
    directory: () => themes,
    chooseOpen: vi.fn(async () => source),
    chooseSave: vi.fn(async () => target),
    blocked: vi.fn(() => false),
    targetAllowed: vi.fn(() => true),
    write: vi.fn(async (path, bytes) => {
      await writeFile(path, bytes)
    }),
  }
  return { original, source, target, host, files: createWordImports(host) }
}

describe('ordinary combine and custom-theme file boundaries', () => {
  it('reads an ordinary revision without changing source bytes', async () => {
    const { files, source, original, host } = await setup()
    const picked = await files.pick(1, 'combine')
    expect(picked?.name).toBe('Report.docx')
    expect(picked && 'data' in picked && picked.data && new Uint8Array(picked.data)).toEqual(
      original,
    )
    expect(new Uint8Array(await readFile(source))).toEqual(original)
    expect(host.write).not.toHaveBeenCalled()
    vi.mocked(host.blocked).mockReturnValue(true)
    expect(await files.pick(1, 'combine')).toBeNull()
  })
  it('exports an ordinary THMX, lists it, imports it and saves its look into a DOCX', async () => {
    const { files, source, target, original, host } = await setup()
    const xml = await readDocxThemeXml(original, {
      fonts: { major: 'Georgia', minor: 'Arial' },
      colors: { accent1: '2468AC' },
    })
    expect(await files.save(1, 'Report.docx', xml, source)).toEqual({ ok: true, path: target })
    expect(new Uint8Array(await readFile(source))).toEqual(original)
    expect((await files.list(1)).map((e) => e.name)).toEqual(['Report.thmx'])
    vi.mocked(host.chooseOpen).mockResolvedValue(target)
    const picked = await files.pick(1, 'theme')
    const theme = picked && 'xml' in picked && picked.xml ? themeOfXml(picked.xml) : null
    expect(theme?.fonts).toMatchObject({ major: 'Georgia', minor: 'Arial' })
    expect(theme?.colors.accent1).toBe('2468AC')
    const parsed = await parseDocx(original)
    const bytes = await saveDocx(
      parsed,
      parsed.blocks.flatMap((b) =>
        b.hidden || b.docxIndex === null
          ? []
          : [{ kind: 'original' as const, docxIndex: b.docxIndex }],
      ),
      {
        themeFonts: theme!.fonts,
        themeColors: theme!.colors,
        themeFormat: theme!.format,
      },
    )
    const output = join(target, '..', 'Themed report.docx')
    await writeFile(output, bytes)
    const reopened = await parseDocx(new Uint8Array(await readFile(output)))
    expect(reopened.themeColors?.accent1).toBe('2468AC')
    expect(
      themeOfXml((await readThemeFileXml(new Uint8Array(await readFile(target))))!)?.name,
    ).toBe('Report')
    expect(await buildThmx(xml)).toBeInstanceOf(Uint8Array)
  })
  it('keeps cancellation and late source/destination refusals ahead of writes', async () => {
    const { files, source, original, host, target } = await setup()
    const xml = await readDocxThemeXml(original)
    vi.mocked(host.chooseSave).mockResolvedValue(null)
    expect(await files.save(1, 'Report', xml, source)).toEqual({ ok: false })
    vi.mocked(host.chooseSave).mockImplementation(async () => {
      vi.mocked(host.blocked).mockReturnValue(true)
      return target
    })
    expect(await files.save(1, 'Report', xml, source)).toEqual({ ok: false })
    vi.mocked(host.blocked).mockReturnValue(false)
    vi.mocked(host.chooseSave).mockResolvedValue(target)
    vi.mocked(host.targetAllowed).mockReturnValue(false)
    expect(await files.save(1, 'Report', xml, source)).toEqual({ ok: false })
    expect(host.write).not.toHaveBeenCalled()
  })
})
