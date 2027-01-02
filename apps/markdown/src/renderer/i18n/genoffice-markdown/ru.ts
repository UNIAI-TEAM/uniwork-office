import type { zh } from './zh'

export const ru = {
  backlinks: 'Обратные ссылки',
  backlinksEmpty: 'Ещё ни одна заметка не ссылается сюда.',
  backlinksRefresh: 'Обновить обратные ссылки',
  graph: 'Просмотр графа',
  graphClose: 'Закрыть граф',
  graphEmpty: 'В хранилище ещё нет заметок.',
  graphTruncated: 'Слишком много заметок: на графике показаны первые {shown} из {total}.',
  suggestCreateNote: 'Создать новую заметку',
  tags: 'Метки',
  tagsEmpty: 'В хранилище пока нет #меток',
  blockLink: 'Скопировать ссылку на блок',
  blockLinkCopied: 'Скопировано: {link}',
  blockLinkNone: 'Здесь нет блока для ссылки',
  insertFootnote: 'Сноска',
  statusWords: '{n} слов',
  statusChars: '{n} символов',
  highlight: 'Выделить',
  diskChangedMsg: 'Этот файл изменён другой программой.',
  diskConflictMsg: 'Этот файл изменён на диске; сохранение перезапишет эти изменения.',
  diskReload: 'Перезагрузить',
  diskKeepMine: 'Оставить моё',
  diskOverwrite: 'Всё равно перезаписать',
  aiEditsPaused:
    'Mind работает с этим документом. Ваши правки приостановлены; остановите Mind, чтобы продолжить.',
} satisfies Record<keyof typeof zh, string>
