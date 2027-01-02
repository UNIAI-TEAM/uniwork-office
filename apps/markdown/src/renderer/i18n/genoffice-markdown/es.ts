import type { zh } from './zh'

export const es = {
  backlinks: 'Retroenlaces',
  backlinksEmpty: 'Aún no hay notas que enlacen aquí.',
  backlinksRefresh: 'Actualizar retroenlaces',
  graph: 'Vista de grafo',
  graphClose: 'Cerrar el grafo',
  graphEmpty: 'El almacén aún no tiene notas.',
  graphTruncated: 'Demasiadas notas: el gráfico muestra las primeras {shown} de {total}.',
  suggestCreateNote: 'Crear nota nueva',
  tags: 'Etiquetas',
  tagsEmpty: 'Aún no hay #etiquetas en la bóveda',
  blockLink: 'Copiar enlace al bloque',
  blockLinkCopied: '{link} copiado',
  blockLinkNone: 'Aquí no hay ningún bloque que enlazar',
  insertFootnote: 'Nota al pie',
  statusWords: '{n} palabras',
  statusChars: '{n} caracteres',
  highlight: 'Resaltar',
  diskChangedMsg: 'Otro programa modificó este archivo.',
  diskConflictMsg: 'Este archivo cambió en el disco; guardar sobrescribirá esos cambios.',
  diskReload: 'Recargar',
  diskKeepMine: 'Conservar el mío',
  diskOverwrite: 'Sobrescribir de todos modos',
  aiEditsPaused:
    'Mind está trabajando en este documento. Tus ediciones están en pausa; detén Mind para continuar.',
} satisfies Record<keyof typeof zh, string>
