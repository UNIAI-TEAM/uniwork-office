import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, it } from 'vitest'
import {
  buildSofficeArgs,
  convertLegacyFile,
  sofficeRelativePathForPlatform,
} from '../src/legacy-converter'

let dir: string
it.runIf(process.platform === 'win32')(
  'passes a private profile as a directory URL, including non-ASCII and reserved characters',
  () => {
    const profileDir = join(tmpdir(), 'préférences 50% #1')
    const [arg] = buildSofficeArgs({
      profileDir,
      inputPath: 'in.doc',
      outDir: 'out',
      sourceFormat: 'doc',
      targetFormat: 'docx',
    })
    const url = arg!.slice('-env:UserInstallation='.length)
    expect(url.endsWith('/')).toBe(true)
    expect(resolve(fileURLToPath(url))).toBe(resolve(profileDir))
  },
)
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'local-converter-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

it('honors cancellation during the initial read even for a misnamed modern file', async () => {
  const controller = new AbortController()
  const input = resolve(import.meta.dirname, '../../../web/fixtures/long.docx')
  const result = convertLegacyFile(input, { sourceFormat: 'doc', signal: controller.signal })
  controller.abort()
  await expect(result).rejects.toMatchObject({ code: 'cancelled' })
})

it.each(['split UTF-8', 'oversized chunk'])(
  'preserves bounded converter diagnostics: %s',
  async (kind) => {
    const bin = join(dir, sofficeRelativePathForPlatform())
    await mkdir(dirname(bin), { recursive: true })
    await writeFile(bin, '') // resolve the job layout; spawn an ordinary Node child below
    const input = resolve(
      import.meta.dirname,
      '../../../apps/shell/tests/fixtures/legacy/poi-test-fields.doc',
    )
    const message = 'Conversion: réunion – 会議'
    const script =
      kind === 'split UTF-8'
        ? `const b=Buffer.from(${JSON.stringify(message)});const i=b.indexOf(Buffer.from('会'))+1;
       process.stderr.write(b.subarray(0,i),()=>setTimeout(()=>process.stderr.write(b.subarray(i)),15))`
        : 'process.stderr.write(Buffer.alloc(55_000, 65))'
    await expect(
      convertLegacyFile(input, {
        loOptions: { envDir: dir },
        tempRoot: dir,
        spawnFn: (_exe, _args, opts) =>
          spawn(process.execPath, ['-e', script], {
            cwd: opts.cwd,
            stdio: ['ignore', 'pipe', 'pipe'],
            windowsHide: true,
          }),
        // The diagnostic fixture has no helpers and exits by itself.
        killTreeDeps: { probePid: () => {}, killPosixTree: () => {}, killGroup: () => {} },
      }),
    ).rejects.toMatchObject({
      code: 'failed',
      detail: kind === 'split UTF-8' ? message : 'A'.repeat(16_384),
    })
    expect(await readdir(join(dir, 'genoffice-lo-jobs'))).toEqual([])
  },
)
