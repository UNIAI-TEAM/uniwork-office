import { randomUUID } from 'node:crypto'
import { statSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, sep } from 'node:path'
import type { MindDocumentWire } from './mind-document-client'
import type { MindCall, MindTarget } from './mind-document-service'
import { scrubPaths, scrubResult, scrubValue } from './mind-local-scrub'
import { mindFileKey, type MindLocalStore } from './mind-local-store'
import { pathToken, restoreJsonPaths } from './mind-local-tokens'

/**
 * UNI-3062: Mind on a file that lies only on this computer, under the mount of the workspace
 * chosen in the app (`/workspaces/{id}/ai/mind-local`). The server knows no file: which
 * conversation a file holds is this app's to remember and to name in each call, and nothing that
 * goes out may carry a path: each goes as a token, put back in what the server answers. The editor
 * names neither the workspace, the file nor the path.
 */

/** what an editor view shows now; no `filePath` for a document not saved yet */
export interface MindLocalView {
  kind: string
  filePath?: string | undefined
}

export interface MindLocalDeps {
  /** deployment + account */
  account(): string | null
  /** the organization and the workspace chosen in the app, as stored; asked often */
  chosen(): { orgId: string | null; workspaceId: string | null }
  /** the signed-in account's workspaces in the chosen organization */
  workspaces(): Promise<readonly { id: string; name: string }[]>
  view(sender: { id: number }): MindLocalView | null
  store: MindLocalStore
  wire: Pick<MindDocumentWire, 'send'>
  /** more folders whose names must not go out */
  folders?(): readonly string[]
}

export interface MindLocal {
  /** learns the chosen workspace before `target` is asked; the code it is refused with, or null */
  prepare(sender: { id: number }): Promise<string | null>
  target(sender: { id: number }): MindTarget | { code: string }
  /** a file or folder of the app got another name */
  fileMoved(from: string, to: string): void
  /**
   * The view's document was saved to `to`: asked before the view is told of the new name. The chat
   * stands under both names, and the view goes on with the new one unless it keeps its file.
   */
  savedAs(sender: { id: number }, to: string, viewStays?: boolean): void
  /** the file at `path` became the document `documentId`, for the account `userId` */
  uploaded(userId: string, path: string, documentId: string): void
  /** before a document's panel opens: the chat its file had here becomes the document's */
  moveInto(documentId: string, holds: () => boolean): Promise<void>
}

const MODULES = new Set(['docs', 'sheets', 'slides', 'pdf', 'markdown', 'html'])
const ID = /^[A-Za-z0-9_-]{1,128}$/
/** the editors' temp backing file of a document the person has not saved yet */
const DRAFT = /[\\/]genoffice-imports[\\/]/i
/** a file system's clock may stand a little behind the app's */
const SAVE_SLACK_MS = 2_000

/** the document of one view, from when the view first showed it */
interface Slot {
  /** another document has another one; a first save and a rename keep it */
  serial: number
  /** null while the document is not saved */
  path: string | null
  draft: string | null
  since: number
  /** `account\nworkspace` -> conversation, of a document not saved yet */
  unsaved: Map<string, string>
  /** place key -> the conversation that panel holds */
  places: Map<string, string>
}

const record = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}

const idOf = (v: unknown): string | undefined =>
  typeof v === 'string' && ID.test(v) ? v : undefined

function savedSince(path: string, since: number): boolean {
  try {
    return statSync(path).mtimeMs >= since - SAVE_SLACK_MS
  } catch {
    return false
  }
}

const parsed = (body: string): Record<string, unknown> => {
  try {
    return record(JSON.parse(body))
  } catch {
    return {}
  }
}

/** why the local file's panel may not open on this server; without `mind_local` true, none may */
async function serverRefusal(
  wire: Pick<MindDocumentWire, 'send'>,
  orgId: string,
  holds: () => boolean,
): Promise<string | null> {
  if (!ID.test(orgId)) return 'forbidden'
  const answer = await wire.send({
    method: 'GET',
    route: `/orgs/${orgId}/office/capabilities`,
    holds,
  })
  if (!answer.ok) return answer.code
  if (answer.status === 404) return 'update_required'
  if (answer.status === 403) return 'forbidden'
  // the routes are not called on a guess: the panel offers to try again
  if (answer.status !== 200) return 'network'
  return parsed(answer.body).mind_local === true ? null : 'update_required'
}

