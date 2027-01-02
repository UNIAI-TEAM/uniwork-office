import type { zh } from './zh'

export const fr = {
  backlinks: 'Rétroliens',
  backlinksEmpty: 'Aucune note ne pointe encore ici.',
  backlinksRefresh: 'Actualiser les rétroliens',
  graph: 'Vue graphe',
  graphClose: 'Fermer le graphe',
  graphEmpty: 'Le coffre n’a pas encore de notes.',
  graphTruncated: 'Trop de notes : le graphique affiche les {shown} premières sur {total}.',
  suggestCreateNote: 'Créer une nouvelle note',
  tags: 'Étiquettes',
  tagsEmpty: 'Pas encore de #étiquette dans le coffre',
  blockLink: 'Copier le lien vers le bloc',
  blockLinkCopied: '{link} copié',
  blockLinkNone: 'Rien à lier ici',
  insertFootnote: 'Note de bas de page',
  statusWords: '{n} mots',
  statusChars: '{n} caractères',
  highlight: 'Surligner',
  diskChangedMsg: 'Ce fichier a été modifié par un autre programme.',
  diskConflictMsg: "Ce fichier a changé sur le disque ; l'enregistrer écrasera ces modifications.",
  diskReload: 'Recharger',
  diskKeepMine: 'Garder le mien',
  diskOverwrite: 'Écraser quand même',
  aiEditsPaused:
    'Mind travaille sur ce document. Vos modifications sont suspendues ; arrêtez Mind pour continuer.',
} satisfies Record<keyof typeof zh, string>
