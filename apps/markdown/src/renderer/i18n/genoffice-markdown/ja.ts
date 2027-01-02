import type { zh } from './zh'

export const ja = {
  backlinks: 'バックリンク',
  backlinksEmpty: 'まだどのノートもリンクしていません。',
  backlinksRefresh: 'バックリンクを更新',
  graph: 'グラフビュー',
  graphClose: 'グラフを閉じる',
  graphEmpty: 'ボールトにノートがまだありません。',
  graphTruncated: 'ノートが多すぎます。グラフには先頭 {shown} / {total} 件のみ表示しています。',
  suggestCreateNote: '新規ノートを作成',
  tags: 'タグ',
  tagsEmpty: 'ボールトに #タグはまだありません',
  blockLink: 'ブロックへのリンクをコピー',
  blockLinkCopied: '{link} をコピーしました',
  blockLinkNone: 'ここにリンクできるブロックはありません',
  insertFootnote: '脚注',
  statusWords: '{n} 語',
  statusChars: '{n} 文字',
  highlight: 'ハイライト',
  diskChangedMsg: 'このファイルは他のプログラムによって変更されました。',
  diskConflictMsg: 'このファイルはディスク上で変更されています。保存するとその変更を上書きします。',
  diskReload: '再読み込み',
  diskKeepMine: '自分の内容を保持',
  diskOverwrite: '上書きする',
  aiEditsPaused:
    'Mind がこのドキュメントを処理中です。あなたの編集は一時停止されています。続けるには Mind を停止してください。',
} satisfies Record<keyof typeof zh, string>
