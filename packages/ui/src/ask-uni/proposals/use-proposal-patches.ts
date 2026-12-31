import { useCallback, useState } from 'react'
import type { AskUniProposal } from '@genoffice/ai-provider/askuni'
import { newer } from './values'

/**
 * The rows a press has answered, by row id, kept by the thread: a card that is drawn again (the
 * live turn becoming the stored one, a reload that started before the press) still shows the newer
 * version of each row.
 */
export interface ProposalPatches {
  rows: Readonly<Record<string, AskUniProposal>>
  put(rows: AskUniProposal[]): void
}

export function useProposalPatches(): ProposalPatches {
  const [rows, setRows] = useState<Record<string, AskUniProposal>>({})
  const put = useCallback((fresh: AskUniProposal[]) => {
    if (fresh.length === 0) return
    setRows((old) => {
      const next = { ...old }
      for (const row of fresh) next[row.id] = old[row.id] ? newer(old[row.id]!, row) : row
      return next
    })
  }, [])
  return { rows, put }
}
