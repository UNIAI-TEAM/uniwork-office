import type { AppendChatArgs, ResolveChatResult } from '@genoffice/project-store'

/** a workbook: its path, or the number of its draft */
export type WorkbookLabel = string | number

/** the chat of one workbook */
export interface ChatIds extends ResolveChatResult {
  readonly workbook: WorkbookLabel
}

/** One message for the saved chat of the workbook it was written for. */
export interface ChatWrite {
  readonly workbook: WorkbookLabel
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

/** whether the chat of a workbook may go on as that of `workbook`: the same one, or still a draft */
export const chatGoesOnIn = (from: ChatIds, workbook: WorkbookLabel): boolean =>
  typeof from.workbook === 'number' || from.workbook === workbook
