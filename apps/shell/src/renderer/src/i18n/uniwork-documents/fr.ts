import type { zh } from './zh'

export const fr = {
  uwOpenCardTitle: 'Ouvrir depuis UniWork',
  uwOpenCardSub: 'Vos documents d’espace de travail',
  uwOpenCardSubSignIn: 'Connectez-vous pour ouvrir',
  uwOpenCardSubExpired: 'Reconnectez-vous pour ouvrir',
  uwOpenCardSubSetup: 'La connexion à UniWork n’est pas configurée ici',
  uwOpenCardSubAttention: 'Vérifiez les paramètres de votre compte',

  uwPickTitle: 'Ouvrir depuis UniWork',
  uwPickClose: 'Fermer',
  uwPickWorkspace: 'Espace de travail',
  uwPickSearch: 'Rechercher des documents',
  uwPickSearchPh: 'Rechercher par nom',
  uwPickListLabel: 'Documents',
  uwPickHeadingRecent: 'Récents',
  uwPickHeadingResults: 'Résultats',
  uwPickUpdated: 'Mis à jour {time}',
  uwPickUpdatedBy: 'Mis à jour {time} par {name}',
  uwPickLoadMore: 'Charger plus',
  uwPickLoadingMore: 'Chargement…',
  uwPickLoading: 'Chargement des documents…',
  uwPickEmpty: 'Aucun document dans cet espace de travail pour le moment.',
  uwPickEmptyHint: 'Les documents que vous ajoutez dans UniWork apparaîtront ici.',
  uwPickNoResults: 'Aucun document ne correspond à “{query}”.',
  uwPickNoWorkspaces: 'Vous n’avez encore aucun espace de travail.',
  uwPickNoWorkspacesHint: 'Créez ou rejoignez d’abord un espace de travail dans UniWork.',
  uwPickHiddenFormats: 'Masqués car UniWork Office ne peut pas ouvrir leur format : {count}',
  uwPickOpening: 'Ouverture de “{title}”…',

  uwErrNotSignedIn: 'Connectez-vous à UniWork pour continuer.',
  uwNotSent: 'Non envoyés : {count}. Vous avez changé de compte ou d’organisation.',
  uwErrSessionExpired: 'Votre connexion à UniWork a expiré. Reconnectez-vous.',
  uwErrWrongDeployment: 'Ce compte appartient à un autre serveur UniWork.',
  uwErrForbidden: 'Vous n’avez pas l’autorisation d’effectuer cette action.',
  uwErrNotFound: 'Ce document n’existe plus.',
  uwErrDeleted: 'Ce document a été supprimé dans UniWork.',
  uwErrConflict: 'Quelqu’un a déjà enregistré une version plus récente.',
  uwErrQuotaExceeded:
    'Votre espace de stockage UniWork est plein. Si vous venez de téléverser une autre version, réessayez dans quelques minutes.',
  uwErrTooLarge: 'Ce fichier est trop volumineux pour UniWork.',
  uwErrUnsupportedFormat: 'Ce type de fichier n’est pas pris en charge dans UniWork Office.',
  uwErrEngineIncompatible: 'Cette version d’UniWork Office ne peut pas ouvrir ce document.',
  uwErrIdempotencyMismatch:
    'L’enregistrement a été interrompu. Enregistrez à nouveau pour réessayer.',
  uwErrTicketInvalid: 'Ce lien n’est plus valide. Rouvrez le document depuis UniWork.',
  uwErrTicketExpired: 'Ce lien a expiré. Rouvrez le document depuis UniWork.',
  uwErrNetwork: 'Impossible de joindre UniWork. Vérifiez votre connexion et réessayez.',
  uwErrTimeout: 'UniWork a mis trop de temps à répondre. Réessayez.',
  uwErrServerError: 'UniWork a rencontré un problème. Réessayez dans un instant.',
  uwErrMalformedResponse: 'UniWork a envoyé une réponse inattendue. Réessayez.',

  uwChipAria: 'État d’enregistrement UniWork',
  uwChipSaved: 'Enregistré dans UniWork',
  uwChipDirty: 'Modifications non enregistrées',
  uwChipSaving: 'Enregistrement…',
  uwChipViewOnly: 'Lecture seule',
  uwChipOffline: 'Non enregistré : hors ligne',
  uwChipUnreachable: 'Non enregistré : UniWork injoignable',
  uwChipSignedOut: 'Reconnectez-vous pour enregistrer',
  uwChipConflict: 'Conflit',
  uwChipBlocked: 'Bloqué : {reason}',
  uwChipError: 'Échec de l’enregistrement',
  uwActRetry: 'Réessayer',
  uwActResolve: 'Résoudre…',

  uwReasonForbidden: 'autorisation manquante',
  uwReasonNotFound: 'document introuvable',
  uwReasonDeleted: 'document supprimé',
  uwReasonQuota: 'stockage plein',
  uwReasonTooLarge: 'fichier trop volumineux',
  uwReasonOther: 'indisponible',

  uwTipSaved: 'Toutes les modifications sont enregistrées dans UniWork.',
  uwTipSavedAt:
    'Toutes les modifications sont enregistrées dans UniWork. Dernier enregistrement : {time}.',
  uwTipDirty: 'Enregistrez pour envoyer vos modifications à UniWork.',
  uwTipSaving: 'Enregistrement dans UniWork…',
  uwTipViewOnly: 'Vous pouvez consulter ce document, mais pas le modifier.',
  uwTipOffline:
    'Vos modifications sont en sécurité sur cet ordinateur. Réessayez lorsque la connexion sera rétablie.',
  uwTipUnreachable:
    'Vos modifications sont en sécurité sur cet ordinateur. Réessayez dans un instant.',
  uwTipSignedOut:
    'Vos modifications sont en sécurité sur cet ordinateur. Connectez-vous, puis réessayez.',
  uwTipConflict:
    'Quelqu’un a enregistré une version plus récente. Vos modifications sont conservées sur cet ordinateur.',
  uwTipBlocked: 'Vos modifications sont conservées sur cet ordinateur.',
  uwTipError:
    'Vos modifications sont conservées sur cet ordinateur. Essayez d’enregistrer à nouveau.',
  uwTabMarker: 'Document UniWork',

  uwLaunchOpening: 'Ouverture depuis UniWork…',
  uwLaunchOpeningTitle: 'Ouverture de “{title}”…',
  uwLaunchNeedsSignIn: 'Connectez-vous à UniWork pour ouvrir ce document.',
  uwLaunchDismiss: 'Ignorer',

  uwRecentBadge: 'UniWork',
  uwRecentBadgeTip: 'Document enregistré dans UniWork',

  setCliLinkReady: 'L’outil en ligne de commande est disponible.',
  setAutoSaveUniworkNote: 'Ne s’applique pas aux documents UniWork.',
  uwLockNewerStoreTitle: 'Une version plus récente de l’application est nécessaire',
  uwLockNewerStore:
    'Ces données nécessitent une version plus récente de l’application. Mettez à jour UniWork Office ; rien n’a été supprimé et aucun nouvel enregistrement n’a été créé.',
  // S16 organization choice, S17 shared-with-me and document details
  uwOrgPickTitle: 'Choisissez une organisation',
  uwOrgPickBody:
    'Votre compte appartient à plusieurs organisations. Vous pourrez changer plus tard dans Paramètres › Compte.',
  uwOrgPickRole: 'Rôle : {role}',
  uwOrgPickContinue: 'Continuer',
  uwOrgPickRememberedGone:
    'L’organisation choisie la dernière fois n’est plus disponible. Choisissez-en une autre.',
  uwOrgRowSuspended: 'L’organisation est suspendue',
  uwOrgRowDeactivated: 'Votre compte est désactivé dans cette organisation',
  uwOrgAllBlocked:
    'Vous ne pouvez encore travailler dans aucune organisation. Contactez votre administrateur.',
  uwOrgPickError: 'Impossible de charger vos organisations.',
  uwOrgSettingsLabel: 'Organisation de travail',
  uwLibShared: 'Partagés avec moi',
  uwLibSharedEmpty: 'Personne ne vous a encore partagé de document directement.',
  uwLibSharedPartial:
    'Seuls les documents déjà chargés ont été parcourus. Chargez-en d’autres pour poursuivre la recherche.',
  uwLibWsRole: '{workspace} · {role}',
  uwDocInfo: 'Détails',
  uwDocInfoFor: 'Détails de « {name} »',
  uwDocInfoClose: 'Fermer les détails',
  uwDocInfoOwner: 'Propriétaire',
  uwDocInfoCreated: 'Création',
  uwDocInfoUpdated: 'Modification',
  uwDocInfoMyAccess: 'Mon accès',
  uwDocInfoVersion: 'Version',
  uwDocInfoByAt: '{name}, {time}',
  uwDocInfoVersionBy: '{version} · {name}',
  uwAccessView: 'Lecture',
  uwAccessComment: 'Commentaire',
  uwAccessEdit: 'Modification',
  uwAccessManage: 'Gestion',
  uwRoleOwner: 'Propriétaire',
  uwRoleAdmin: 'Administrateur',
  uwRoleMember: 'Membre',
  // S18 create, rename, archive
  uwDocNew: 'Nouveau document',
  uwDocUpload: 'Importer',
  uwDocName: 'Nom',
  uwDocType: 'Type',
  uwDocLocation: 'Emplacement',
  uwDocRename: 'Renommer',
  uwDocArchive: 'Mettre à la corbeille',
  uwDocRestore: 'Restaurer',
  uwDocArchiveConfirm:
    '« {name} » et toute sa sous-arborescence resteront 30 jours dans la corbeille avant la suppression définitive. Les gestionnaires peuvent les restaurer pendant ce délai.',
  uwDocNameEmpty: 'Saisissez un nom de document.',
  uwDocNameTooLong: 'Le nom est trop long (500 caractères au maximum).',
  uwDocRenamedAnnounce: 'Le document a été renommé en {name}.',
  uwDocActionFailed: 'Cela n’a pas fonctionné. Réessayez.',
  uwUniNoteOpenFailed:
    'La UniNote a été créée, mais elle n’a pas pu être ouverte. Ouvrez-la depuis la liste.',
  uwDocActionsFor: 'Autres actions pour « {name} »',
  uwDocCreate: 'Créer',
  uwDocUploadPick: 'Choisir un fichier',
  uwDocUploading: 'Importation de « {name} »…',
  uwDocLocationTop: 'Niveau supérieur',
  uwDocArchived: 'Mis à la corbeille',
  uwSizeWarnChip: 'Approche de la limite de {max} (actuellement {size}).',
  uwSizeWarnDismiss: 'Fermer l’avertissement de taille',
  uwSaveBlockTitle: 'Impossible d’enregistrer dans UniWork',
  uwSaveBlockBody:
    'Ce document dépasse {max}. Vos modifications sont toujours ici. Téléchargez votre copie sur votre ordinateur, puis réduisez la taille des images ou divisez le document.',
  uwSaveBlockSaveCopyLocal: 'Enregistrer une copie sur l’ordinateur',
  uwClose: 'Fermer',
  uwErrUploadTooLarge:
    '{name} fait {size}, ce qui dépasse la limite de {max}. Réduisez la taille des images ou divisez le fichier, puis importez-le à nouveau.',
  uwReasonTooLargeWithLimit: 'dépasse la limite de {max}',
  uwUploadChecking: 'Vérification du fichier…',
  uwChipEditLocked: '{name} modifie',
  uwChipEditLockedSelf: 'Modification dans une autre fenêtre',
  uwEditLockSomeone: 'Quelqu’un',
  uwTipEditLocked: '{name} modifie depuis {time}.',
  uwTipEditLockedSelf: 'Vous modifiez ce document dans une autre fenêtre.',
  uwErrEditLocked: 'Une autre personne modifie ce document.',
  uwErrLegacyConversion:
    'Ce document Office ancien format n’a pas pu être enregistré comme nouvelle version. Vos modifications restent dans cette copie.',
  uwErrLegacyOpen: 'Ce document Office ancien format n’a pas pu être ouvert ici.',
  uwErrLegacyCancelled: 'L’ouverture a été annulée.',
  uwReasonEditLocked: 'une autre personne modifie',
  uwLockBannerOther: '{name} modifie depuis {time}. Vous consultez en lecture seule.',
  uwLockBannerSelfElsewhere: 'Vous modifiez ce document dans une autre fenêtre.',
  uwLockBannerFree: 'Personne ne modifie ce document pour le moment.',
  uwLockEditHere: 'Modifier ici',
  uwLockAcquiring: 'Obtention de l’accès en modification…',
  uwLockReadOnlyExplain: 'Rien n’a été enregistré — le document est en lecture seule.',
  uwLockLostTitle: 'Vous ne modifiez plus',
  uwLockLostTakenOver:
    '{name} a pris la modification. Vos changements non enregistrés sont toujours là.',
  uwLockLostHandedOver:
    'Vous avez confié la modification à {name}. Vos changements non enregistrés sont toujours là.',
  uwLockLostExpired:
    'La modification a expiré car le serveur était injoignable depuis un moment (pas de réseau ou l’appareil s’est mis en veille). Vos changements non enregistrés sont toujours là.',
  uwLockLostMovedHere:
    'Vous modifiez maintenant ce document dans une autre fenêtre. Les changements non enregistrés de cette fenêtre sont toujours là.',
  uwLockLostAccessLost:
    'Vous n’avez plus l’autorisation de modifier ce document. Vos changements non enregistrés sont toujours là.',
  uwLockLostGeneric: 'Vous ne modifiez plus. Vos changements non enregistrés sont toujours là.',
  uwLockLostHeldBy:
    '{name} modifie actuellement. Vos changements non enregistrés sont toujours là.',
  uwLockAcquireFailed:
    'Impossible d’obtenir l’accès en modification. Réessayez dans quelques minutes.',
  uwChipSourceView: 'Lecture seule · Depuis {origin}',
  uwTipSourceView:
    'Ce fichier est joint dans {origin}{parent}. Les modifications ne seront pas enregistrées. Pour en obtenir une copie, utilisez Télécharger dans la liste des documents.',
  uwSourceViewSaveHint:
    'Ce fichier est en lecture seule — les modifications ne sont pas enregistrées.',
  uwSourceViewCopyHint:
    'Pour en obtenir une copie, utilisez Télécharger dans la liste des documents.',
  uwSourceOriginChat: 'Chat',
  uwSourceOriginTask: 'Tâches',
  uwSourceOriginMeeting: 'Réunions',
  uwSourceOriginEmail: 'E-mail',
  uwErrOwnerRequiresCopy:
    "Ce document appartient à un livrable : copiez-le depuis l'écran qui le gère.",
  uwErrPageCopyNotSupported:
    'Seuls les documents de fichier peuvent être copiés à cette étape. Les copies UniNote arriveront plus tard.',
  uwErrCopyConsentRequired: 'Une confirmation explicite est requise avant la copie.',
  uwErrDocumentNotInTrash: 'Cet élément ne se trouve plus dans la corbeille.',
  uwErrFolderTooLarge:
    "Le dossier contient trop d'éléments pour être supprimé en une fois. Supprimez d'abord son contenu par parties.",
} satisfies Record<keyof typeof zh, string>
