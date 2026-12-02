import JSZip from 'jszip'
import { expect, test } from '@playwright/test'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { connectionWorkbook } from '../packages/xlsx-gateway/tests/fixtures/connection-workbook'
import { closeAndSaveVideo, launchShell, waitForPageWithUrl } from './helpers'

test('the workbook query list opens its loaded range without changing the file', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'uniwork-queries-'))
  try {
    const path = join(dir, 'rates.xlsx')
    const bytes = await connectionWorkbook()
    await writeFile(path, bytes)
    const opened = await launchShell({
      onboardingSeen: true,
      openFile: path,
      videoDir: 'sheets-queries',
      env: { GENOFFICE_DEBUG_HOOKS: '1' },
    })
    try {
      const page = await waitForPageWithUrl(opened.app, '://sheets/')
      await page.getByRole('button', { name: 'Data', exact: true }).click()
      await page.getByRole('button', { name: /Queries & Connections/ }).click()
      const dialog = page.getByRole('dialog', { name: 'Queries & Connections' })
      const rates = dialog.getByRole('button', { name: /Rates.*Power Query/ })
      await expect(rates).toContainText('A1:B3')
      await rates.click()
      await expect(dialog).toHaveCount(0)
      await expect
        .poll(() =>
          page.evaluate(() => {
            const debug = (
              window as unknown as {
                __genofficeDebug: {
                  univerAPI: {
                    getActiveWorkbook(): {
                      getActiveSheet(): { getActiveRange(): { getA1Notation(): string } }
                    }
                  }
                }
              }
            ).__genofficeDebug
            return debug.univerAPI
              .getActiveWorkbook()
              .getActiveSheet()
              .getActiveRange()
              .getA1Notation()
          }),
        )
        .toMatch(/A1:B3$/)
      expect(await readFile(path)).toEqual(bytes)
    } finally {
      await closeAndSaveVideo(opened, 'sheets-queries')
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a web query refresh is an undoable grid edit and leaves the saved connection intact', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'uniwork-query-refresh-'))
  try {
    const path = join(dir, 'rates.xlsx')
    const zip = await JSZip.loadAsync(await connectionWorkbook())
    const xml = (await zip.file('xl/connections.xml')!.async('string'))
      .replace(/<dbPr[^>]*\/>/, '<webPr url="https://93.184.215.14/rates.csv"/>')
      .replace('type="5"', 'type="4"')
    zip.file('xl/connections.xml', xml)
    const table = (await zip.file('xl/tables/table1.xml')!.async('string')).replace(
      'totalsRowShown="0"',
      'totalsRowCount="1" totalsRowShown="1"',
    )
    zip.file('xl/tables/table1.xml', table)
    await writeFile(path, await zip.generateAsync({ type: 'nodebuffer' }))
    const opened = await launchShell({
      onboardingSeen: true,
      openFile: path,
      videoDir: 'sheets-query-refresh',
      env: { GENOFFICE_DEBUG_HOOKS: '1' },
    })
    try {
      await opened.app.evaluate((_, modulePath) => {
        const { MockAgent, setGlobalDispatcher } = process
          .getBuiltinModule('module')
          .createRequire(modulePath)(modulePath)
        const agent = new MockAgent()
        agent.disableNetConnect()
        setGlobalDispatcher(agent)
        agent
          .get('https://93.184.215.14')
          .intercept({ method: 'GET', path: '/rates.csv' })
          .reply(200, 'Conflicting headers,Not the real header,Extra\nGBP,15.5,unused', {
            headers: { 'content-type': 'text/csv' },
          })
          .times(2)
      }, require.resolve('undici'))
      const page = await waitForPageWithUrl(opened.app, '://sheets/')
      await page.getByRole('button', { name: 'Data', exact: true }).click()
      const dialog = page.getByRole('dialog', { name: 'Queries & Connections' })
      const start = async (message = 'Outside the range: rows 0, columns 1') => {
        await page.getByRole('button', { name: /Queries & Connections/ }).click()
        await dialog.getByRole('button', { name: /Refresh query.*Rates/ }).click()
        await expect(dialog.getByRole('status')).toContainText(message)
        await page.keyboard.press('Escape')
      }
      const values = () =>
        page.evaluate(() => {
          const dbg = (
            window as unknown as {
              __genofficeDebug: {
                univerAPI: {
                  getActiveWorkbook(): {
                    getActiveSheet(): { getRange(a: string): { getValues(): unknown[][] } }
                  }
                }
              }
            }
          ).__genofficeDebug
          return dbg.univerAPI.getActiveWorkbook().getActiveSheet().getRange('A1:B3').getValues()
        })
      await expect.poll(values).toEqual(expect.arrayContaining([['USD', '1.00']]))
      const before = await values()
      await start()
      await expect.poll(values).toEqual([before[0], ['GBP', 15.5], before[2]])
      await page.getByRole('button', { name: 'Undo', exact: true }).click()
      await expect.poll(values).toEqual(before)
      await start()
      // The mock now refuses the third fetch. No cells or saved metadata change.
      await start('Could not refresh Rates')
      await expect.poll(values).toEqual([before[0], ['GBP', 15.5], before[2]])
      await opened.app.evaluate(({ webContents }) =>
        webContents
          .getAllWebContents()
          .find((w) => w.getURL().includes('://sheets/'))!
          .send('menu:action', 'save'),
      )
      await expect(async () => {
        const saved = await JSZip.loadAsync(await readFile(path))
        expect(await saved.file('xl/worksheets/sheet1.xml')!.async('string')).toContain('15.5')
        expect(await saved.file('xl/connections.xml')!.async('string')).toEqual(xml)
      }).toPass({ timeout: 15000 })
    } finally {
      await closeAndSaveVideo(opened, 'sheets-query-refresh')
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
