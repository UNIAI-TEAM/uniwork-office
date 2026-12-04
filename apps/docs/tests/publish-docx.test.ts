import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { publishNewDocx } from '../src/main/publish-docx'

it('stops if the first-save chooser keeps returning an occupied name and cleans its staging directory', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'docs-publish-'))
  try {
    const file = join(dir, 'Report.docx')
    await writeFile(file, 'original')
    let attempts = 0
    await expect(
      publishNewDocx(
        dir,
        () => {
          if (++attempts > 2) throw new Error('chooser repeated without progress')
          return file
        },
        Buffer.from('new'),
        true,
      ),
    ).rejects.toMatchObject({ code: 'EEXIST' })
    expect(await readFile(file, 'utf8')).toBe('original')
    expect(await readdir(dir)).toEqual(['Report.docx'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
