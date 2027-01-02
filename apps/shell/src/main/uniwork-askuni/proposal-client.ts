import {
  asAskUniWriteMode,
  type AskUniWriteMode,
  type AskUniProposal,
} from '../../shared/askuni-api'
import {
  createUniworkSend,
  METADATA_TIMEOUT_MS,
  TRANSFER_TIMEOUT_MS,
  type UniworkCall,
  type UniworkDocsClientOptions,
} from '../uniwork-docs/client'
import { UniworkDocError } from '../uniwork-docs/errors'
import { proposalsOf } from './proposal-parse'

/**
 * UNI-3062: the server's commands on Mind's proposals and the mode, through the hardened request of
 * every UniWork client (device bearer added in main only, one refresh on a 401, no redirects). A
 * command is sent once: these methods throw, and the service decides what a failure means. An
 * answer that cannot be read throws too, since the command may have run.
 */

export type AskUniRowCommand =
  | { action: 'apply' | 'reject'; seenUpdatedAt: string }
  | { action: 'undo' }
  | { action: 'edit'; changes: Record<string, string | null> }

export interface AskUniProposalClient {
  /** one command on one row; answers the row as the server has it after the call */
  command(proposalId: string, command: AskUniRowCommand): Promise<AskUniProposal>
  /** approve a plan or apply several; answers every row of the answer */
  applyMany(conversationId: string, messageId: string, ids: string[]): Promise<AskUniProposal[]>
  /** the rows of one stored answer, read again; null when the answer is not there */
  rows(conversationId: string, messageId: string): Promise<AskUniProposal[] | null>
  setMode(mode: AskUniWriteMode): Promise<AskUniWriteMode>
}

const enc = encodeURIComponent
const isObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v)
const unreadable = (): never => {
  throw new UniworkDocError('malformed_response')
}

export function createAskUniProposalClient(
  options: UniworkDocsClientOptions,
): AskUniProposalClient {
  const send = createUniworkSend(options)
  const readTimeout = options.metadataTimeoutMs ?? METADATA_TIMEOUT_MS
  /** an apply runs the business command: as long as an upload before it counts as lost */
  const writeTimeout = options.metadataTimeoutMs ?? TRANSFER_TIMEOUT_MS
  const json = async <T>(call: Omit<UniworkCall<T>, 'read'>): Promise<unknown> =>
    send<unknown>({ ...call, read: (response) => response.json() })

  return {
    async command(proposalId, command) {
      const path = `/ai/proposals/${enc(proposalId)}`
      const answer = await json(
        command.action === 'edit'
          ? {
              method: 'PATCH',
              route: path,
              json: { changes: command.changes },
              timeoutMs: writeTimeout,
            }
          : {
              method: 'POST',
              route: `${path}/${command.action}`,
              ...(command.action === 'undo'
                ? {}
                : { json: { seen_updated_at: command.seenUpdatedAt } }),
              timeoutMs: writeTimeout,
            },
      )
      return proposalsOf([answer])[0] ?? unreadable()
    },

    async applyMany(conversationId, messageId, ids) {
      const answer = await json({
        method: 'POST',
        route: `/ai/conversations/${enc(conversationId)}/messages/${enc(messageId)}/proposals/apply`,
        json: { proposal_ids: ids },
        timeoutMs: writeTimeout,
      })
      return isObj(answer) && Array.isArray(answer.proposals)
        ? proposalsOf(answer.proposals)
        : unreadable()
    },

    async rows(conversationId, messageId) {
      const body = await json({
        method: 'GET',
        route: `/ai/conversations/${enc(conversationId)}/messages`,
        timeoutMs: readTimeout,
      })
      if (!isObj(body) || !Array.isArray(body.messages)) return unreadable()
      const messages: unknown[] = body.messages
      const message = messages.filter(isObj).find((m) => m.id === messageId)
      return message ? proposalsOf(message.proposals) : null
    },

    async setMode(mode) {
      const answer = await json({
        method: 'PUT',
        route: '/me/ask-uni-mode',
        json: { mode },
        timeoutMs: readTimeout,
      })
      return (isObj(answer) ? asAskUniWriteMode(answer.mode) : null) ?? unreadable()
    },
  }
}
