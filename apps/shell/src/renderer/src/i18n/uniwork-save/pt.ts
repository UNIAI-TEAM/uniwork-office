import type { zh } from './zh'

export const pt = {
  usMyFolder: 'Minha pasta',
  usPrivateTag: 'Privado',
  usDialogTitle: 'Dar nome ao documento',
  usHint: 'Primeiro salvamento. Os próximos mantêm este nome; use “Salvar como” para mudá-lo.',
  usName: 'Nome',
  usLocation: 'Local',
  usSavingIn: 'Salvando em: {folder}',
  usMyFolderPrivate: 'Privado, só você vê',
  usChange: 'Alterar',
  usSave: 'Salvar',
  usFirstTitle: 'Name the document',
  usFirstHint: 'You can rename or move it later.',
  usClose: 'Fechar',
  usPickTitle: 'Escolher onde salvar',
  usBack: 'Voltar ao nome',
  usSearchFolders: 'Pesquisar pastas',
  usChooseFolder: 'Escolher “{folder}”',
  usSelected: 'Selecionado',
  usRootBlocked: 'Escolha uma pasta',
  usErrInvalidDestination: 'Não é possível salvar aqui. Escolha outra pasta.',
  usErrMyFolderLocked:
    'Minha pasta é sua pasta pessoal do sistema e não pode ser renomeada, compartilhada, movida nem arquivada.',
  usErrFlushFailed:
    'Ainda não foi possível gravar o documento neste dispositivo. Salve o documento primeiro e tente de novo.',
  usErrBindFailed:
    '“{title}” (ID {id}) foi criado, mas não pôde ser vinculado a esta aba. O documento foi movido para a lixeira e pode ser restaurado.',
  usErrOrphaned:
    '“{title}” (ID {id}) foi criado no UniWork, mas não pôde ser vinculado a esta aba nem movido para a lixeira. Exclua ou use esse documento no UniWork.',
  usErrMadeEarlier:
    'Um salvamento anterior já criou este documento no UniWork. Abra-o no UniWork ou salve com outro nome para criar um novo.',
  usErrAlreadyBound: 'Esta aba já está vinculada a um documento do UniWork. Salve como de costume.',
  usErrNotFound:
    'O arquivo a salvar ou a pasta escolhida não foi encontrado. Escolha onde salvar de novo e tente outra vez.',
  usShareToggle: 'Share with workspace',
  usShareHint: 'Everyone in this workspace can view this document',
  usShareAlready: 'Already shared with the workspace',
  usShareFailed: 'Could not share. Check the principal and the level.',
} satisfies Record<keyof typeof zh, string>
