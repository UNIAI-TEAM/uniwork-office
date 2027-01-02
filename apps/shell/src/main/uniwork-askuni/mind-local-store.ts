import { readFileSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import { writeJsonAtomic } from '@genoffice/electron-utils/atomic-write'

/**
 * UNI-3062: which Mind conversation a local file holds, kept on this computer only, as
 * `{userId, workspaceId, fileKey} -> conversationId`, and the conversations of uploaded files
 * that still have to move to their documents. The server is told neither keys nor paths.
 */

interface Row {
  userId: string
  workspaceId: string
  fileKey: string
  conversationId: string
  at: number
}

interface Move {
  userId: string
  documentId: string
  conversationId: string
}

export interface MindLocalStore {
  get(userId: string, workspaceId: string, fileKey: string): string | undefined
  set(userId: string, workspaceId: string, fileKey: string, conversationId: string): void
  drop(userId: string, workspaceId: string, fileKey: string): void
  /** a file or folder got another name: every account's entries follow it */
  fileMoved(from: string, to: string): void
  /** a file was written to `to` (from `from`, if it had a name): the chats of `from` stand there
   * too, and those of what was written over are gone */
  fileCopied(from: string | null, to: string): void
  /** the file became a document: its conversation, of `workspaceId` if it has one there, waits to move */
  uploaded(userId: string, fileKey: string, documentId: string, workspaceId?: string): void
  /** the conversation waiting to move to a document */
  moveOf(userId: string, documentId: string): string | undefined
  /** it moved, or never will: the file's entries for it go with it */
  settle(userId: string, documentId: string): void
}

/** the oldest entries past this many are forgotten; their chats stay in Mind's history */
const MAX_ROWS = 2_000

/** the app's own name for a file; never sent */
export function mindFileKey(path: string): string {
  const full = resolve(path)
  return process.platform === 'win32' ? full.toLowerCase() : full
}

const isStr = (v: unknown): v is string => typeof v === 'string' && v !== ''

export function createMindLocalStore(
  file: () => string,
  now: () => number = Date.now,
): MindLocalStore {
  let held: { rows: Row[]; moves: Move[] } | undefined

  const read = (): { rows: Row[]; moves: Move[] } => {
    if (held) return held
    held = { rows: [], moves: [] }
    try {
      const raw = JSON.parse(readFileSync(file(), 'utf8')) as Partial<typeof held> | null
      held.rows = (Array.isArray(raw?.rows) ? raw.rows : []).filter(
        (r) =>
          isStr(r?.userId) &&
          isStr(r.workspaceId) &&
          isStr(r.fileKey) &&
          isStr(r.conversationId) &&
          typeof r.at === 'number',
      )
      held.moves = (Array.isArray(raw?.moves) ? raw.moves : []).filter(
        (m) => isStr(m?.userId) && isStr(m.documentId) && isStr(m.conversationId),
      )
    } catch {
      // none yet, or unreadable: the files start with empty chats
    }
    return held
  }

  const write = (): void => {
    try {
      writeJsonAtomic(file(), { version: 1, ...read() })
    } catch {
      // kept for this run; the error names a path, so it is not logged
      console.warn('[mind] could not keep the chats of local files')
    }
  }

  const is = (r: Row, userId: string, workspaceId: string, fileKey: string): boolean =>
    r.userId === userId && r.workspaceId === workspaceId && r.fileKey === fileKey

  return {
    get: (userId, workspaceId, fileKey) =>
      read().rows.find((r) => is(r, userId, workspaceId, fileKey))?.conversationId,

    set(userId, workspaceId, fileKey, conversationId) {
      const data = read()
      const was = data.rows.find((r) => is(r, userId, workspaceId, fileKey))
      if (was?.conversationId === conversationId) return
      data.rows = data.rows.filter((r) => r !== was)
      data.rows.push({ userId, workspaceId, fileKey, conversationId, at: now() })
      if (data.rows.length > MAX_ROWS) data.rows.splice(0, data.rows.length - MAX_ROWS)
      write()
    },

    drop(userId, workspaceId, fileKey) {
      const data = read()
      const rows = data.rows.filter((r) => !is(r, userId, workspaceId, fileKey))
      if (rows.length === data.rows.length) return
      data.rows = rows
      write()
    },

    fileMoved(from, to) {
      const data = read()
      const old = mindFileKey(from)
      const next = mindFileKey(to)
      if (old === next) return
      const under = (key: string): string | null =>
        key === old ? next : key.startsWith(old + sep) ? next + key.slice(old.length) : null
      const moving = data.rows.filter((r) => under(r.fileKey) !== null)
      if (moving.length === 0) return
      const moved = moving.map((r) => ({ ...r, fileKey: under(r.fileKey)! }))
      // what stood at the new name is gone from the disk, and its chat from the file
      data.rows = data.rows.filter(
        (r) => !moving.includes(r) && !moved.some((m) => is(r, m.userId, m.workspaceId, m.fileKey)),
      )
      data.rows.push(...moved)
      write()
    },

    fileCopied(from, to) {
      const data = read()
      const old = from === null ? null : mindFileKey(from)
      const next = mindFileKey(to)
      if (old === next) return
      const copied = data.rows
        .filter((r) => r.fileKey === old)
        .map((r) => ({ ...r, fileKey: next, at: now() }))
      const others = data.rows.filter((r) => r.fileKey !== next)
      if (copied.length === 0 && others.length === data.rows.length) return
      data.rows = others
      data.rows.push(...copied)
      if (data.rows.length > MAX_ROWS) data.rows.splice(0, data.rows.length - MAX_ROWS)
      write()
    },

    uploaded(userId, fileKey, documentId, workspaceId) {
      const data = read()
      const mine = data.rows.filter((r) => r.userId === userId && r.fileKey === fileKey)
      const row =
        mine.find((r) => r.workspaceId === workspaceId) ?? mine.sort((a, b) => b.at - a.at)[0]
      if (!row) return
      data.moves = data.moves.filter((m) => m.userId !== userId || m.documentId !== documentId)
      data.moves.push({ userId, documentId, conversationId: row.conversationId })
      write()
    },

    moveOf: (userId, documentId) =>
      read().moves.find((m) => m.userId === userId && m.documentId === documentId)?.conversationId,

    settle(userId, documentId) {
      const data = read()
      const move = data.moves.find((m) => m.userId === userId && m.documentId === documentId)
      if (!move) return
      data.moves = data.moves.filter((m) => m !== move)
      data.rows = data.rows.filter(
        (r) => r.userId !== userId || r.conversationId !== move.conversationId,
      )
      write()
    },
  }
}
