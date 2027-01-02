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
  /** the open workbook's path; undefined while there is none */
  readonly path: string | undefined
  readonly host: SheetsMindHost
}

/**
 * The frame's host and its new-version reload wait for a turn of this panel as for any AI run,
 * until the tools it started are through: a stop ends the turn without waiting for them.
 */
export function withFrameRun(port: SheetsMindPort, stop: () => void): SheetsMindPort {
  let turns = 0
  let working: Promise<unknown> = Promise.resolve()
  const { skill } = port
  return {
    ...port,
    skill: {
      id: skill.id,
      get systemPrompt() {
        return skill.systemPrompt
      },
      get tools() {
        return skill.tools
      },
      buildContext: () => skill.buildContext?.() ?? '',
      executeTool(call, signal) {
        const work = Promise.resolve(skill.executeTool(call, signal))
        working = Promise.allSettled([working, work])
        return work
      },
    },
    runStarted(run) {
      turns += 1
      window.desktopApi?.mindRun?.(true, stop)
      port.runStarted?.(run)
    },
    runEnded(end) {
      port.runEnded?.(end)
      const turn = turns
      void working.then(() => {
        // a turn begun meanwhile keeps the frame busy itself
        if (turn === turns) window.desktopApi?.mindRun?.(false)
      })
    },
  }
}

/** what the hook knows of the panel; the shell adds the selection and the clarify card */
export type SheetsMindShared = Pick<
  SheetsMindPanelProps,
  'host' | 'port' | 'documentName' | 'draft' | 'onDraftTaken' | 'footprint' | 'askRef' | 'stopRef'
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
  /** ends the running turn, if the panel has one */
  stop(): void
  wrote(footprint: ApplyFootprint | null): void
} {
  const { path } = options
  // a rename gives the same workbook another path: its host, and the panel's turn, stay
  const key = path ? (window.desktopApi?.mindKey?.(path) ?? path) : undefined
  const pathRef = useRef(path)
  pathRef.current = path
  const [known, setKnown] = useState<{ key: string; host: MindDocumentHost | null } | null>(null)
  useEffect(() => {
    if (!key) return
    let current = true
    void window.desktopApi?.mindHost?.(pathRef.current!).then(
      (made) => {
        if (current) setKnown({ key, host: made as MindDocumentHost | null })
      },
      () => {
        if (current) setKnown({ key, host: null })
      },
    )
    return () => {
      current = false
    }
  }, [key])
  // never the host of another workbook, not even for the render before this one's is known
  const host = !window.desktopApi?.mindHost
    ? null
    : key !== undefined && known?.key === key
      ? known.host
      : 'pending'

  const [footprint, wrote] = useState<ApplyFootprint | null>(null)
  const askRef = useRef<((text: string) => void) | null>(null)
  const stopRef = useRef<(() => void) | null>(null)
  const shell = useRef(options.host)
  shell.current = options.host
  const port = useRef<SheetsMindPort | null>(null)

  const ask = useCallback((text: string): boolean => {
    if (!askRef.current) return false
    askRef.current(text)
    return true
  }, [])
  const stop = useCallback(() => stopRef.current?.(), [])

  let panel: SheetsMindShared | null | undefined
  if (host === 'pending') panel = null
  else if (host) {
    port.current ??= withFrameRun(
      withoutUndoButton(createSheetsMindPort(options.skill(), () => shell.current)),
      () => stopRef.current?.(),
    )
    panel = {
      host,
      port: port.current,
      documentName: options.documentName,
      draft: options.prompt,
      onDraftTaken: () => options.setPrompt(''),
      footprint,
      askRef,
      stopRef,
    }
  }
  return { panel, ask, stop, wrote }
}
