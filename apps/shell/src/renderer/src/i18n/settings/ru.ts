import type { zh } from './zh'

export const ru = {
  setExcludedFolders: 'Исключённые папки',
  setExcludedFoldersDesc:
    'Файлы в этих папках не попадают в недавние, поиск и восстановление сеанса.',
  setExcludedFoldersAdd: 'Добавить папку…',
  setExcludedFoldersEmpty: 'Нет исключённых папок',
  setClose: 'Закрыть',
  setRetry: 'Повторить',
  setGrpAppearance: 'Оформление',
  setGrpAiPanel: 'Панель ИИ',
  setGrpFiles: 'Файлы и сохранение',
  setGrpSystem: 'Система',
  setChannelBetaDesc: 'Бета-версии получают новые функции раньше и могут работать нестабильно.',
  setMcpApplyFailed: 'Не удалось применить настройки сервера MCP.',
  intgActionFailed:
    'Не удалось завершить. Проверьте, что в папку разрешена запись, и повторите попытку.',
  intgLoadFailed: 'Не удалось получить состояние интеграции.',

  bkLead:
    'Платные дополнения сохраняют резервную копию Рабочего места в UniWork Cloud и добавляют место в хранилище. Экспорт и восстановление на этом устройстве всегда бесплатны.',
  bkPlanLabel: 'План резервного копирования',
  bkPlanNone: 'Нет',
  bkQuotaLabel: 'Облачное хранилище',
  bkQuotaLocal: 'Нет (только это устройство)',
  bkLastLabel: 'Последняя облачная копия',
  bkSimulated: 'Используется имитация покупки (сборка для разработки).',
  bkSignInPrompt:
    'Войдите в аккаунт UniWork, чтобы покупать дополнения и создавать резервные копии в облаке.',
  bkSignIn: 'Войти',
  bkFreeHeading: 'Бесплатно на этом устройстве',
  bkExportHeading: 'Экспорт',
  bkRestoreHeading: 'Восстановление',
  bkExportZip: 'Экспортировать копию (ZIP)',
  bkExportJson: 'Экспортировать копию (JSON)',
  bkImportZip: 'Восстановить из ZIP…',
  bkImportJson: 'Восстановить из JSON…',
  bkRestoreConfirm:
    'Восстановление заменит данные Рабочего места на этом устройстве содержимым резервной копии. Это действие нельзя отменить.',
  bkRestoreChoose: 'Выбрать файл копии…',
  bkCloudHeading: 'UniWork Cloud',
  bkCloudBackup: 'Создать копию в облаке',
  bkCloudNeedsPlan: 'Нужен план резервного копирования',
  bkPlansHeading: 'Планы резервного копирования',
  bkPacksHeading: 'Дополнительное место',
  bkClearSimulated: 'Удалить имитации покупок (dev)',
  bkActive: 'Активен',
  bkRetentionDays: 'хранится {n} дн.',
  bkManage: 'Управлять',
  bkBuy: 'Купить дополнение',
  bkSimulate: 'Имитировать',
  bkBuySignIn: 'Войдите в UniWork, чтобы покупать облачные дополнения.',
  bkBuyOpened: 'Открыта страница оплаты дополнения. После покупки оно появится на этом устройстве.',
  bkExportedJson: 'Экспортирована резервная копия, элементов: {n}.',
  bkExportedZip: 'Резервная копия сохранена: {path}',
  bkExportFailed: 'Не удалось экспортировать резервную копию.',
  bkRestored:
    'Восстановлено элементов: {n}. Перезагрузите приложение, если открытые вкладки выглядят устаревшими.',
  bkImportFailed: 'Не удалось восстановить резервную копию.',
  bkInvalidFile: 'Этот файл не является резервной копией UniWork.',
  bkUnreadableFile: 'Не удалось прочитать этот файл.',
  bkCloudNeedsPlanMsg:
    'Для резервного копирования в UniWork Cloud нужен план резервного копирования.',
  bkCloudSignIn: 'Войдите, чтобы создавать резервные копии в облаке.',
  bkCloudSimulated: 'Выполнена имитация облачного копирования (dev).',
  bkCloudPending:
    'Облачное резервное копирование пока недоступно. Ваш план готов, и копирование начнётся, как только функция станет доступна.',
  bkSimActivated: 'Имитация покупки активирована.',
  bkSimPack: 'Добавлен имитационный пакет хранилища.',
  bkSimCleared: 'Имитации покупок удалены.',

  uaiTitle: 'UniAI в браузере',
  uaiLead:
    'Отдельное приложение для чата с ИИ. Войдите с аккаунтом UniWork в любом браузере; UniWork Office не требуется.',
  uaiQrAlt: 'QR-код для открытия UniAI',
  uaiQrHint: 'Отсканируйте телефоном, чтобы открыть или установить UniAI.',
  uaiOpen: 'Открыть и установить UniAI',
  uaiInstallHeading: 'Установка на устройство',
  uaiStepScan:
    'Отсканируйте QR-код выше или нажмите «Открыть и установить UniAI» на этом устройстве.',
  uaiStepWinLabel: 'Windows, Chrome или Edge:',
  uaiStepWin: 'меню ⋮ или значок установки в адресной строке → «Установить приложение».',
  uaiStepMacLabel: 'macOS, Chrome или Edge:',
  uaiStepMac: 'значок установки в адресной строке или Файл → «Установить UniAI…».',
  uaiStepSafariLabel: 'Safari (macOS / iOS):',
  uaiStepSafari: 'Поделиться → «Добавить в Dock» / «На экран „Домой“».',
  uaiStandaloneHeading: 'Работает самостоятельно',
  uaiStandalone1:
    'Чаты и история хранятся в браузере или установленном приложении; использование ИИ учитывается в вашем плане UniWork.',
  uaiStandalone2:
    'Для чата UniWork Office не нужен. Office требуется, только если команда из чата должна открыть вкладку Рабочего места на этом компьютере.',
} satisfies Record<keyof typeof zh, string>
