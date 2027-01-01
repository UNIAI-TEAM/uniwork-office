/**
 * UNI-3062 point 9: the documents this run made blank from "New", held in memory only. When one is
 * left with nothing done to it, the server is asked to move it to the trash; the server decides.
 * The one mistake not allowed is losing somebody's words: in doubt, the document is kept.
 */

/** what a close can say about the document it leaves, once its editor proved nothing was done */
export interface BlankClose {
  /** the account whose session this close belongs to; null = nobody, or another session by now */
  account(): string | null
  online(): boolean
  /** shown in another tab or window */
  openElsewhere(): boolean
  /** a save or a sync waits, or nobody can say */
  pending(): Promise<boolean>
  /** the offline lease goes back first: true only when the server is known to hold none */
  returnLease(): Promise<boolean>
  discard(editLockIds: string[]): Promise<boolean>
  /** after a discard that the server said it did, and only then; `awaited`: somebody is opening it */
  removeLocal(awaited: () => boolean): Promise<void>
}

/** a close on its way to the server */
interface Leaving {
  /** the command left: an opening now waits for its answer */
  posted: boolean
  /** an opening came first: the command is not sent */
  calledOff: boolean
  /** an opening waits for the answer */
  awaited: boolean
  done: Promise<void>
}

export class BlankDocuments {
  private readonly made = new Map<string, { account: string; locks: Set<string> }>()
  private readonly leaving = new Map<string, Leaving>()
  /** openings under way, by document */
  private readonly openings = new Map<string, number>()

  created(documentId: string, account: string): void {
    this.made.set(documentId, { account, locks: new Set() })
  }

  /** made blank by this run, with nothing done to it and not yet asked about */
  has(documentId: string): boolean {
    return this.made.has(documentId)
  }

  /** every edit lock this run is given: the server keeps a document with one it was not told of */
  lockGranted(documentId: string, lockId: string): void {
    this.made.get(documentId)?.locks.add(lockId)
  }

  /** somebody did something to it, ever */
  changed(documentId: string): void {
    this.made.delete(documentId)
  }

  forget(): void {
    this.made.clear()
  }

  /**
   * Something is about to open the document: a close whose command has not left is called off; for
   * one whose command is out, this is the answer to wait for.
   */
  opening(documentId: string): Promise<void> | null {
    const leaving = this.leaving.get(documentId)
    if (!leaving) return null
    if (!leaving.posted) {
      leaving.calledOff = true
      return null
    }
    leaving.awaited = true
    return leaving.done
  }

  /** `opening` for one that can wait in place, and counts as open until it is done */
  async whileOpening<T>(documentId: string, open: () => Promise<T>): Promise<T> {
    this.openings.set(documentId, (this.openings.get(documentId) ?? 0) + 1)
    try {
      const answer = this.opening(documentId)
      if (answer) await answer
      return await open()
    } finally {
      const left = (this.openings.get(documentId) ?? 1) - 1
      if (left) this.openings.set(documentId, left)
      else this.openings.delete(documentId)
    }
  }

  /** its tab was closed with nothing done; never fails */
  async closed(documentId: string, close: BlankClose): Promise<void> {
    const mine = this.made.get(documentId)
    // still shown somewhere, or about to be: not left
    if (!mine || this.leaving.has(documentId) || this.openings.has(documentId)) return
    if (close.openElsewhere()) return
    let end!: () => void
    const leaving: Leaving = {
      posted: false,
      calledOff: false,
      awaited: false,
      done: new Promise<void>((resolve) => (end = resolve)),
    }
    this.leaving.set(documentId, leaving)
    const stillSo = () =>
      !leaving.calledOff &&
      this.made.get(documentId) === mine &&
      close.account() === mine.account &&
      close.online() &&
      !close.openElsewhere()
    try {
      if (!stillSo() || (await close.pending()) || !stillSo()) return
      if ((await close.returnLease()) !== true) return
      // asked again: a save may have started while the lease went back
      if ((await close.pending()) || !stillSo()) return
      leaving.posted = true
      if ((await close.discard([...mine.locks])) !== true) return
      if (close.account() === mine.account) await close.removeLocal(() => leaving.awaited)
    } catch {
      // kept; no second try
    } finally {
      // asked at most once; one called off by an opening was never asked
      if (!leaving.calledOff) this.made.delete(documentId)
      this.leaving.delete(documentId)
      end()
    }
  }
}

/** this run's own, told by whoever creates, locks, opens and closes */
export const blankDocuments = new BlankDocuments()
