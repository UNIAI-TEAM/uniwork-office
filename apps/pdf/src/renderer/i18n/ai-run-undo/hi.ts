import type { zh } from './zh'

export const hi = {
  aiRunUndo: 'इस रन को पूर्ववत करें',
  aiRunUndoDone: 'रन पूर्ववत किया गया',
  aiRunUndoLater: 'इस रन के बाद और बदलाव हुए हैं। पहले उन्हें पूर्ववत करें, फिर इस रन को।',
  aiRunUndoBusy: 'Mind के काम पूरा करने पर उपलब्ध होगा।',
  aiEditsPaused:
    'Mind इस दस्तावेज़ पर काम कर रहा है। आपके संपादन रोक दिए गए हैं; जारी रखने के लिए Mind को रोकें।',
} satisfies Record<keyof typeof zh, string>
