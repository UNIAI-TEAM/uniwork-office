import type { zh } from './zh'

export const th = {
  convertToMarkdown: 'PDF เป็น Markdown',
  convertToHtml: 'PDF เป็น HTML',
  convertTextPreparing: 'กำลังแปลงเป็น {format}… กำลังเตรียม…',
  convertTextRunning: 'กำลังแปลงเป็น {format}… หน้า {page} / {total}',
  pdfConvertFailedMsg: 'ส่งออกเป็น Markdown / HTML ไม่สำเร็จ',
  pdfMdLocalMissingMsg: 'เนื้อหาบางส่วนหายไปจาก Markdown',
  pdfMdLocalScannedDetail:
    'ไม่สามารถรู้จำข้อความที่แก้ไขได้ ไฟล์ Markdown จึงไม่มีเนื้อหาที่ใช้งานได้',
  pdfMdLocalDroppedDetail:
    'หน้า {pages} ไม่สามารถสร้างเค้าโครงใหม่ได้อย่างน่าเชื่อถือ Markdown ไม่รองรับรูปภาพ เนื้อหาของหน้าเหล่านี้จึงหายไป',
} satisfies Record<keyof typeof zh, string>
