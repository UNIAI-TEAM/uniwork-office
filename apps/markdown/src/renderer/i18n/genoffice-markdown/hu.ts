import type { zh } from './zh'

export const hu = {
  backlinks: 'Visszahivatkozások',
  backlinksEmpty: 'Még egyetlen jegyzet sem hivatkozik ide.',
  backlinksRefresh: 'Visszahivatkozások frissítése',
  graph: 'Gráfnézet',
  graphClose: 'Gráf bezárása',
  graphEmpty: 'A jegyzettárban még nincsenek jegyzetek.',
  graphTruncated: 'Túl sok jegyzet: a gráf az első {shown} jegyzetet mutatja (összesen: {total}).',
  suggestCreateNote: 'Új jegyzet létrehozása',
  tags: 'Címkék',
  tagsEmpty: 'Még nincsenek #címkék a jegyzettárban',
  blockLink: 'Blokk hivatkozásának másolása',
  blockLinkCopied: 'Másolva: {link}',
  blockLinkNone: 'Itt nincs hivatkozható elem',
  insertFootnote: 'Lábjegyzet',
  statusWords: '{n} szó',
  statusChars: '{n} karakter',
  highlight: 'Kiemelés',
  diskChangedMsg: 'A fájlt egy másik program módosította.',
  diskConflictMsg: 'A fájl a lemezen megváltozott; a mentés felülírja azokat a módosításokat.',
  diskReload: 'Újratöltés',
  diskKeepMine: 'A saját változat megtartása',
  diskOverwrite: 'Felülírás ennek ellenére',
  aiEditsPaused:
    'A Mind ezen a dokumentumon dolgozik, ezért a szerkesztés szünetel. A folytatáshoz állítsa le a Mindot.',
} satisfies Record<keyof typeof zh, string>
