import type { UniverRuntime, UniverWorksheet } from './univer-state'

/**
 * `asked` as it is when an answer comes. A save meanwhile puts the same workbook into a
 * new grid and may show another sheet; a sheet that was added has another id there, and
 * is known by its name. It is brought to the front, for what acts on the sheet on
 * screen. Null when it is not there any more.
 */
export function sheetWhenAnswered(
  runtime: () => UniverRuntime | null,
  asked: UniverWorksheet,
): () => UniverWorksheet | null {
  const id = asked.getSheetId()
  const name = asked.getSheetName()
  return () => {
    const workbook = runtime()?.univerAPI.getActiveWorkbook()
    const sheet = workbook?.getSheetBySheetId(id) ?? workbook?.getSheetByName(name) ?? null
    if (workbook && sheet && workbook.getActiveSheet()?.getSheetId() !== sheet.getSheetId()) {
      workbook.setActiveSheet(sheet)
    }
    return sheet
  }
}
