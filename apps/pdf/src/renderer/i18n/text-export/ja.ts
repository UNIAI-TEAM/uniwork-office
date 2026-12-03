import type { zh } from './zh'

export const ja = {
  convertToMarkdown: 'Markdown に変換',
  convertToHtml: 'HTML に変換',
  convertTextPreparing: '{format} に変換中：準備中…',
  convertTextRunning: '{format} に変換中：{page} / {total} ページ',
  pdfConvertFailedMsg: 'Markdown / HTML への書き出しに失敗しました',
  pdfMdLocalMissingMsg: 'Markdown に一部の内容が含まれていません',
  pdfMdLocalScannedDetail:
    '編集可能なテキストを認識できなかったため、Markdown ファイルに利用できる内容がありません。',
  pdfMdLocalDroppedDetail:
    'ページ {pages} はレイアウトを確実に再構築できませんでした。Markdown は画像を保持できないため、これらのページの内容は含まれていません。',
} satisfies Record<keyof typeof zh, string>
