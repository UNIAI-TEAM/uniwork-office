import { nextDefaultLabel } from '@genoffice/agent-core/redact-core'
import type { Lang } from '@genoffice/i18n'
import { REDACT_LABELS } from './strings-redact'

/** the next number is looked for among the names of every language */
const DEFAULT_NAMES = Object.values(REDACT_LABELS).map((labels) => labels.defaultName)

/**
 * The name offered for newly hidden content. It is made from the names already in
 * the file and never from the words being hidden: a model reads it, so a default
 * taken from the selection would hand those words over on a bare Enter.
 */
export function defaultRedactLabel(lang: Lang, usedLabels: readonly string[]): string {
  return nextDefaultLabel(REDACT_LABELS[lang].defaultName, DEFAULT_NAMES, usedLabels)
}
