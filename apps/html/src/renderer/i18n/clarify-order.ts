import type { ClarifyLabels } from '@genoffice/i18n'

/** Keep this editor's public dictionary order when assembling the shared card labels. */
export function clarifyInCatalogOrder(labels: ClarifyLabels) {
  const {
    aiClarifyDecide,
    aiClarifyDecideAnswer,
    aiClarifyMulti,
    aiClarifyNext,
    aiClarifyPrev,
    aiClarifyOther,
    aiClarifySelected,
    aiClarifySkip,
    aiClarifySubmit,
  } = labels
  return {
    aiClarifyDecide,
    aiClarifyDecideAnswer,
    aiClarifyMulti,
    aiClarifyNext,
    aiClarifyPrev,
    aiClarifyOther,
    aiClarifySelected,
    aiClarifySkip,
    aiClarifySubmit,
  }
}
