import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import JSZip from 'jszip'
import { expect, it } from 'vitest'
import { run, tempDir } from './helpers'
import { hasLibreOffice } from './legacy-office-availability'

const budget = join(__dirname, '../../../apps/shell/tests/fixtures/legacy/vn-budget.xls')

it.skipIf(!hasLibreOffice)(
  'converts an XLS budget with editable formulas on multiple sheets',
  async () => {
    const before = readFileSync(budget)
    const out = join(tempDir(), 'budget.xlsx')
    const r = await run(['convert', budget, '--to', 'xlsx', '--out', out, '--json'])
    expect(r.code, r.stdout).toBe(0)
    expect(r.json().detail).toMatchObject({ via: 'libreoffice', sheets: 3 })
    expect(r.json().detail.cells).toBeGreaterThan(0)
    const zip = await JSZip.loadAsync(readFileSync(out))
    expect(await zip.file('xl/worksheets/sheet1.xml')!.async('string')).toContain('SUM(B2:B4)</f>')
    expect(await zip.file('xl/worksheets/sheet2.xml')!.async('string')).toContain('B2+C2</f>')
    expect(readFileSync(budget).equals(before)).toBe(true)
  },
)

it.each([
  [join(__dirname, 'fixtures/legacy.doc'), 'docx'],
  [budget, 'xlsx'],
  [join(__dirname, '../../file-parse/tests/fixtures/legacy-sample.ppt'), 'pptx'],
])(
  'reports an unavailable converter and preserves the existing destination: %s',
  async (input, to) => {
    const dir = tempDir()
    const out = join(dir, `previous.${to}`)
    const previous = Buffer.from('existing destination')
    writeFileSync(out, previous)
    const r = await run(['convert', input, '--to', to, '--out', out, '--force', '--json'], {
      env: { ...process.env, GENOFFICE_LO_DIR: join(dir, 'absent') },
    })
    expect(r.code).toBe(4)
    expect(r.json()).toMatchObject({
      error: 'app_unavailable',
      detail: { reason: 'converter_missing' },
    })
    expect(readFileSync(out).equals(previous)).toBe(true)
  },
)
