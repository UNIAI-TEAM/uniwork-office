import type { zh } from './zh'

export const de = {
  // copy shared with the Home Ask UNI pane
  askUniThinking: 'Mind denkt nach…',
  askUniYou: 'Sie',
  askUniUni: 'Mind',
  askUniSources: 'Quellen',
  askUniSourcesCount: 'Quellen ({count})',
  askUniV2AskAgain: 'Erneut fragen',
  askUniKindDocument: 'Dokument',
  askUniKindTask: 'Aufgabe',
  askUniKindMeeting: 'Besprechung',
  askUniKindChat: 'Unterhaltung',
  askUniKindMember: 'Mitglied',
  askUniKindOther: 'Sonstiges',
  askUniOpenDocument: 'Dokument öffnen',
  askUniOpenBrowser: 'Im Browser öffnen',
  askUniCitationLabel: '{kind}: {title} — {action}',
  askUniOpenFailed:
    'Diese Quelle konnte nicht geöffnet werden. Versuche es erneut oder öffne sie im Web.',
  askUniErrForbidden: 'Sie haben keinen Zugriff auf diese Daten.',
  askUniErrQuota: 'Die Organisation hat ihr KI-Token-Kontingent für diesen Monat aufgebraucht.',
  askUniErrRateLimited: 'Sie fragen zu schnell; versuchen Sie es in einer Minute erneut.',
  askUniErrRateLimitedIn: 'Sie fragen zu schnell; versuchen Sie es in {seconds} Sekunden erneut.',
  askUniErrDisabled: 'Mind ist auf diesem Server nicht konfiguriert.',
  askUniErrOffline:
    'Sie sind offline. Mind fragen braucht eine Verbindung, um Dokumente zu durchsuchen.',
  askUniErrSession:
    'Ihre UniWork-Sitzung ist abgelaufen. Melden Sie sich erneut an, um weiter zu fragen.',
  askUniErrDefault: 'Die Frage ist gerade nicht möglich; versuchen Sie es später erneut.',
  askUniSignedOut:
    'Melden Sie sich bei Ihrem UniWork-Konto an, um Mind zu Ihrem Arbeitsbereich zu fragen.',
  askUniNoticeNoSources:
    'Zu dieser Frage passt noch nichts, was Sie in diesem Arbeitsbereich sehen können.',
  askUniNoticeUnavailable: 'Mind konnte diese Frage nicht beantworten.',
  askUniStop: 'Stoppen',
  askUniSend: 'Senden',
  askUniCounter: '{used}/{max} Zeichen',
  askUniPlaceholder: 'Mind zu Ihrer Arbeit fragen…',
  // answer, steps, citations, actions and the composer
  askUniV2AnswerReady: 'Mind hat geantwortet.',
  askUniV2CiteLabel: 'Quelle {n}: {title}',
  askUniV2CiteOpen: 'Öffnen',
  askUniV2ComposerLabel: 'Frage an Mind',
  askUniV2Copied: 'Kopiert',
  askUniV2Copy: 'Kopieren',
  askUniV2ErrCancelled: 'Diese Frage wurde abgebrochen. Stelle sie erneut, wenn du so weit bist.',
  askUniV2ErrOutputInvalid:
    'Mind hat in einem unerwarteten Format geantwortet. Bitte frage erneut.',
  askUniV2ErrProviderError:
    'Der KI-Dienst antwortet nicht. Versuche es in ein paar Minuten erneut.',
  askUniV2ErrProviderTimeout: 'Mind hat zu lange für die Antwort gebraucht. Versuche es erneut.',
  askUniV2ErrRefused: 'Mind kann diese Frage nicht beantworten.',
  askUniV2ErrStreamEnded:
    'Die Verbindung wurde unterbrochen, bevor die Antwort fertig war. Versuche es erneut.',
  askUniV2ErrToolNotAllowed: 'Mind hat etwas versucht, das nicht erlaubt ist. Bitte frage erneut.',
  askUniV2FeedbackTitle: 'Was war an der Antwort falsch?',
  askUniV2Helpful: 'Hilfreich',
  askUniV2NotRight: 'Stimmt nicht',
  askUniV2NoteCount: '{count}/{max}',
  askUniV2NoteLabel: 'Notiz (optional)',
  askUniV2NotePlaceholder: 'Erzähl Mind mehr…',
  askUniV2NoticeEmptyAnswer:
    'Mind hatte nichts zu sagen. Frag noch einmal oder formuliere genauer.',
  askUniV2NoticeStopped: 'Vor Abschluss der Antwort gestoppt.',
  askUniV2NoticeInterrupted: 'Die Antwort wurde unterbrochen und ist daher unvollständig.',
  askUniV2NoticeAgentFailed: 'Mind hatte beim Suchen deiner Daten ein Problem. Versuch es erneut.',
  askUniV2ReasonMissingSources: 'Quellen fehlen',
  askUniV2ReasonNotHelpful: 'Nicht hilfreich',
  askUniV2ReasonOther: 'Anderer Grund',
  askUniV2ReasonWrongFacts: 'Falsche Fakten',
  askUniV2Regenerate: 'Neu generieren',
  askUniV2Retry: 'Erneut versuchen',
  askUniV2ThreadLoading: 'Wird geladen…',
  askUniV2ThreadLoadFailed: 'Diese Unterhaltung konnte nicht geladen werden.',
  askUniV2SendFeedback: 'Feedback senden',
  // editor panel body
  askUniDocRegion: 'Mind fragen',
  askUniDocChipAria: 'Frage zu diesem Dokument: {name}',
  askUniDocNewChat: 'Neuer Chat',
  askUniDocEmptyTitle: 'Mind zu diesem Dokument fragen',
  askUniDocEmptyBody: 'Mind geht von diesem Dokument aus und zeigt zu jeder Antwort die Quellen.',
  askUniDocPlaceholder: 'Zu diesem Dokument fragen…',
  askUniDocLoading: 'Zugriff wird geprüft…',
  askUniDocLocalTitle: 'Speichere zuerst in UniWork',
  askUniDocLocalBody:
    'Mind kann nur mit Dokumenten aus deinem UniWork-Arbeitsbereich arbeiten. Speichere diese Datei in UniWork, um sie zu befragen.',
  askUniDocHiddenTitle: 'Kein Zugriff auf dieses Dokument',
  askUniDocHiddenBody: 'Diese Kopie gehört einem anderen Konto, daher kann Mind sie nicht lesen.',
  askUniDocSignedOutTitle: 'Anmelden, um Mind zu fragen',
  askUniDocSignedOutBody:
    'Melde dich bei deinem UniWork-Konto an, um Mind zu diesem Dokument zu fragen.',
} satisfies Record<keyof typeof zh, string>
