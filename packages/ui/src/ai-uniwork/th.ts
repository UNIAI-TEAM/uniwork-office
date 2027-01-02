import type { zh } from './zh'

export const th = {
  // S7 provider row, picker footer and composer notes
  aiUniworkProvider: 'Mind',
  aiUniworkCreditsAria: 'เครดิตคงเหลือ {remaining} จาก {limit}',
  aiUniworkFooterSignIn: 'ลงชื่อเข้าใช้ UniWork เพื่อใช้ Mind',
  aiUniworkSignedOut: 'คุณออกจากระบบ UniWork แล้ว ลงชื่อเข้าใช้อีกครั้ง',
  aiUniworkOff: 'Mind ปิดอยู่สำหรับเอกสารนี้',
  aiUniworkViewOnly: 'ดูอย่างเดียว: Mind ตอบได้แต่แก้ไขหรือบันทึกเอกสารไม่ได้',

  // S8 disclosure
  aiUniworkDisclosure:
    'Mind อ่านเนื้อหาที่เปิดอยู่ในเอกสารนี้ รวมถึงการเปลี่ยนแปลงที่ยังไม่บันทึก และส่งไปยัง UniWork และผู้ให้บริการโมเดลเพื่อตอบ การทำงานแต่ละครั้งใช้เครดิต AI ของ {org} Mind ไม่บันทึกแทนคุณ โปรดตรวจทานแล้วกดบันทึก',
  aiUniworkItsOrg: 'องค์กรของเอกสารนี้',
  aiUniworkDisclosureLabel: 'สิ่งที่ Mind ได้รับ',
  aiUniworkDisclosureShort:
    'ส่งเนื้อหาที่เปิดอยู่ (รวมที่ยังไม่บันทึก) ไปยัง UniWork · เครดิตของ {org}',
  aiUniworkLocalFile:
    'ไฟล์นี้อยู่บนคอมพิวเตอร์ของคุณ ไม่ได้อยู่ใน UniWork เมื่อใช้ Mind เนื้อหาของไฟล์ที่เปิดอยู่จะถูกส่งไปยัง UniWork และใช้เครดิต AI ของ {org} ไฟล์จะไม่ถูกอัปโหลดเป็นเอกสาร UniWork',
  aiUniworkAck: 'เข้าใจแล้ว',
  aiUniworkLearnMore: 'ดูข้อมูลเพิ่มเติม',
  aiUniworkDetails: 'รายละเอียด',
  aiUniworkSendNeedsAck: 'โปรดอ่านและยืนยันประกาศก่อนส่ง',

  // S9 result chips and run controls
  aiResultAnswer: 'คำตอบ',
  aiResultClarify: 'ต้องการคำชี้แจง',
  aiResultEdited: 'แก้ไขในเอกสารแล้ว',
  aiResultUnsupported: 'ยังไม่รองรับ',
  aiResultError: 'ข้อผิดพลาด',
  aiResultEditedHint: 'ยังไม่บันทึก — เลิกทำด้วย Ctrl/⌘+Z หรือกดบันทึกเมื่อถูกต้องแล้ว',
  aiResultViewChanges: 'ดูการเปลี่ยนแปลง',
  aiRunStop: 'หยุด',
  aiRunSend: 'ส่ง',
  aiRunRunning: 'กำลังทำงาน… กดหยุดหรือ Esc เพื่อหยุด',
  aiRunStopped: 'หยุดแล้ว การเปลี่ยนแปลงที่นำไปใช้แล้ว (ถ้ามี) ยังอยู่ในเอกสารและเลิกทำได้',
  aiRunRetry: 'ลองอีกครั้ง',
  aiRunAskAgain: 'ถามต่อ',
  aiRunOpenInApp: 'เปิดในแอป',
  aiConversationRestarted:
    'การสนทนาก่อนหน้าหมดอายุ Mind จึงเริ่มการสนทนาใหม่และจำข้อความก่อนหน้าไม่ได้แล้ว ส่งคำถามอีกครั้งเพื่อดำเนินการต่อ',
  aiConversationBoundary: 'การสนทนาใหม่กับ {provider}: ข้อความด้านบนจะไม่ถูกส่งไปด้วย',

  // S10 run errors (the panel shows one at a time; the document and Save keep working)
  aiErrRunLimit:
    'การทำงานครั้งนี้ถึงขีดจำกัดจำนวนขั้นตอนของ Mind แล้ว ผลลัพธ์ที่ได้จนถึงตอนนี้ยังคงอยู่ โปรดแบ่งคำขอแล้วถามต่อ',
  aiErrCredits: 'องค์กรของคุณใช้เครดิต AI ของรอบนี้หมดแล้ว การทำงานครั้งนี้หยุดแล้ว',
  aiErrEntitlement: 'แผนขององค์กรคุณไม่รวม Mind อีกต่อไป',
  aiErrRateLimited: 'คุณส่งเร็วเกินไป ลองอีกครั้งใน {seconds} วินาที',
  aiErrRateLimitedNoWait: 'คุณส่งเร็วเกินไป ลองอีกครั้งในอีกไม่กี่นาที',
  aiErrUnavailable: 'Mind ไม่ตอบสนองในขณะนี้ เอกสารและการบันทึกยังใช้งานได้ตามปกติ',
  aiErrGeneric:
    'Mind พบปัญหาที่ไม่คาดคิด การทำงานครั้งนี้จึงหยุดลง เอกสารและการบันทึกยังใช้งานได้ตามปกติ',
  aiErrDisconnected:
    'การเชื่อมต่อขาดหาย การทำงานครั้งนี้จึงหยุด การเปลี่ยนแปลงที่นำไปใช้แล้ว (ถ้ามี) ยังอยู่ในเอกสารและเลิกทำได้',
  aiErrOffline: 'คุณออฟไลน์อยู่ Mind ไม่ทำงานแบบออฟไลน์และคำขอจะไม่ถูกเข้าคิว',
  aiErrSession:
    'เซสชัน UniWork ของคุณหมดอายุ การทำงานครั้งนี้จึงหยุด ลงชื่อเข้าใช้อีกครั้งเพื่อดำเนินการต่อ',
  aiErrRevoked: 'คุณไม่มีสิทธิ์เข้าถึงเอกสารนี้แล้ว การทำงานของ Mind จึงหยุด',
  aiErrDowngraded: 'สิทธิ์ของคุณเพิ่งเปลี่ยนเป็นดูอย่างเดียว Mind จึงหยุดแก้ไข แต่ยังตอบต่อไป',
  aiErrCapabilityOff: 'Mind เพิ่งถูกปิดสำหรับเอกสารนี้ การทำงานจึงหยุดหลังขั้นตอนปัจจุบัน',
  aiErrUnsupported: 'Mind ยังทำสิ่งนี้ใน {module} ไม่ได้',
  aiErrViewOnlyEdit: 'คุณมีสิทธิ์ดูเอกสารนี้เท่านั้น Mind จึงแก้ไขไม่ได้',
  // UniWork AI question limits (the façade takes text up to 8,000 characters)
  aiErrQuestionTooLong: 'คำขอยาวเกินไปสำหรับ Mind โปรดย่อให้ต่ำกว่า 8,000 อักขระแล้วส่งอีกครั้ง',
  aiErrQuestionRejected: 'Mind รับคำขอนี้ไม่ได้ โปรดแก้ไขคำขอแล้วส่งอีกครั้ง',
  aiUniworkImagesNotSent: 'ระบบไม่ส่งรูปภาพไปยัง Mind ส่งเฉพาะข้อความของคุณเท่านั้น',
  // Cloud state, credits and account actions (shared with picker footer and composer note)
  cloudStateNotEntitled: 'ไม่รวมในแพ็กเกจของคุณ',
  cloudStateExhausted: 'เครดิต AI หมดแล้ว',
  cloudStateUnavailable: 'ใช้งานไม่ได้ในขณะนี้',
  cloudStateInactive: 'การสมัครสมาชิกไม่ใช้งาน',
  cloudCreditsLeft: 'เหลือ {remaining} / {limit}',
  cloudCreditsUnlimited: 'ไม่จำกัด',
  cloudInactiveBody:
    'การสมัครสมาชิก UniWork ขององค์กรไม่ได้ใช้งานอยู่ Mind บนคลาวด์จึงหยุดชั่วคราว โปรดให้ผู้ดูแลต่ออายุ',
  acctSignIn: 'เข้าสู่ระบบ',
  acctSignInAgain: 'เข้าสู่ระบบอีกครั้ง',
  // S8/S10 local-file conversation restart notice (G05BE-6)
  aiUniworkLocalFileRestart:
    'ไฟล์ในเครื่องจะเริ่มการสนทนาใหม่ภายใต้องค์กรของคุณ และไม่เก็บรอบการสนทนาจากไฟล์อื่น',
  // S9 cells summary and S10 web workbook size limit
  aiResultCellsMeta: 'เซลล์ที่เขียน: {written} ({range}) · เซลล์เดิมที่ถูกเขียนทับ: {overwritten}',
  aiResultCellsMetaNoOverwrite: 'เซลล์ที่เขียน: {written} ({range})',
  aiErrWorkbookTooLarge: 'เวิร์กบุ๊กนี้ใหญ่เกินไปสำหรับ Mind บนเว็บ เปิดในแอป UniWork Office',
  // S7 composer notice keys (not_entitled, credits_exhausted)
  not_entitled: 'แผนขององค์กรคุณไม่รวม Mind โปรดสอบถามผู้ดูแลองค์กรเกี่ยวกับแผน',
  credits_exhausted: 'องค์กรของคุณใช้เครดิต AI ของรอบนี้หมดแล้ว โปรดให้ผู้ดูแลองค์กรเติมเครดิต',
} satisfies Record<keyof typeof zh, string>
