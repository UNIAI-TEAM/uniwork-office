import type { AppendChatArgs, ResolveChatResult } from '@genoffice/project-store'

/** the chat of one workbook */
export interface ChatIds extends ResolveChatResult {
  /** its path, or the number of its draft */
  readonly workbook: string
}

/** One message for the saved chat of the workbook it was written for. */
export interface ChatWrite {
  readonly workbook: string
  readonly message: Omit<AppendChatArgs, 'projectId' | 'chatId'>
  /** it was sent to the store; until then it waits, and may never get there */
  issued: boolean
}

export function writeChatMessage({ projectId, chatId }: ChatIds, write: ChatWrite): void {
  write.issued = true
  void window.projectApi.appendChat({ projectId, chatId, ...write.message }).catch(() => {
    /* silent */
  })
}
