import type { zh } from './zh'

export const ru = {
  aiWebClose: 'Закрыть',
  aiWebStateCreditsTitle: 'Кредиты ИИ закончились',
  aiWebStateCreditsBody:
    'Ваша организация израсходовала все кредиты ИИ за этот период. Обратитесь к администратору или дождитесь обновления.',
  aiWebStateEntitlementTitle: 'Mind не входит в тариф',
  aiWebStateEntitlementBody:
    'Тариф UniWork вашей организации не включает эту функцию Mind. Обратитесь к администратору.',
  aiWebStateRateTitle: 'Слишком много запросов к Mind',
  aiWebStateRateBody: 'Подождите {seconds} с и повторите попытку.',
  aiWebStateRateBodyNow: 'Подождите немного и повторите попытку.',
  aiWebStateUnreachableTitle: 'Провайдер ИИ недоступен',
  aiWebStateUnreachableBody:
    'UniWork не удалось связаться с провайдером ИИ. Повторите попытку чуть позже.',
  aiWebStateCloudTitle: 'Облачный инструмент недоступен',
  aiWebStateCloudBody: 'Этот инструмент Mind ещё не настроен на сервере.',
  aiWebStateOutageTitle: 'UniWork временно недоступен',
  aiWebStateOutageBody: 'Сейчас не удаётся связаться с UniWork. Повторите попытку чуть позже.',
  aiWebStateSessionTitle: 'Сеанс истёк',
  aiWebStateSessionBody: 'Чтобы продолжить, откройте документ заново из UniWork.',
  aiWebStateRefusedTitle: 'Запрос отклонён',
  aiWebStateRefusedBody: 'Сервер отклонил запрос к Mind.',
  aiWebStateUnknownTitle: 'Ошибка запроса к Mind',
  aiWebStateUnknownBody: 'Что-то пошло не так. Повторите попытку.',

  // U-02 catalogue S10: workbook over the web AI size limit
  aiErrWorkbookTooLarge:
    'Эта книга слишком велика для Mind в веб-версии. Откройте её в приложении UniWork Office.',

  // UNI-2264: the next turn of a job handed over from UniWork (ai.start)
  aiHandoffContinue: 'Продолжай со следующей части.',
} satisfies Record<keyof typeof zh, string>
