import type { zh } from './zh'

export const hu = {
  convertToWordPreparing: 'Átalakítás Wordbe: előkészítés…',
  convertToWordRunning: 'Átalakítás Wordbe… {page}. oldal, összesen: {total}',
  convertToExcelPreparing: 'Átalakítás Excelbe: előkészítés…',
  convertToExcelRunning: 'Átalakítás Excelbe… {page}. oldal, összesen: {total}',
  convertToPptPreparing: 'Átalakítás PowerPointba: előkészítés…',
  convertToPptRunning: 'Átalakítás PowerPointba… {page}. oldal, összesen: {total}',
} satisfies Record<keyof typeof zh, string>
