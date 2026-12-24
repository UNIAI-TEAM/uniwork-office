import type { ClarifyLabels } from '@genoffice/i18n'

/** Keep this editor's public dictionary order when assembling the shared card labels. */
export function clarifyInCatalogOrder(labels: ClarifyLabels) {
  const {
    aiClarifyTitle,
    aiClarifyMulti,
    aiClarifySelected,
    aiClarifyDecide,
    aiClarifyDecideAnswer,
    aiClarifyOther,
    aiClarifySkip,
    aiClarifyNext,
    aiClarifyPrev,
    aiClarifySubmit,
  } = labels
  return {
    aiClarifyTitle,
    aiClarifyMulti,
    aiClarifySelected,
    aiClarifyDecide,
    aiClarifyDecideAnswer,
    aiClarifyOther,
    aiClarifySkip,
    aiClarifyNext,
    aiClarifyPrev,
    aiClarifySubmit,
  }
}
