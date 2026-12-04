import type { zh } from './zh'

export const vi = {
  convertToMarkdown: 'PDF sang Markdown',
  convertToHtml: 'PDF sang HTML',
  convertTextPreparing: 'Đang chuyển đổi sang {format}: đang chuẩn bị…',
  convertTextRunning: 'Đang chuyển đổi sang {format}… trang {page} / {total}',
  pdfConvertFailedMsg: 'Xuất dưới dạng Markdown / HTML thất bại',
  pdfMdLocalMissingMsg: 'Markdown thiếu một phần nội dung',
  pdfMdLocalScannedDetail:
    'Không nhận dạng được văn bản có thể chỉnh sửa, tệp Markdown không có nội dung sử dụng được.',
  pdfMdLocalDroppedDetail:
    'Trang {pages} không thể tái dựng đáng tin cậy; Markdown không chứa được hình ảnh nên nội dung các trang này bị thiếu.',
} satisfies Record<keyof typeof zh, string>
