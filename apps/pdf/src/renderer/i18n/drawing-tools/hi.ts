import type { zh } from './zh'

export const hi = {
  drawEraser: 'इरेज़र',
  handTool: 'हैंड टूल',
  selectTextTool: 'टेक्स्ट चुनें',
  drawWidth: 'मोटाई',
} satisfies Record<keyof typeof zh, string>
