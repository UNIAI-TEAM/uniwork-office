/** What the Mind panel of a document needs from its host: the web frame, or the desktop app. */
import type { MindRoutes } from '@genoffice/agent-core'
import type {
  AskUniCitationKind,
  AskUniMessage,
  AskUniWriteMode,
} from '@genoffice/ai-provider/askuni'
import type { AskUniFeedbackApi } from '../ask-uni/adapter'

export interface MindConversation {
  id: string
  title: string
}

/** what `GET …/mind` answers, as the panel reads it */
export interface MindDocumentView {
  /** the conversation the document holds for this person */
  conversation: MindConversation | null
  /** its latest turns, oldest first */
  messages: AskUniMessage[]
  /** a cursor when there are older ones */
  older?: string
  /** the chat has a turn running in the main panel: it is left there until the person brings it */
  busyElsewhere?: boolean
  /** a job waiting on the file, run once when the panel opens */
  pending?: { title: string }
  /** a turn left on the server from before this panel opened */
  liveTurn?: { id: string; segment: number; state: 'running' | 'waiting_client' | 'waiting_person' }
  /** the chat has read UniWork data, so it cannot search the web yet */
  noWebSearch?: boolean
  /** false for someone who may only view the file; absent is true */
  canEdit?: boolean
  /** the person's working mode and the organization's ceiling, once the server tells them */
  mode?: { mode: AskUniWriteMode; ceiling: AskUniWriteMode | 'off' }
}

export interface MindOlderPage {
  messages: AskUniMessage[]
  older?: string
}

/** what an editor's box held beside the words of one question: a selection, attached files */
export interface MindBoxContents {
  /**
   * What the selection chip says of it ("B2:D9"), shown on the sent question while the panel
   * stays open; it is sent nowhere and kept nowhere
   */
  label?: string | undefined
  /** the names of the attached files, which the question goes on showing */
  files?: readonly string[] | undefined
  /**
   * more than the words goes with it, so a preset that cannot be asked now waits in the queue
   * with it: put into the box, the words would go alone
   */
  whole?: boolean | undefined
  /** they go with the question asked now: the editor's context and tools see them */
  apply(): void
  /** the question was not asked: back into the box */
  restore(): void
}

/** what an editor's box holds beside the words; its chips are the host's to draw */
export interface MindBoxPort {
  /** take what is there as a question is sent or queued; null when there is nothing */
  take(): MindBoxContents | null
  /** nothing the person put into the box waits for the next message */
  empty(): boolean
  /** what a preset of the editor takes as it is asked for: never the box's words or files */
  preset?(): MindBoxContents | null
}

/** a chat, and the words waiting to be sent into it */
export interface MindLinkedChat {
  /** null: nothing was asked in it yet */
  conversationId: string | null
  queued: string[]
}

/** what a web frame tells the page around it, which has a Mind panel of its own, and hears back */
export interface MindHostLink {
  /** this panel is up, turned to another chat, or its waiting words changed */
  opened(chat: MindLinkedChat): void
  /** Mind started or stopped changing the file */
  busy(busy: boolean): void
  moved(conversationId: string): void
  /** the words that waited in the page's panel, now this one's to hold */
  onPlace(listener: (chat: MindLinkedChat) => void): () => void
}

/**
 * One document's Mind. A refusal is thrown as `MindRouteError` with the server's code; anything
 * else is a lost connection.
 */
export interface MindDocumentHost {
  routes: MindRoutes
  /**
   * For a file that lies only on this computer (the app): the name of the workspace Mind reads in,
   * which the panel shows. Known once `open` answered
   */
  readonly workspace?: string | undefined
  open(): Promise<MindDocumentView>
  older(cursor: string): Promise<MindOlderPage>
  /** bring this conversation into the panel `placeKey` names */
  take(placeKey: string, conversationId: string): Promise<{ epoch: number }>
  /** the panel is closing */
  release(placeKey: string, epoch: number): Promise<void>
  /** recent conversations that may be brought here */
  recent(): Promise<MindConversation[]>
  /** keep the person's working mode, the one Mind has everywhere */
  saveMode(mode: AskUniWriteMode): Promise<void>
  /** absent where answers cannot be rated: the buttons are not drawn */
  feedback?: AskUniFeedbackApi
  openCitation?(c: { kind: AskUniCitationKind; href: string }): Promise<boolean>
  /** absent where no page stands around the editor */
  link?: MindHostLink
}
