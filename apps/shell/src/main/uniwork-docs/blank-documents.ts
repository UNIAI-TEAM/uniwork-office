/**
 * UNI-3062 point 9: the documents this run made blank from "New", held in memory only. When one is
 * left with nothing done to it, the server is asked to move it to the trash; the server decides.
 * The one mistake not allowed is losing somebody's words: in doubt, the document is kept.
 */

/** what a close can say about the document it leaves */
export interface BlankClose {
  /** the account signed in now; null = nobody */
  account(): string | null
  online(): boolean
  /** shown in another tab or window */
  openElsewhere(): boolean
  /** the editor answered that it holds nothing unsaved; no answer is not a yes */
  clean(): Promise<boolean>
  /** a save or a sync waits */
  pending(): Promise<boolean>
  /** the offline lease goes back first: the server keeps a document with one */
  returnLease(): Promise<void>
  discard(editLockIds: string[]): Promise<boolean>
  /** after a discard that the server said it did, and only then */
  removeLocal(): Promise<void>
}

export class BlankDocuments {
  private readonly made = new Map<string, { account: string; locks: Set<string> }>()

  created(documentId: string, account: string): void {
    this.made.set(documentId, { account, locks: new Set() })
  }

  /** made blank by this run, with no change reported and not yet asked about */
  has(documentId: string): boolean {
    return this.made.has(documentId)
  }

  /** every edit lock this run is given: the server keeps a document with one it was not told of */
  lockGranted(documentId: string, lockId: string): void {
    this.made.get(documentId)?.locks.add(lockId)
  }

  /** the editor reported a change, ever */
  changed(documentId: string): void {
    this.made.delete(documentId)
  }

  forget(): void {
    this.made.clear()
  }

  /** its tab was closed, or shows something else now; never fails */
  async closed(documentId: string, close: BlankClose): Promise<void> {
    const mine = this.made.get(documentId)
    // still shown somewhere: not left yet
    if (!mine || close.openElsewhere()) return
    // asked at most once, whatever comes of it
    this.made.delete(documentId)
    const stillSo = () =>
      close.account() === mine.account && close.online() && !close.openElsewhere()
    try {
      if (!stillSo() || (await close.clean()) !== true || (await close.pending())) return
      if (!stillSo()) return
      await close.returnLease()
      if (!stillSo()) return
      if ((await close.discard([...mine.locks])) !== true) return
      await close.removeLocal()
    } catch {
      // kept; no second try
    }
  }
}

/** this run's own, told by whoever creates, locks and closes */
export const blankDocuments = new BlankDocuments()
