import type { zh } from './zh'

export const ru = {
  // S7 provider row, picker footer and composer notes
  aiUniworkProvider: 'Mind',
  aiUniworkCreditsAria: 'Осталось кредитов: {remaining} из {limit}',
  aiUniworkFooterSignIn: 'Войдите в UniWork, чтобы пользоваться Mind',
  aiUniworkSignedOut: 'Вы вышли из UniWork. Войдите снова.',
  aiUniworkOff: 'Mind отключён для этого документа.',
  aiUniworkViewOnly:
    'Только просмотр: Mind может отвечать, но не может редактировать или сохранять документ.',

  // S8 disclosure
  aiUniworkDisclosure:
    'Mind читает то, что открыто в этом документе, включая несохранённые изменения, и отправляет это в UniWork и провайдеру модели для ответа. Каждый запуск расходует кредиты ИИ организации {org}. Mind никогда не сохраняет за вас: проверьте и нажмите «Сохранить».',
  aiUniworkItsOrg: 'этого документа',
  aiUniworkDisclosureLabel: 'Что получает Mind',
  aiUniworkDisclosureShort:
    'Отправляет открытое содержимое (включая несохранённое) в UniWork · кредиты {org}',
  aiUniworkLocalFile:
    'Этот файл находится на вашем компьютере, а не в UniWork. С Mind содержимое открытого файла отправляется в UniWork и расходует кредиты ИИ организации {org}. Файл не загружается как документ UniWork.',
  aiUniworkAck: 'Понятно',
  aiUniworkLearnMore: 'Подробнее',
  aiUniworkDetails: 'Подробнее',
  aiUniworkSendNeedsAck: 'Прочитайте и подтвердите уведомление перед отправкой.',

  // S9 result chips and run controls
  aiResultAnswer: 'Ответ',
  aiResultClarify: 'Нужно уточнение',
  aiResultEdited: 'Изменено в документе',
  aiResultUnsupported: 'Не поддерживается',
  aiResultError: 'Ошибка',
  aiResultEditedHint:
    'Не сохранено — отмените через Ctrl/⌘+Z или нажмите «Сохранить», если всё верно.',
  aiResultViewChanges: 'Показать изменения',
  aiRunStop: 'Стоп',
  aiRunSend: 'Отправить',
  aiRunRunning: 'Выполняется… Нажмите «Стоп» или Esc, чтобы остановить.',
  aiRunStopped: 'Остановлено. Уже применённые изменения остаются в документе, их можно отменить.',
  aiRunRetry: 'Повторить',
  aiRunAskAgain: 'Спросить снова',
  aiRunOpenInApp: 'Открыть в приложении',
  aiConversationRestarted:
    'Предыдущий разговор истёк, поэтому Mind начал новый и не помнит прежние реплики. Отправьте вопрос снова, чтобы продолжить.',
  aiConversationBoundary: 'Новый разговор с {provider}: реплики выше не отправляются.',

  // S10 run errors (the panel shows one at a time; the document and Save keep working)
  aiErrRunLimit:
    'Этот запуск достиг лимита шагов Mind. Полученные результаты сохранены; разделите запрос и спросите снова.',
  aiErrCredits: 'У вашей организации закончились кредиты ИИ на этот период. Запуск остановлен.',
  aiErrEntitlement: 'Тариф вашей организации больше не включает Mind.',
  aiErrRateLimited: 'Вы отправляете слишком быстро. Повторите через {seconds} с.',
  aiErrRateLimitedNoWait: 'Вы отправляете слишком быстро. Повторите через несколько минут.',
  aiErrUnavailable: 'Mind сейчас не отвечает. Документ и «Сохранить» по-прежнему работают.',
  aiErrGeneric:
    'Mind столкнулся с непредвиденной проблемой, поэтому этот запуск остановлен. Документ и «Сохранить» по-прежнему работают.',
  aiErrDisconnected:
    'Соединение прервалось, поэтому запуск остановлен. Уже применённые изменения остаются в документе, их можно отменить.',
  aiErrOffline: 'Нет подключения к сети. Mind не работает офлайн, и запросы не ставятся в очередь.',
  aiErrSession: 'Сеанс UniWork истёк, поэтому запуск остановлен. Войдите снова, чтобы продолжить.',
  aiErrRevoked: 'У вас больше нет доступа к этому документу, поэтому запуск Mind остановлен.',
  aiErrDowngraded:
    'Ваш доступ только что изменился на «только просмотр», поэтому Mind прекратил редактирование. Ответы продолжаются.',
  aiErrCapabilityOff:
    'Mind только что отключили для этого документа, поэтому запуск остановлен после текущего шага.',
  aiErrUnsupported: 'Mind пока не умеет делать это в {module}.',
  aiErrViewOnlyEdit:
    'У вас есть только доступ на просмотр этого документа, поэтому Mind не может его редактировать.',
  // UniWork AI question limits (the façade takes text up to 8,000 characters)
  aiErrQuestionTooLong:
    'Запрос слишком длинный для Mind. Сократите его до 8 000 символов и отправьте снова.',
  aiErrQuestionRejected: 'Mind не может принять этот запрос. Измените его и отправьте снова.',
  aiUniworkImagesNotSent: 'Изображения не отправляются в Mind; отправлен только ваш текст.',
  // Cloud state, credits and account actions (shared with picker footer and composer note)
  cloudStateNotEntitled: 'Не входит в ваш тариф',
  cloudStateExhausted: 'Кредиты ИИ закончились',
  cloudStateUnavailable: 'Недоступен',
  cloudStateInactive: 'Подписка неактивна',
  cloudCreditsLeft: 'Осталось {remaining} / {limit}',
  cloudCreditsUnlimited: 'Без ограничений',
  cloudInactiveBody:
    'Подписка UniWork вашей организации неактивна, поэтому облачный Mind приостановлен. Попросите администратора продлить её.',
  acctSignIn: 'Войти',
  acctSignInAgain: 'Войти снова',
  // S8/S10 local-file conversation restart notice (G05BE-6)
  aiUniworkLocalFileRestart:
    'Локальные файлы начинают новый диалог в вашей организации и не сохраняют реплики из других файлов.',
  // S9 cells summary and S10 web workbook size limit
  aiResultCellsMeta:
    'Записано ячеек: {written} ({range}) · Перезаписано существующих ячеек: {overwritten}',
  aiResultCellsMetaNoOverwrite: 'Записано ячеек: {written} ({range})',
  aiErrWorkbookTooLarge:
    'Эта книга слишком велика для Mind в веб-версии. Откройте её в приложении UniWork Office.',
  // S7 composer notice keys (not_entitled, credits_exhausted)
  not_entitled:
    'Тариф вашей организации не включает Mind. Обратитесь к администратору организации по поводу тарифа.',
  credits_exhausted:
    'Ваша организация израсходовала все кредиты ИИ за этот период. Попросите администратора организации пополнить кредиты.',
} satisfies Record<keyof typeof zh, string>
