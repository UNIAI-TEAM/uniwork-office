import type { zh } from './zh'

export const zhTW = {
  convertToMarkdown: 'PDF 轉 Markdown',
  convertToHtml: 'PDF 轉 HTML',
  convertTextPreparing: '正在轉換為 {format}：準備中…',
  convertTextRunning: '正在轉換為 {format}：第 {page} / {total} 頁',
  pdfConvertFailedMsg: '匯出為 Markdown / HTML 失敗',
  pdfMdLocalMissingMsg: 'Markdown 中缺少部分內容',
  pdfMdLocalScannedDetail: '未能辨識出可編輯的文字，Markdown 檔案沒有可用內容。',
  pdfMdLocalDroppedDetail: '第 {pages} 頁無法可靠重建，Markdown 不含圖片，該頁內容已缺失。',
} satisfies Record<keyof typeof zh, string>
