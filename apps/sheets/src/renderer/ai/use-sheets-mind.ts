/**
 * Which AI panel this sheet frame has, and what the document's Mind needs from the shell. Only a
 * web frame whose host grants the Mind gets it (`desktopApi.mindHost`); everything else keeps the
 * earlier panel.
 */
import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import type { AgentSkill } from '@genoffice/agent-core'
import type { MindDocumentHost } from '@genoffice/ui'

import type { ApplyFootprint } from './apply-footprint'
import { createSheetsMindPort, type SheetsMindHost, type SheetsMindPort } from './mind-port'
import type { SheetsMindPanelProps } from './SheetsMindPanel'
import { onForeignWrite } from '../undo-batch'

export interface SheetsMindOptions {
  /** the tools both panels run */
  readonly skill: () => AgentSkill
  /** words the shell put into the AI box: a preset that waits, a question given back */
  readonly prompt: string
  readonly setPrompt: (prompt: string) => void
  readonly documentName: string
  readonly host: SheetsMindHost
}

/** what the hook knows of the panel; the shell adds the selection and the clarify card */
export type SheetsMindShared = Pick<
  SheetsMindPanelProps,
  'host' | 'port' | 'documentName' | 'draft' | 'onDraftTaken' | 'footprint' | 'askRef'
>

export function useSheetsMind(options: SheetsMindOptions): {
  /** undefined: this frame has the earlier panel; null: not known yet */
  panel: SheetsMindShared | null | undefined
  /** false while the panel is not there to take it */
  ask(text: string): boolean
  wrote(footprint: ApplyFootprint | null): void
} {
  const [host, setHost] = useState<MindDocumentHost | 'pending' | null>(() =>
    window.desktopApi?.mindHost ? 'pending' : null,
  )
  useEffect(() => {
    void window.desktopApi?.mindHost?.().then(
      (made) => setHost(made as MindDocumentHost | null),
      () => setHost(null),
    )
  }, [])

  // the panel asks whether a turn can be undone as it is drawn, and not every write draws it
  const hasPanel = host !== null && host !== 'pending'
  const [, redraw] = useReducer((drawn: number) => drawn + 1, 0)
  useEffect(() => (hasPanel ? onForeignWrite(redraw) : undefined), [hasPanel])

  const [footprint, wrote] = useState<ApplyFootprint | null>(null)
  const askRef = useRef<((text: string) => void) | null>(null)
  const shell = useRef(options.host)
  shell.current = options.host
  const port = useRef<SheetsMindPort | null>(null)

  const ask = useCallback((text: string): boolean => {
    if (!askRef.current) return false
    askRef.current(text)
    return true
  }, [])

  let panel: SheetsMindShared | null | undefined
  if (host === 'pending') panel = null
  else if (host) {
    port.current ??= createSheetsMindPort(options.skill(), () => shell.current)
    panel = {
      host,
      port: port.current,
      documentName: options.documentName,
      draft: options.prompt,
      onDraftTaken: () => options.setPrompt(''),
      footprint,
      askRef,
    }
  }
  return { panel, ask, wrote }
}
