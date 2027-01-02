import { createElement } from 'react'
import type { ReactElement, ReactNode } from 'react'
import {
  AskUniAdapterProvider,
  type AskUniAdapter,
  type AskUniProposalApi,
  type AskUniStringKey,
} from '@genoffice/ui'
import { useI18n, type StringKey } from '../locale'
import type { AskUniStreamRequest } from '../../../shared/askuni-api'
import { bridgeFeedback, openCitationSource, v2Bridge } from './bridge'

/**
 * Mind's proposal card over window.aiOffice; undefined with a preload that has no commands for it.
 * `workspaceId` is where an edit looks up a person or a project.
 */
function shellProposals(workspaceId: string): AskUniProposalApi | undefined {
  const bridge = v2Bridge()
  const {
    askUniProposalApply: apply,
    askUniProposalReject: reject,
    askUniProposalUndo: undo,
    askUniProposalEdit: edit,
    askUniProposalApplyMany: applyMany,
    askUniProposalUndoMany: undoMany,
  } = bridge
  if (!apply || !reject || !undo || !edit || !applyMany || !undoMany) return undefined
  return {
    apply,
    reject,
    undo,
    edit,
    applyMany,
    undoMany,
    async lookup(kind, query) {
      const result = await bridge.askUniLookup?.({ workspaceId, kind, query })
      return result?.ok ? result.items : []
    },
    // the web has no address for one conversation: its home, and the history there
    openWeb: () => openCitationSource({ kind: 'other', href: '/' }),
  }
}

/**
 * The shared Ask UNI core (packages/ui) over the Home shell: window.aiOffice for the session and
 * the shell's own i18n for the words. Built per render: the bridge is read at call time (a preload
 * may lack a method) and the shell's `t` is not referentially stable.
 */
export function useShellAskUniAdapter(workspaceId = ''): AskUniAdapter {
  const { t, lang } = useI18n()
  const proposals = shellProposals(workspaceId)
  return {
    ...(proposals ? { proposals } : {}),
    stream: (req) => {
      const call = v2Bridge().askUniStream
      return call
        ? call(req as AskUniStreamRequest)
        : Promise.resolve({ ok: false as const, error: 'error' as const })
    },
    cancel: (requestId, stop) =>
      v2Bridge().askUniStreamCancel?.({ requestId, ...(stop ? { stop } : {}) }),
    onEvent: (cb) => v2Bridge().onAskUniStreamEvent?.(cb),
    // Home loads a conversation of its workspace through its own loader (AskUniThread's prop)
    loadMessages: () => Promise.reject(new Error('Home loads messages through its own loader')),
    feedbackSet: (req) => bridgeFeedback.set(req),
    feedbackClear: (req) => bridgeFeedback.clear(req),
    openCitation: (c) => openCitationSource(c),
    t: (key: AskUniStringKey, params) => t(key as StringKey, params),
    lang,
  }
}

/** gives the shared components under it the shell adapter; the shell wrappers each mount one */
export function ShellAskUniScope(props: {
  workspaceId?: string
  children?: ReactNode
}): ReactElement {
  return createElement(
    AskUniAdapterProvider,
    { adapter: useShellAskUniAdapter(props.workspaceId) },
    props.children,
  )
}
