import type {
  AskUniApplyManyRequest,
  AskUniProposalDecision,
  AskUniProposalEditRequest,
  AskUniProposalPress,
  AskUniProposalResult,
  AskUniUndoManyRequest,
} from '@genoffice/ai-provider/askuni'

/**
 * UNI-3062: what a host that can act on Mind's proposals gives the card. A host without it (the
 * editor panels) shows where to decide on them instead.
 */
export interface AskUniProposalApi {
  apply(req: AskUniProposalDecision): Promise<AskUniProposalResult>
  reject(req: AskUniProposalDecision): Promise<AskUniProposalResult>
  undo(req: AskUniProposalPress): Promise<AskUniProposalResult>
  edit(req: AskUniProposalEditRequest): Promise<AskUniProposalResult>
  applyMany(req: AskUniApplyManyRequest): Promise<AskUniProposalResult>
  /** the batch's one undo */
  undoMany(req: AskUniUndoManyRequest): Promise<AskUniProposalResult>
  /** the people or projects an edit can pick from */
  lookup(kind: 'member' | 'project', query: string): Promise<{ id: string; title: string }[]>
  /** false = the web did not open */
  openWeb(): Promise<boolean>
}
