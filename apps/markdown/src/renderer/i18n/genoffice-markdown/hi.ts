import type { zh } from './zh'

export const hi = {
  backlinks: 'बैकलिंक',
  backlinksEmpty: 'अभी कोई नोट यहाँ लिंक नहीं करता।',
  backlinksRefresh: 'बैकलिंक रीफ़्रेश करें',
  graph: 'ग्राफ़ दृश्य',
  graphClose: 'ग्राफ़ बंद करें',
  graphEmpty: 'वॉल्ट में अभी कोई नोट नहीं है।',
  graphTruncated: 'बहुत अधिक नोट्स: ग्राफ़ पहली {shown} / {total} दिखाता है।',
  suggestCreateNote: 'नया नोट बनाएँ',
  tags: 'टैग',
  tagsEmpty: 'वॉल्ट में अभी कोई #टैग नहीं है',
  blockLink: 'ब्लॉक का लिंक कॉपी करें',
  blockLinkCopied: '{link} कॉपी किया गया',
  blockLinkNone: 'यहाँ लिंक करने के लिए कोई ब्लॉक नहीं है',
  insertFootnote: 'फ़ुटनोट',
  statusWords: '{n} शब्द',
  statusChars: '{n} अक्षर',
  highlight: 'हाइलाइट',
  diskChangedMsg: 'यह फ़ाइल किसी अन्य प्रोग्राम द्वारा बदली गई।',
  diskConflictMsg: 'यह फ़ाइल डिस्क पर बदल गई है; सहेजने से वे बदलाव मिट जाएँगे।',
  diskReload: 'फिर से लोड करें',
  diskKeepMine: 'मेरा रखें',
  diskOverwrite: 'फिर भी अधिलेखित करें',
  aiEditsPaused:
    'Mind इस दस्तावेज़ पर काम कर रहा है। आपके संपादन रोक दिए गए हैं; जारी रखने के लिए Mind को रोकें।',
} satisfies Record<keyof typeof zh, string>
