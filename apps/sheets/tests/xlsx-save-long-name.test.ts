import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import JSZip from 'jszip'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { saveWorkbookViaSidecar } from '@genoffice/xlsx-gateway/gateway/xlsx-package-io'

import { buildEditFixture } from './fixture-builder'

describe('saving a workbook with a long file name', () => {
  let directory: string

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'xlsx-long-name-'))
  })
  afterEach(() => rm(directory, { recursive: true, force: true }))

  // 220 of the 255 letters a name may have: the temporary file beside it needs a name of its own
  it('writes its temporary file under a name the folder takes', async () => {
    const name = `${'a'.repeat(215)}.xlsx`
    const targetPath = join(directory, name)
    const source = await buildEditFixture()
    await writeFile(targetPath, source)
    const parts = await JSZip.loadAsync(source)
    const entries = Object.values(parts.files)
      .filter((part) => !part.dir)
      .map((part) => ({ name: part.name, crc32: 0, compressedSize: 0, uncompressedSize: 0 }))

    await saveWorkbookViaSidecar({
      // stands for the sidecar: what matters is the file it is asked to create
      client: {
        archiveManifest: async () => ({ entries }),
        readEntries: async (request: { entries: string[]; outputDir: string }) => ({
          entries: await Promise.all(
            request.entries.map(async (name, index) => {
              const path = join(request.outputDir, `${index}.bin`)
              await writeFile(path, await parts.file(name)!.async('nodebuffer'))
              return { name, path }
            }),
          ),
        }),
        scanEntries: async () => ({ matches: [] }),
        saveArchive: async (request: { targetPath: string }) => {
          await writeFile(request.targetPath, 'saved')
          return { beforeEntries: entries, afterEntries: entries }
        },
      } as never,
      sourcePath: targetPath,
      targetPath,
      edits: [],
    })

    expect(await readdir(directory)).toEqual([name])
  })
})
