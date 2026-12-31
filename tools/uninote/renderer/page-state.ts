/** What is true of an open page. Each fact is set on its own and no other event wipes it. */
export interface PageFacts {
  /** this window holds the page's lock */
  held: boolean
  /** writing ended for good: the permission, the session or the content is gone */
  closed: boolean
  /** a newer version exists and the person has not said what to do with theirs */
  conflict: boolean
  /** a read is on its way that replaces the editor */
  reading: boolean
  /** the words are given up, or being asked about */
  dropped: boolean
  /** the page holds typed work the server does not have */
  unsaved: boolean
  writing: boolean
  /** the last write did not get through */
  failed: boolean
  /** pictures still going up */
  uploading: number
}

export type PageStatus = 'saved' | 'pending' | 'saving' | 'failure' | 'lock' | 'conflict'

export function pageState(f: PageFacts): {
  mayType: boolean
  mayWrite: boolean
  status: PageStatus
} {
  const mayType = f.held && !f.closed && !f.conflict && !f.reading
  return {
    mayType,
    mayWrite: mayType && f.unsaved && !f.dropped && !f.writing && !f.uploading,
    status: f.conflict
      ? 'conflict'
      : f.writing
        ? 'saving'
        : f.unsaved && (!f.held || f.closed)
          ? 'lock'
          : f.failed
            ? 'failure'
            : f.unsaved
              ? 'pending'
              : 'saved',
  }
}
