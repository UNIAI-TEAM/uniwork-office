/**
 * For the box's state setter after a send from it. Preparing a send (the attached skills) takes a
 * moment and the box stays open: it is emptied only while it still holds what was sent.
 */
export const clearSentText =
  (sent: string) =>
  (current: string): string =>
    current.trim() === sent.trim() ? '' : current
