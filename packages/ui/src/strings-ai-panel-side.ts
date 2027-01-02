import type { Lang } from '@genoffice/i18n'
import type { AiPanelSide } from './ai-panel-prefs'

// Shared by every editor's AI header; each label names the destination side.
export const AI_PANEL_SIDE_LABELS: Record<Lang, Record<AiPanelSide, string>> = {
  zh: { left: '将 Mind 面板移到左侧', right: '将 Mind 面板移到右侧' },
  en: { left: 'Move the Mind panel to the left', right: 'Move the Mind panel to the right' },
  ja: { left: 'Mind パネルを左側に移動', right: 'Mind パネルを右側に移動' },
  ko: { left: 'Mind 패널을 왼쪽으로 이동', right: 'Mind 패널을 오른쪽으로 이동' },
  fr: { left: 'Déplacer le panneau Mind à gauche', right: 'Déplacer le panneau Mind à droite' },
  de: { left: 'Mind-Panel nach links verschieben', right: 'Mind-Panel nach rechts verschieben' },
  es: {
    left: 'Mover el panel de Mind a la izquierda',
    right: 'Mover el panel de Mind a la derecha',
  },
  th: { left: 'ย้ายแผง Mind ไปด้านซ้าย', right: 'ย้ายแผง Mind ไปด้านขวา' },
  id: { left: 'Pindahkan panel Mind ke kiri', right: 'Pindahkan panel Mind ke kanan' },
  ru: { left: 'Переместить панель Mind влево', right: 'Переместить панель Mind вправо' },
  ar: {
    left: 'نقل لوحة Mind إلى اليسار',
    right: 'نقل لوحة Mind إلى اليمين',
  },
  pt: {
    left: 'Mover o painel de Mind para a esquerda',
    right: 'Mover o painel de Mind para a direita',
  },
  it: { left: 'Sposta il pannello Mind a sinistra', right: 'Sposta il pannello Mind a destra' },
  pl: { left: 'Przenieś panel Mind na lewo', right: 'Przenieś panel Mind na prawo' },
  cs: { left: 'Přesunout panel Mind doleva', right: 'Přesunout panel Mind doprava' },
  nl: { left: 'Mind-paneel naar links verplaatsen', right: 'Mind-paneel naar rechts verplaatsen' },
  ms: { left: 'Alihkan panel Mind ke kiri', right: 'Alihkan panel Mind ke kanan' },
  he: { left: 'העברת חלונית הבינה המלאכותית לשמאל', right: 'העברת חלונית הבינה המלאכותית לימין' },
  hi: { left: 'Mind पैनल को बाईं ओर ले जाएँ', right: 'Mind पैनल को दाईं ओर ले जाएँ' },
  'zh-TW': { left: '將 Mind 面板移到左側', right: '將 Mind 面板移到右側' },
  hu: {
    left: 'Mind-panel áthelyezése balra',
    right: 'Mind-panel áthelyezése jobbra',
  },
  vi: { left: 'Di chuyển bảng Mind sang trái', right: 'Di chuyển bảng Mind sang phải' },
}
