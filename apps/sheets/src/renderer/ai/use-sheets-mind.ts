/**
 * Which AI panel this sheet editor has, and what the document's Mind needs from the shell. The app
 * has the Mind; a web frame has it where its host grants it (`desktopApi.mindHost`), and keeps the
 * earlier panel otherwise.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { IMAGE_URL_REFUSAL, type AgentSkill, type ImageUrlRegistry } from '@genoffice/agent-core'
import { reportMindRun, useAppMindHost, type MindDocumentHost } from '@genoffice/ui'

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
  /** the shell's files tools read the panel's chat through this */
  readonly chatFilesRef: SheetsMindPanelProps['chatFilesRef']
}

/** how many turns, running or followed, keep the frame's one Mind run open */
let frameHolders = 0

/**
 * The frame's host and its new-version reload wait while anything of this panel holds the run.
 * The release ends this holder's part alone.
 */
export function holdFrameRun(stop: () => void): () => void {
  frameHolders += 1
  reportMindRun(window.desktopApi, true, stop)
  let held = true
  return () => {
    if (!held) return
    held = false
    frameHolders -= 1
    if (frameHolders === 0) reportMindRun(window.desktopApi, false)
  }
}

/**
 * A turn of this panel holds the frame's run until the tools it started are through: a stop ends
 * the turn without waiting for them.
 */
export function withFrameRun(port: SheetsMindPort, stop: () => void): SheetsMindPort {
  let release: (() => void) | undefined
  /** settles with every tool started so far, and keeps nothing of what they returned */
  let working: Promise<void> = Promise.resolve()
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
        working = Promise.allSettled([working, work]).then(() => {})
        return work
      },
    },
    runStarted(run) {
      release = holdFrameRun(stop)
      port.runStarted?.(run)
    },
    runEnded(end) {
      port.runEnded?.(end)
      const mine = release
      release = undefined
      void working.then(mine)
    },
  }
}

/** what the hook knows of the panel; the shell adds the selection and the clarify card */
export type SheetsMindShared = Pick<
  SheetsMindPanelProps,
  | 'host'
  | 'port'
  | 'documentName'
  | 'draft'
  | 'onDraftTaken'
  | 'footprint'
  | 'askRef'
  | 'stopRef'
  | 'chatFilesRef'
>

/**
 * The workbook's list of picture addresses, as the panel of now keeps it. A Mind turn's search and
 * picture maker run on the server, which hands over the picture itself: its own bytes pass, an
 * address the model wrote is refused and nothing is loaded from it.
 */
export function mindImageUrls(chat: ImageUrlRegistry, mindPanel: () => unknown): ImageUrlRegistry {
  return {
    ...chat,
    check: (url) => {
      if (mindPanel() === undefined) return chat.check(url)
      return url.startsWith('data:image/') ? null : IMAGE_URL_REFUSAL
    },
  }
}

/** Mind's card offers no undo and says so: the workbook's own Undo takes a change back. */
export function withoutUndoButton(port: SheetsMindPort): SheetsMindPort {
  // `undo` stays: the panel says a turn cannot be taken back only of an editor that has one
  return {
    ...port,
    // undefined says there is nothing left to take back: no line of undo at all
    undoable: (point) => (port.undoable!(point) === undefined ? undefined : false),
  }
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
  // in the app the main process knows the file, and every workbook has a panel of Mind
  const app = useAppMindHost(path ?? null)
  // whether the frame has the Mind at all is asked once: only a frame that has it waits again
  const [frame, setFrame] = useState<MindDocumentHost | 'pending' | null>(() =>
    window.desktopApi?.mindHost ? 'pending' : null,
  )
  useEffect(() => {
    void window.desktopApi?.mindHost?.(undefined).then(
      (made) => setFrame((made ?? null) as MindDocumentHost | null),
      () => setFrame(null),
    )
  }, [])
  // a rename gives the same workbook another path: its host, and the panel's turn, stay
  const named = path === undefined ? undefined : window.desktopApi?.mindKey?.(path)
  const key = typeof named === 'string' ? named : path
  const pathRef = useRef(path)
  pathRef.current = path
  /** whether the Mind is the open workbook's: it is the frame's document's alone */
  const [own, setOwn] = useState<{ key: string; yes: boolean } | null>(null)
  const granted = frame !== null && frame !== 'pending'
  useEffect(() => {
    if (!granted || key === undefined) return
    let current = true
    void window.desktopApi?.mindHost?.(pathRef.current).then(
      (made) => {
        if (current) setOwn({ key, yes: made !== null })
      },
      () => {
        if (current) setOwn({ key, yes: false })
      },
    )
    return () => {
      current = false
    }
  }, [granted, key])
  // before the first answer, and with no workbook open, it is the frame's document that is meant;
  // after that never another workbook's, not even for the render before this one's is known
  const framed =
    !granted || key === undefined || !own
      ? frame
      : own.key !== key
        ? 'pending'
        : own.yes
          ? frame
          : null
  const host = app !== undefined ? (app ?? 'pending') : framed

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
      chatFilesRef: options.chatFilesRef,
    }
  }
  return { panel, ask, stop, wrote }
}
