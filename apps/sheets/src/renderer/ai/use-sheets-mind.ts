/**
 * Which AI panel this sheet frame has, and what the document's Mind needs from the shell. Only a
 * web frame whose host grants the Mind gets it (`desktopApi.mindHost`); everything else keeps the
 * earlier panel.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { AgentSkill } from '@genoffice/agent-core'
import type { MindDocumentHost } from '@genoffice/ui'

import type { ApplyFootprint } from './apply-footprint'
import { createSheetsMindPort, type SheetsMindHost, type SheetsMindPort } from './mind-port'
import type { SheetsMindPanelProps } from './SheetsMindPanel'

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

/** Mind's card offers no undo and says so: the workbook's own Undo takes a change back. */
export function withoutUndoButton(port: SheetsMindPort): SheetsMindPort {
  // `undo` stays: the panel says a turn cannot be taken back only of an editor that has one
  return { ...port, undoable: () => false }
}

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
    port.current ??= withoutUndoButton(createSheetsMindPort(options.skill(), () => shell.current))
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
