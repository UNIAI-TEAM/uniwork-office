import { test, expect, type Page } from '@playwright/test'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import JSZip from 'jszip'
import { closeAndSaveVideo, launchShell, waitForPageWithUrl } from './helpers'

process.env.GENOFFICE_DEBUG_HOOKS = '1'

async function ordinaryWorkbook(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'sheets-shortcuts-'))
  const path = join(dir, 'Shortcuts.xlsx')
  const zip = new JSZip()
  zip.file(
    '[Content_Types].xml',
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>',
  )
  zip.file(
    '_rels/.rels',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
  )
  zip.file(
    'xl/workbook.xml',
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Data" sheetId="1" r:id="rId1"/><sheet name="Locked" sheetId="2" r:id="rId2"/></sheets></workbook>',
  )
  zip.file(
    'xl/_rels/workbook.xml.rels',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>',
  )
  zip.file(
    'xl/styles.xml',
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs></styleSheet>',
  )
  zip.file(
    'xl/worksheets/sheet1.xml',
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:AK201"/><sheetData><row r="1"><c r="H1" t="inlineStr"><is><t>Yes</t></is></c></row><row r="2"><c r="B2"><v>1</v></c><c r="C2"><v>2</v></c></row><row r="3"><c r="B3"><v>3</v></c><c r="C3"><v>4</v></c></row><row r="5"><c r="D5"><f>SUM(B2:C3)</f><v>10</v></c></row><row r="199"><c r="AI199"><v>200</v></c></row></sheetData><mergeCells count="1"><mergeCell ref="AI199:AK201"/></mergeCells><dataValidations count="1"><dataValidation type="list" sqref="H1"><formula1>"Yes,No"</formula1></dataValidation></dataValidations></worksheet>',
  )
  zip.file(
    'xl/worksheets/sheet2.xml',
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:B3"/><sheetData><row r="1"><c r="A1"><v>1</v></c></row><row r="2"><c r="A2"><v>2</v></c></row></sheetData><sheetProtection sheet="1"/></worksheet>',
  )
  await writeFile(path, await zip.generateAsync({ type: 'nodebuffer' }))
  return path
}

async function activate(page: Page, row: number, column: number): Promise<void> {
  await page.evaluate(
    ([r, c]) => {
      const book = (window as any).__genofficeDebug.univerAPI.getActiveWorkbook()
      book.setActiveRange(book.getActiveSheet().getRange(r, c))
    },
    [row, column],
  )
}
async function cell(page: Page, row: number, column: number): Promise<any> {
  return page.evaluate(
    ([r, c]) => {
      const range = (window as any).__genofficeDebug.univerAPI
        .getActiveWorkbook()
        .getActiveSheet()
        .getRange(r, c)
      return {
        value: range.getValue(),
        formula: range.getFormula(),
        style: range.getCellStyleData(),
      }
    },
    [row, column],
  )
}
async function selection(page: Page): Promise<any> {
  return page.evaluate(() =>
    (window as any).__genofficeDebug.univerAPI.getActiveWorkbook().getActiveRange().getRange(),
  )
}