export function createMindLocal(deps: MindLocalDeps): MindLocal {
  const slots = new Map<number, Slot>()
  /** the lists read for `account\norg`, and the stored picks they were read for */
  const lists = new Map<
    string,
    { workspaces: readonly { id: string; name: string }[]; read: Set<string | null> }
  >()
  let serials = 0

  const userKey = (userId: string, workspaceId: string): string => `${userId}\n${workspaceId}`

  /** the slot of the document a view shows now */
  function slotOf(senderId: number, view: MindLocalView): Slot {
    const filePath = view.filePath ?? null
    const draft = filePath && DRAFT.test(filePath) ? filePath : null
    const path = draft ? null : filePath
    const held = slots.get(senderId)
    if (held) {
      const same =
        held.path !== null && path !== null
          ? mindFileKey(held.path) === mindFileKey(path)
          : held.path === path && (!draft || !held.draft || held.draft === draft)
      if (same) {
        held.draft = draft ?? held.draft
        return held
      }
      // the first save of what the view held; a file opened into the tab was written before it
      if (held.path === null && path !== null && savedSince(path, held.since)) {
        for (const [key, conversationId] of held.unsaved) {
          const [userId, workspaceId] = key.split('\n') as [string, string]
          deps.store.set(userId, workspaceId, mindFileKey(path), conversationId)
        }
        held.unsaved.clear()
        held.path = path
        held.draft = null
        return held
      }
    }
    const slot: Slot = {
      serial: ++serials,
      path,
      draft,
      since: Date.now(),
      unsaved: new Map(),
      places: new Map(),
    }
    slots.set(senderId, slot)
    return slot
  }

  /** as the Home picks it: the stored workspace while it is listed, else the first */
  function current(): { id: string; name: string; orgId: string } | null {
    const userId = deps.account()
    const { orgId, workspaceId } = deps.chosen()
    if (userId === null || !orgId) return null
    const list = lists.get(userKey(userId, orgId))
    if (!list) return null
    let found = list.workspaces.find((w) => w.id === workspaceId)
    // a pick made since the list was read is not guessed at
    if (!found && list.read.has(workspaceId)) found = list.workspaces[0]
    return found ? { id: found.id, name: found.name, orgId } : null
  }

  function targetFor(
    userId: string,
    workspace: { id: string; name: string; orgId: string },
    slot: Slot,
    view: MindLocalView,
  ): MindTarget {
    const base = `/workspaces/${workspace.id}/ai/mind-local`
    const saved = (): string | undefined =>
      slot.path === null
        ? slot.unsaved.get(userKey(userId, workspace.id))
        : deps.store.get(userId, workspace.id, mindFileKey(slot.path))
    const keep = (conversationId: string): void => {
      if (slot.path === null) slot.unsaved.set(userKey(userId, workspace.id), conversationId)
      else deps.store.set(userId, workspace.id, mindFileKey(slot.path), conversationId)
    }
    const forget = (): void => {
      if (slot.path === null) slot.unsaved.delete(userKey(userId, workspace.id))
      else deps.store.drop(userId, workspace.id, mindFileKey(slot.path))
    }
    /** the saved conversation each call went out with */
    const named = new WeakMap<MindCall, string>()

    const known = (): string[] => {
      const files = [view.filePath, slot.path, slot.draft].filter((p): p is string => !!p)
      return [
        ...files,
        ...files.map((p) => dirname(p)),
        homedir(),
        tmpdir(),
        ...(deps.folders?.() ?? []),
      ].filter((p) => p.includes(sep) || p.includes('/'))
    }

    function body(call: MindCall): string | undefined {
      if (!call.body) return undefined
      const out = record(scrubValue(call.body, known(), pathToken))
      if (call.kind === 'results' && Array.isArray(call.body.results)) {
        out.results = call.body.results.map((one) => {
          const { content } = record(one)
          const sent = record(scrubValue(one, known(), pathToken))
          return typeof content === 'string'
            ? { ...sent, content: scrubResult(content, known(), pathToken) }
            : sent
        })
      } else if (call.kind === 'start') {
        // a local file has no waiting job
        delete out.run_pending
        out.module = view.kind
        if (Array.isArray(call.body.file_names)) {
          out.file_names = call.body.file_names.map((name) =>
            typeof name === 'string' ? scrubPaths(name.split(/[\\/]/).pop()!) : name,
          )
        }
        const conversationId = out.new_conversation === true ? undefined : saved()
        if (conversationId) {
          out.conversation_id = conversationId
          named.set(call, conversationId)
        }
      } else if (call.kind === 'place') {
        const conversationId =
          out.action === 'take'
            ? idOf(out.conversation_id)
            : (slot.places.get(String(out.place_key)) ?? saved())
        if (conversationId) {
          out.conversation_id = conversationId
          named.set(call, conversationId)
        }
      }
      return JSON.stringify(out)
    }

    return {
      key: `local:${slot.serial}:${workspace.orgId}:${workspace.id}`,
      workspace: { id: workspace.id, name: workspace.name },
      // a turn left behind is still stopped, under the workspace it runs in
      outlives: (call) => call.kind === 'stop',
      restore: restoreJsonPaths,

      outgoing(call) {
        let query = call.query
        if (call.kind === 'panel' || call.kind === 'messages') {
          const conversationId = saved()
          if (conversationId) {
            named.set(call, conversationId)
            query = `?conversation_id=${conversationId}${query ? `&${query.slice(1)}` : ''}`
          }
        }
        const sent = body(call)
        return {
          route: `${base}${call.path ? `/${call.path}` : ''}${query}`,
          ...(sent !== undefined ? { body: sent } : {}),
        }
      },

      incoming(call, answer) {
        if (answer.status < 200 || answer.status >= 300) return
        if (call.kind === 'start') {
          const conversationId = idOf(parsed(answer.body).conversation_id)
          if (!conversationId) return
          keep(conversationId)
          slot.places.set(String(call.body?.place_key), conversationId)
        } else if (call.kind === 'place' && call.body?.action === 'take') {
          const conversationId = named.get(call)
          if (!conversationId) return
          slot.places.set(String(call.body.place_key), conversationId)
          // `to_dock` gives it back to the main panel: the file keeps its chat
          if (call.body.to_dock !== true) keep(conversationId)
        }
      },

      retry(call, answer) {
        const conversationId = named.get(call)
        // deleted, or not this account's or this workspace's: the file starts over
        if (answer.status !== 404 || !conversationId || conversationId !== saved()) return false
        if (call.kind !== 'panel' && call.kind !== 'start' && call.kind !== 'messages') {
          if (call.kind === 'place' && call.body?.action === 'take') forget()
          return false
        }
        forget()
        named.delete(call)
        return call.kind !== 'messages'
      },

      async refusal() {
        return serverRefusal(deps.wire, workspace.orgId, () => deps.account() === userId)
      },
    }
  }

  return {
    async prepare(sender) {
      const userId = deps.account()
      const view = deps.view(sender)
      const { orgId, workspaceId } = deps.chosen()
      if (!view || !MODULES.has(view.kind)) return 'local_file'
      if (userId === null) return 'signed_out'
      // no organization or workspace chosen yet: "try again" serves
      if (!orgId) return 'network'
      let workspaces: readonly { id: string; name: string }[]
      try {
        workspaces = await deps.workspaces()
      } catch {
        return 'network'
      }
      if (workspaces.length === 0 || !workspaces.every((w) => ID.test(w.id))) return 'network'
      const key = userKey(userId, orgId)
      const read = lists.get(key)?.read ?? new Set<string | null>()
      read.add(workspaceId)
      lists.set(key, { workspaces, read })
      return null
    },

    target(sender) {
      const view = deps.view(sender)
      if (!view || !MODULES.has(view.kind)) return { code: 'local_file' }
      // also while the workspace is unknown, so that a first save is not missed
      const slot = slotOf(sender.id, view)
      const userId = deps.account()
      const workspace = current()
      if (userId === null || !workspace) return { code: 'mind_turn_over' }
      return targetFor(userId, workspace, slot, view)
    },

    fileMoved(from, to) {
      deps.store.fileMoved(from, to)
      const old = mindFileKey(from)
      for (const slot of slots.values()) {
        if (slot.path === null) continue
        const key = mindFileKey(slot.path)
        if (key === old) slot.path = to
        else if (key.startsWith(old + sep)) slot.path = to + slot.path.slice(from.length)
      }
    },

    savedAs(sender, to, viewStays = false) {
      const view = deps.view(sender)
      if (!view) return
      const from = view.filePath && !DRAFT.test(view.filePath) ? view.filePath : null
      if (from !== null && mindFileKey(from) === mindFileKey(to)) return
      deps.store.fileCopied(from, to)
      const slot = slots.get(sender.id)
      if (from === null || viewStays || !slot?.path) return
      if (mindFileKey(slot.path) === mindFileKey(from)) slot.path = to
    },

    uploaded(userId, path, documentId) {
      if (!ID.test(documentId)) return
      // a view may have saved the file since its panel last asked
      for (const id of slots.keys()) {
        const view = deps.view({ id })
        if (view) slotOf(id, view)
      }
      const key = mindFileKey(path)
      // a workbook not saved yet goes up from its temporary file: its chat is only in the slot
      for (const slot of slots.values()) {
        if (!slot.draft || mindFileKey(slot.draft) !== key) continue
        for (const [who, conversationId] of slot.unsaved) {
          const [owner, workspaceId] = who.split('\n') as [string, string]
          if (owner !== userId) continue
          deps.store.set(owner, workspaceId, key, conversationId)
          // it goes with the document: the next save of this tab must not carry it again
          slot.unsaved.delete(who)
        }
      }
      deps.store.uploaded(userId, key, documentId, deps.chosen().workspaceId ?? undefined)
    },

    async moveInto(documentId, holds) {
      const userId = deps.account()
      if (userId === null || !ID.test(documentId)) return
      const conversationId = deps.store.moveOf(userId, documentId)
      if (!conversationId) return
      const answer = await deps.wire.send({
        method: 'POST',
        route: `/documents/${documentId}/mind/place`,
        // the panel that opens next takes the place over with its own key
        body: JSON.stringify({
          action: 'take',
          conversation_id: conversationId,
          place_key: randomUUID(),
        }),
        holds,
      })
      // 404: another organization, or the chat is gone. Anything else is tried at the next open
      if (answer.ok && ((answer.status >= 200 && answer.status < 300) || answer.status === 404)) {
        deps.store.settle(userId, documentId)
      }
    },
  }
}
