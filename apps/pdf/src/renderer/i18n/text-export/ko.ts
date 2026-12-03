import type { zh } from './zh'

export const ko = {
  convertToMarkdown: 'Markdown로 변환',
  convertToHtml: 'HTML로 변환',
  convertTextPreparing: '{format}로 변환 중… 준비 중…',
  convertTextRunning: '{format}로 변환 중… {page} / {total}페이지',
  pdfConvertFailedMsg: 'Markdown / HTML로 내보내기 실패',
  pdfMdLocalMissingMsg: 'Markdown에 일부 내용이 빠져 있습니다',
  pdfMdLocalScannedDetail:
    '편집 가능한 텍스트를 인식하지 못해 Markdown 파일에 사용할 수 있는 내용이 없습니다.',
  pdfMdLocalDroppedDetail:
    '{pages} 페이지는 레이아웃을 안정적으로 재구성할 수 없었습니다. Markdown은 이미지를 담을 수 없어 해당 페이지의 내용이 빠져 있습니다.',
} satisfies Record<keyof typeof zh, string>
