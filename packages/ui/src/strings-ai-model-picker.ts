import type { Lang } from '@genoffice/i18n'

export interface AiModelPickerStrings {
  /** chip tooltip / popover label */
  title: string
  /** composer hint while UniWork AI is not on here (send is off; the hint opens the account settings) */
  needModel: string
  /** automatic row: "Tự động" / "Auto" */
  auto: string
  effortLow: string
  effortMedium: string
  effortHigh: string
}

export const AI_MODEL_PICKER_STRINGS: Record<Lang, AiModelPickerStrings> = {
  zh: {
    title: '模型',
    needModel: 'UniWork AI 未对此格式或组织开启',
    auto: '自动',
    effortLow: '低',
    effortMedium: '中',
    effortHigh: '高',
  },
  en: {
    title: 'Model',
    needModel: 'UniWork AI isn’t on for this format or organization',
    auto: 'Auto',
    effortLow: 'Low',
    effortMedium: 'Medium',
    effortHigh: 'High',
  },
  ja: {
    title: 'モデル',
    needModel: 'この形式または組織では UniWork AI が有効になっていません',
    auto: '自動',
    effortLow: '低',
    effortMedium: '中',
    effortHigh: '高',
  },
  ko: {
    title: '모델',
    needModel: '이 형식 또는 조직에서는 UniWork AI가 켜져 있지 않습니다',
    auto: '자동',
    effortLow: '낮음',
    effortMedium: '보통',
    effortHigh: '높음',
  },
  fr: {
    title: 'Modèle',
    needModel: 'UniWork AI n’est pas activé pour ce format ou cette organisation',
    auto: 'Auto',
    effortLow: 'Faible',
    effortMedium: 'Moyen',
    effortHigh: 'Élevé',
  },
  de: {
    title: 'Modell',
    needModel: 'UniWork AI ist für dieses Format oder diese Organisation nicht aktiviert',
    auto: 'Auto',
    effortLow: 'Niedrig',
    effortMedium: 'Mittel',
    effortHigh: 'Hoch',
  },
  es: {
    title: 'Modelo',
    needModel: 'UniWork AI no está activado para este formato u organización',
    auto: 'Auto',
    effortLow: 'Bajo',
    effortMedium: 'Medio',
    effortHigh: 'Alto',
  },
  th: {
    title: 'โมเดล',
    needModel: 'UniWork AI ยังไม่ได้เปิดสำหรับรูปแบบหรือองค์กรนี้',
    auto: 'อัตโนมัติ',
    effortLow: 'ต่ำ',
    effortMedium: 'ปานกลาง',
    effortHigh: 'สูง',
  },
  id: {
    title: 'Model',
    needModel: 'UniWork AI belum aktif untuk format atau organisasi ini',
    auto: 'Otomatis',
    effortLow: 'Rendah',
    effortMedium: 'Sedang',
    effortHigh: 'Tinggi',
  },
  ru: {
    title: 'Модель',
    needModel: 'UniWork AI не включён для этого формата или организации',
    auto: 'Авто',
    effortLow: 'Низкий',
    effortMedium: 'Средний',
    effortHigh: 'Высокий',
  },
  ar: {
    title: 'النموذج',
    needModel: 'UniWork AI غير مفعّل لهذا التنسيق أو هذه المؤسسة',
    auto: 'تلقائي',
    effortLow: 'منخفض',
    effortMedium: 'متوسط',
    effortHigh: 'مرتفع',
  },
  pt: {
    title: 'Modelo',
    needModel: 'O UniWork AI não está ativado para este formato ou organização',
    auto: 'Auto',
    effortLow: 'Baixo',
    effortMedium: 'Médio',
    effortHigh: 'Alto',
  },
  it: {
    title: 'Modello',
    needModel: 'UniWork AI non è attivo per questo formato o questa organizzazione',
    auto: 'Auto',
    effortLow: 'Basso',
    effortMedium: 'Medio',
    effortHigh: 'Alto',
  },
  pl: {
    title: 'Model',
    needModel: 'UniWork AI nie jest włączone dla tego formatu ani organizacji',
    auto: 'Auto',
    effortLow: 'Niski',
    effortMedium: 'Średni',
    effortHigh: 'Wysoki',
  },
  cs: {
    title: 'Model',
    needModel: 'UniWork AI není pro tento formát ani organizaci zapnuto',
    auto: 'Auto',
    effortLow: 'Nízká',
    effortMedium: 'Střední',
    effortHigh: 'Vysoká',
  },
  nl: {
    title: 'Model',
    needModel: 'UniWork AI staat niet aan voor dit formaat of deze organisatie',
    auto: 'Auto',
    effortLow: 'Laag',
    effortMedium: 'Gemiddeld',
    effortHigh: 'Hoog',
  },
  ms: {
    title: 'Model',
    needModel: 'UniWork AI belum diaktifkan untuk format atau organisasi ini',
    auto: 'Auto',
    effortLow: 'Rendah',
    effortMedium: 'Sederhana',
    effortHigh: 'Tinggi',
  },
  he: {
    title: 'מודל',
    needModel: 'UniWork AI אינו מופעל עבור הפורמט או הארגון הזה',
    auto: 'אוטומטי',
    effortLow: 'נמוך',
    effortMedium: 'בינוני',
    effortHigh: 'גבוה',
  },
  hi: {
    title: 'मॉडल',
    needModel: 'इस फ़ॉर्मेट या संगठन के लिए UniWork AI चालू नहीं है',
    auto: 'स्वतः',
    effortLow: 'कम',
    effortMedium: 'मध्यम',
    effortHigh: 'उच्च',
  },
  'zh-TW': {
    title: '模型',
    needModel: 'UniWork AI 未對此格式或組織開啟',
    auto: '自動',
    effortLow: '低',
    effortMedium: '中',
    effortHigh: '高',
  },
  vi: {
    title: 'Mô hình',
    needModel: 'UniWork AI chưa bật cho định dạng hoặc tổ chức này',
    auto: 'Tự động',
    effortLow: 'Thấp',
    effortMedium: 'Trung bình',
    effortHigh: 'Cao',
  },
}
