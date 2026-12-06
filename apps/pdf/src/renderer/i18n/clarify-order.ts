import type { ClarifyLabels } from '@genoffice/i18n'

/** Keep this editor's public dictionary order when assembling the shared card labels. */
export function clarifyInCatalogOrder(labels: ClarifyLabels) {
  const {
    aiClarifyTitle,
    aiClarifySubmit,
    aiClarifyDecide,
    aiClarifyDecideAnswer,
    aiClarifyMulti,
    aiClarifyNext,
    aiClarifyPrev,
    aiClarifyOther,
    aiClarifySelected,
    aiClarifySkip,
  } = labels
  return {
    aiClarifyTitle,
    aiClarifySubmit,
    aiClarifyDecide,
    aiClarifyDecideAnswer,
    aiClarifyMulti,
    aiClarifyNext,
    aiClarifyPrev,
    aiClarifyOther,
    aiClarifySelected,
    aiClarifySkip,
  }
}
