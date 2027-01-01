/**
 * For the box's state setter after a send from it. Preparing a send (the attached skills) takes a
 * moment and the box stays open: it is emptied only while it still holds what was sent.
 */
export const clearSentText =
  (sent: string) =>
  (current: string): string =>
    current.trim() === sent.trim() ? '' : current

/**
 * The same for the files: a message takes those the box held when Send was pressed, and only those
 * leave the draft. One added while it was being prepared stays for the next message.
 */
export const withoutSentFiles =
  (sent: readonly { path: string }[]) =>
  <T extends { path: string }>(current: readonly T[]): T[] =>
    current.filter((file) => !sent.some((other) => other.path === file.path))
