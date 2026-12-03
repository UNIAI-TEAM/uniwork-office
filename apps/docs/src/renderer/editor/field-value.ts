import { datePictureOf, formatDatePicture, toFullWidth, wantsFullWidth } from './date-picture'
import { fieldNameOf, formatFieldNumber, formatFieldText } from './field-switches'
import { isFieldNumberFormat } from '@genoffice/docx-engine'
import { formatSwitchOf } from './field-switches'

export interface FieldValueContext {
  page: number
  total: number
  fileName: string
  /** Only an ordinary local document may expose its full path as a field result. */
  localPath?: string | null
  lang: string
  now?: Date
  created?: string
  modified?: string
}

/** Empty means keep the authored cached result and let Word evaluate it. */
export function inlineFieldValue(instr: string, context: FieldValueContext): string {
  const kind = fieldNameOf(instr)
  let now = context.now ?? new Date()
  let result: string
  if (kind === 'PAGE' || kind === 'NUMPAGES') {
    const format = formatSwitchOf(instr)
    if (format && !isFieldNumberFormat(format) && !/^(Upper|Lower|FirstCap|Caps)$/i.test(format))
      return ''
    result = formatFieldNumber(instr, kind === 'PAGE' ? context.page : context.total)
  } else if (kind === 'DATE' || kind === 'TIME' || kind === 'CREATEDATE' || kind === 'SAVEDATE') {
    if (kind === 'CREATEDATE' || kind === 'SAVEDATE') {
      const stored = kind === 'CREATEDATE' ? context.created : context.modified
      if (!stored) return ''
      now = new Date(stored)
      if (!Number.isFinite(now.getTime())) return ''
    }
    const picture = datePictureOf(instr)
    result = picture
      ? formatDatePicture(now, picture, context.lang)
      : kind !== 'TIME'
        ? now.toLocaleDateString(context.lang)
        : now.toLocaleTimeString(context.lang, { hour: '2-digit', minute: '2-digit' })
    result = formatFieldText(instr, result)
  } else if (kind === 'FILENAME') {
    result = formatFieldText(
      instr,
      /\\p\b/.test(instr) && context.localPath ? context.localPath : context.fileName,
    )
  } else return ''
  return wantsFullWidth(instr) ? toFullWidth(result) : result
}