test('Sheets keys extend/reveal, copy, redo-or-repeat and respect editor/modal/protection gates', async () => {
  const launched = await launchShell({
    onboardingSeen: true,
    videoDir: 'sheets-shortcut-integration',
    openFile: await ordinaryWorkbook(),
  })
  try {
    const page = await waitForPageWithUrl(
      launched.app,
      process.env.SHEETS_RENDERER_URL
        ? new URL(process.env.SHEETS_RENDERER_URL).host
        : '://sheets/',
    )
    // CDP keyboard events bypass Electron's menu accelerator processing.
    // Invoke the real Ctrl+Y menu item to verify its native-to-renderer route.
    const menuRedo = async () =>
      launched.app.evaluate(({ Menu }) => {
        const find = (items: any[]): any => {
          for (const item of items) {
            if (item.accelerator === 'CmdOrCtrl+Y') return item
            const nested = item.submenu && find(item.submenu.items)
            if (nested) return nested
          }
        }
        const redo = find(Menu.getApplicationMenu()!.items)
        if (!redo) throw new Error('Native Ctrl+Y menu accelerator missing')
        redo.click()
      })
    await page.waitForFunction(() =>
      Boolean((window as any).__genofficeDebug?.univerAPI?.getActiveWorkbook()?.getActiveSheet()),
    )
    await expect(page.locator('.workbook-opening-screen')).toHaveCount(0)
    await page.waitForFunction(
      () =>
        (window as any).__genofficeDebug.univerAPI
          .getActiveWorkbook()
          .getActiveSheet()
          .getSheet()
          .getConfig().mergeData.length === 1,
    )
    await page.bringToFront()
    const canvas = page.locator('canvas').filter({ visible: true })
    const box = await canvas.evaluateAll((els) => {
      const r = els
        .map((el) => el.getBoundingClientRect())
        .sort((a, b) => b.width * b.height - a.width * a.height)[0]!
      return { x: r.x, y: r.y }
    })
    // The initial open restores workbench focus after mounting; real grid
    // focus must own Univer's context before shortcut assertions begin.
    const focusGrid = async () => {
      await expect(async () => {
        await page.keyboard.press('Escape')
        await page.mouse.click(box.x + 110, box.y + 65)
        const context = await page.evaluate(() => (window as any).__genofficeDebug.focusContext())
        expect(
          context.editorFocused &&
            !context.editorActivated &&
            context.docHasFocus &&
            context.focusedUnitId === context.activeWorkbookId,
        ).toBe(true)
      }).toPass()
    }
    await focusGrid()
    await expect.poll(async () => (await cell(page, 2, 2)).value).toBe(4)
    await expect(page.locator('.dialog-backdrop')).toHaveCount(0)
    await activate(page, 2, 2)
    await page.keyboard.press('Control+Shift+Digit8')
    await expect
      .poll(() => selection(page))
      .toMatchObject({ startRow: 1, endRow: 2, startColumn: 1, endColumn: 2 })
    await page.keyboard.press('Shift+Home')
    await expect
      .poll(() => selection(page))
      .toMatchObject({ startRow: 1, endRow: 2, startColumn: 0, endColumn: 2 })
    await page.keyboard.press('Control+Shift+End')
    await expect.poll(() => selection(page)).toMatchObject({ endRow: 200, endColumn: 36 })
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (window as any).__genofficeDebug.univerAPI
              .getActiveWorkbook()
              .getActiveSheet()
              .getVisibleRange().endRow,
        ),
      )
      .toBeGreaterThanOrEqual(200)
    await page.keyboard.press('Control+Shift+Home')
    await expect
      .poll(() => selection(page))
      .toMatchObject({ startRow: 0, startColumn: 0, endRow: 2, endColumn: 2 })

    await activate(page, 5, 3)
    await page.keyboard.press('Control+Quote')
    await expect.poll(async () => (await cell(page, 5, 3)).formula).toBe('=SUM(B2:C3)')
    // Copy the original formula's known cached result, independently of the
    // asynchronous recalculation of the formula just entered in D6.
    await activate(page, 5, 3)
    await page.keyboard.press('Control+Shift+Quote')
    await expect.poll(async () => (await cell(page, 5, 3)).value).toBe(10)
    expect((await cell(page, 5, 3)).formula).toBeFalsy()

    // Literal text must survive value-copy without becoming a formula or number.
    await page.evaluate(() => {
      const sheet = (window as any).__genofficeDebug.univerAPI.getActiveWorkbook().getActiveSheet()
      sheet.getRange(4, 4).setValue({ v: '=Status', t: 1 })
      sheet.getRange(4, 5).setValue({ v: '00123', t: 1 })
    })
    await activate(page, 5, 4)
    await page.keyboard.press('Control+Shift+Quote')
    await expect.poll(async () => (await cell(page, 5, 4)).value).toBe('=Status')
    expect((await cell(page, 5, 4)).formula).toBeFalsy()
    await activate(page, 5, 5)
    await page.keyboard.press('Control+Shift+Quote')
    await expect.poll(async () => (await cell(page, 5, 5)).value).toBe('00123')

    await activate(page, 0, 7)
    await page.keyboard.press('Alt+ArrowDown')
    await expect(page.getByText('No', { exact: true }).last()).toBeVisible()
    await page.keyboard.press('Escape')
    await focusGrid()
    await activate(page, 2, 2)
    await page.evaluate(() =>
      (window as any).__genofficeDebug.univerAPI
        .getActiveWorkbook()
        .getActiveSheet()
        .scrollToCell(150, 20),
    )
    await page.keyboard.press('Control+Backspace')
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (window as any).__genofficeDebug.univerAPI
              .getActiveWorkbook()
              .getActiveSheet()
              .getVisibleRange().startRow,
        ),
      )
      .toBeLessThanOrEqual(2)

    const name = page.locator('[data-u-comp="defined-name"] input')
    await name.fill('ABC123')
    await page.keyboard.press('Shift+Home')
    expect(
      await name.evaluate((input: HTMLInputElement) => [input.selectionStart, input.selectionEnd]),
    ).toEqual([0, 6])
    await menuRedo()
    expect((await cell(page, 2, 2)).value).toBe(4)
    await focusGrid()

    await activate(page, 8, 0)
    await page.keyboard.press('Control+Digit2')
    await expect.poll(async () => (await cell(page, 8, 0)).style?.bl).toBe(1)
    await activate(page, 8, 1)
    await menuRedo()
    await expect.poll(async () => (await cell(page, 8, 1)).style?.bl).toBe(1)
    await page.keyboard.press('Control+Z')
    await expect.poll(async () => (await cell(page, 8, 1)).style?.bl ?? 0).toBe(0)
    await activate(page, 8, 2)
    await menuRedo()
    await expect.poll(async () => (await cell(page, 8, 1)).style?.bl).toBe(1)
    expect((await cell(page, 8, 2)).style?.bl ?? 0).toBe(0)
    await page.keyboard.press('Control+Shift+Z')
    expect((await cell(page, 8, 2)).style?.bl ?? 0).toBe(0)

    await page.keyboard.press('F2')
    await expect
      .poll(() =>
        page.evaluate(() =>
          (window as any).__genofficeDebug.univerAPI.getActiveWorkbook().isCellEditing(),
        ),
      )
      .toBe(true)
    await page.keyboard.type('Draft')
    await page.keyboard.press('Shift+Home')
    await page.keyboard.press('Control+Digit2')
    expect((await cell(page, 8, 2)).style?.bl ?? 0).toBe(0)
    await page.keyboard.press('Escape')

    // Text input owns Shift+Home and Ctrl+Y; a modal must not repeat grid formatting.
    await page.keyboard.press('Control+G')
    await expect(page.locator('.dialog-backdrop')).toBeVisible()
    await menuRedo()
    expect((await cell(page, 8, 2)).style?.bl ?? 0).toBe(0)
    await page.keyboard.press('Escape')
    await page.evaluate(() => {
      const book = (window as any).__genofficeDebug.univerAPI.getActiveWorkbook()
      book.setActiveSheet(book.getSheets().find((s: any) => s.getSheetName() === 'Locked'))
    })
    await focusGrid()
    await activate(page, 1, 0)
    await page.keyboard.press('Control+Quote')
    await page.keyboard.press('Control+Digit2')
    await menuRedo()
    expect((await cell(page, 1, 0)).value).toBe(2)
    expect((await cell(page, 1, 0)).style?.bl ?? 0).toBe(0)
  } finally {
    await closeAndSaveVideo(launched, 'sheets-shortcut-integration')
  }
})
