import { dirname } from 'node:path'
import type { IpcMain } from 'electron'
import type { DeploymentProfile } from '../uniwork-auth/deployment'
import {
  createUniworkDocsClient,
  createUniworkSend,
  METADATA_TIMEOUT_MS,
  type UniworkDocsClientOptions,
} from '../uniwork-docs/client'
import { UniworkDocError } from '../uniwork-docs/errors'
import { createAskUniClient } from './client'
import { createAskUniDocService, registerAskUniDocIpc, type AskUniDocBinding } from './doc-service'
import { askUniFakeEnabled, createFakeAskUni } from './fake'
import { createAskUniOpener, registerAskUniOpenIpc, type AskUniOpenDeps } from './open-citation'
import { createAskUniLookupClient, type AskUniLookupClient } from './lookup-client'
import { createMindDocumentWire } from './mind-document-client'
import { createMindDocumentService, registerMindDocumentIpc } from './mind-document-service'
import { documentMindTarget, mindServerRefusal, type MindDocBinding } from './mind-document-target'
import { createMindLocalStore } from './mind-local-store'
import { createMindLocal, type MindLocal, type MindLocalView } from './mind-local-target'
import { createAskUniProposalClient, type AskUniProposalClient } from './proposal-client'
import { createAskUniProposalService, registerAskUniProposalIpc } from './proposal-service'
import { createAskUniRestClient, type AskUniRestClient } from './rest-client'
import { createFakeAskUniRest, createFakeAskUniStore } from './rest-fake'
import { createAskUniRestService, registerAskUniRestIpc } from './rest-service'
import { createAskUniService, registerAskUniIpc, type AskUniService } from './service'
import { createAskUniStreamClient, type AskUniStreamClient } from './stream-client'
import { askUniFakeStreamFlag, createFakeAskUniStream } from './stream-fake'
import {
  createAskUniFlags,
  createAskUniStreamService,
  registerAskUniStreamIpc,
  type AskUniFlagsReader,
} from './stream-service'

export interface UniworkAskUniWiring {
  /** told the flag reader once it exists: a UniWork page asks it before offering Mind */
  onFlags?(flags: AskUniFlagsReader): void
  profile(): DeploymentProfile | null
  /** the auth module's authorizedRequest */
  authorized<T>(call: (token: string) => Promise<T>): Promise<T>
  isSignedIn(): boolean
  /** account + selected org, so a switch drops the cached workspace list */
  scopeKey(): string | null
  selectedOrgId(): string | null
  /** the workspace the Home doclist last picked (workbench store) */
  activeWorkspaceId(): string | null
  packaged: boolean
  env: NodeJS.ProcessEnv
  /** the docs service's open-by-id, the one path every UniWork document opens through */
  openDocument: AskUniOpenDeps['openDocument']
  /** shell.openExternal; the opener hands it only URLs on the deployment's web origin */
  openExternal(url: string): Promise<void>
  /**
   * UNI-2076 S7b, the editor panels (`uniwork:askuni-doc:*`): the path an
   * editor webContents shows and that path's binding (who may call is the
   * UNI-2073 guard's `editor` policy). Absent = every editor is a local file.
   */
  editorPath?(sender: { id: number }): string | null
  docBinding?(path: string): AskUniDocBinding
  /** UNI-3062, the document Mind of the editors: the same binding with the document's org */
  mindBinding?(path: string): MindDocBinding
  /** deployment + account, whatever org is selected; absent = signed out for Mind */
  accountKey?(): string | null
  /** UNI-3062, Mind on a local file: what an editor view shows, saved or not */
  editorView?(sender: { id: number }): MindLocalView | null
  /** where this computer keeps which chat each local file holds; absent = no Mind on local files */
  mindLocalFile?(): string
  /** more folders whose names must not reach Mind */
  mindFolders?(): readonly string[]
  /** told the local files' side once it exists: renames and uploads are reported to it */
  onMindLocal?(local: Pick<MindLocal, 'fileMoved' | 'savedAs' | 'uploaded'>): void
  /** test seam: the streaming fake's tick (default 80 ms) */
  fakeStreamDelayMs?: number
}

/**
 * `GET /api/v1/config` for the selected org: the Mind's one public flag, `ask_uni_agent`
 * (ADR 0114). Published and not true is Mind off. A server that does not publish it still names
 * the old `ask_uni_stream`, which only picks the pane.
 */
async function readMindFlag(
  options: UniworkDocsClientOptions,
  orgId: string | null,
): Promise<boolean | 'off'> {
  const query = new URLSearchParams()
  if (orgId) query.set('organization_id', orgId)
  return createUniworkSend(options)({
    method: 'GET',
    route: '/config',
    query,
    timeoutMs: METADATA_TIMEOUT_MS,
    read: async (response) => {
      const body = (await response.json()) as { flags?: Record<string, unknown> } | null
      const flags = body?.flags
      if (flags?.ask_uni_agent === undefined) return flags?.ask_uni_stream === true
      return flags.ask_uni_agent === true ? true : 'off'
    },
  })
}

/**
 * `uniwork:askuni-doc:mind-*`: the editors' Mind, on the device session. A bound file has its
 * document's; any other has the one of the workspace chosen in the app (`mind-local-target.ts`).
 */
function documentMind(wiring: UniworkAskUniWiring, askUni: Pick<AskUniService, 'context'>) {
  const wire = createMindDocumentWire(() => {
    const profile = wiring.profile()
    return profile
      ? {
          apiOrigin: profile.apiOrigin,
          authorized: (call) => wiring.authorized(call),
          isSignedIn: () => wiring.isSignedIn(),
        }
      : null
  })
  const account = (): string | null => wiring.accountKey?.() ?? null
  const { mindLocalFile } = wiring
  const local = mindLocalFile
    ? createMindLocal({
        account,
        chosen: () => ({
          orgId: wiring.selectedOrgId(),
          workspaceId: wiring.activeWorkspaceId(),
        }),
        workspaces: async () => (await askUni.context()).workspaces,
        view: (sender) => wiring.editorView?.(sender) ?? null,
        store: createMindLocalStore(mindLocalFile),
        wire,
        folders: () => [dirname(mindLocalFile()), ...(wiring.mindFolders?.() ?? [])],
      })
    : null
  if (local) wiring.onMindLocal?.(local)
  const bound = (sender: { id: number }): MindDocBinding => {
    const path = wiring.editorPath?.(sender) ?? null
    return path ? (wiring.mindBinding?.(path) ?? null) : null
  }
  return createMindDocumentService({
    isSignedIn: () => wiring.isSignedIn() && wiring.profile() !== null,
    account,
    prepare: async (sender) => (local && bound(sender) === null ? local.prepare(sender) : null),
    target(sender) {
      const binding = bound(sender)
      if (binding === null) return local ? local.target(sender) : { code: 'local_file' }
      if (binding === 'hidden') return { code: 'forbidden' }
      const asked = account()
      const holds = (): boolean => account() === asked
      return documentMindTarget(binding, async () => {
        const refused = await mindServerRefusal(wire, binding.orgId, holds)
        // the file was uploaded here: its chat comes along before the panel opens
        if (refused === null) await local?.moveInto(binding.documentId, holds)
        return refused
      })
    },
    wire,
  })
}

/**
 * Registers `uniwork:askuni:*`. `ipcMain` is the UNI-2073 guarded object (index.ts hands
 * createUniworkDocs `guardedIpc`): the shell channels carry policy `shell`, the editor family
 * `editor`, so no handler checks its sender itself. The workspaces come from the same
 * `GET /orgs/{org}/workspaces` the Home doclist reads, the current one from
 * the workbench key the doclist writes; a citation opens through `uniwork:askuni:open-citation`
 * (the docs open-by-id for a document, the web origin for the rest); UNIWORK_ASKUNI_FAKE=1 (never in a
 * packaged build) swaps both and the answers for canned ones. UNI-2076 adds the v2 stream
 * (`uniwork:askuni:stream*`), its flag and the conversation REST + picker lookups.
 * S7b adds the editor family `uniwork:askuni-doc:*` (doc-service.ts).
 */
export function registerUniworkAskUni(
  ipcMain: IpcMain,
  wiring: UniworkAskUniWiring,
): AskUniService {
  let service: AskUniService
  let streamClient: AskUniStreamClient
  let flags: AskUniFlagsReader
  let isSignedIn: () => boolean
  let scopeKey: () => string | null
  let rest: AskUniRestClient
  let lookup: AskUniLookupClient
  // none in fake mode: the fake answers propose nothing
  let proposals: AskUniProposalClient | null = null
  if (askUniFakeEnabled(wiring.env, wiring.packaged)) {
    const fake = createFakeAskUni()
    // one store: a fake streamed answer shows up in the fake history
    const store = createFakeAskUniStore()
    ;({ rest, lookup } = createFakeAskUniRest(store))
    isSignedIn = () => true
    scopeKey = () => 'fake'
    service = createAskUniService({
      isSignedIn,
      scopeKey,
      listWorkspaces: async () => (await fake.context()).workspaces,
      activeWorkspaceId: () => null,
      client: fake.client,
    })
    streamClient = createFakeAskUniStream({
      store,
      ...(wiring.fakeStreamDelayMs !== undefined ? { delayMs: wiring.fakeStreamDelayMs } : {}),
    })
    const on = askUniFakeStreamFlag(wiring.env)
    flags = { flags: async () => ({ streamEnabled: on }) }
  } else {
    // one client per call: the profile (origin) can change with a sign-in
    const options = (): UniworkDocsClientOptions | null => {
      const profile = wiring.profile()
      return profile
        ? {
            apiOrigin: profile.apiOrigin,
            authorized: (call) => wiring.authorized(call),
            isSignedIn: () => wiring.isSignedIn(),
          }
        : null
    }
    isSignedIn = () => wiring.isSignedIn() && options() !== null
    scopeKey = wiring.scopeKey
    service = createAskUniService({
      isSignedIn,
      scopeKey,
      async listWorkspaces() {
        const opts = options()
        const orgId = wiring.selectedOrgId()
        if (!opts || !orgId) return []
        const rows = await createUniworkDocsClient(opts).listWorkspaces(orgId)
        return rows.map((w) => ({ id: w.id, name: w.name }))
      },
      activeWorkspaceId: wiring.activeWorkspaceId,
      client: {
        ask: (req) => {
          const opts = options()
          return opts
            ? createAskUniClient(opts).ask(req)
            : Promise.resolve({ ok: false as const, code: 'signed_out' as const })
        },
      },
    })
    streamClient = {
      // async: a synchronous throw (an unusable apiOrigin) becomes the run's one error terminal
      stream: async (req, streamOpts) => {
        const opts = options()
        return opts
          ? createAskUniStreamClient(opts).stream(req, streamOpts)
          : Promise.resolve({ type: 'error' as const, code: 'signed_out' as const })
      },
      stop: async (workspaceId, runId) => {
        const opts = options()
        return opts ? createAskUniStreamClient(opts).stop(workspaceId, runId) : false
      },
    }
    flags = createAskUniFlags({
      isSignedIn,
      scopeKey,
      read: async () => {
        const opts = options()
        return opts ? readMindFlag(opts, wiring.selectedOrgId()) : false
      },
    })
    // the service checks the sign-in first; a profile lost on the way is signed_out
    const signedOut = { ok: false as const, error: 'signed_out' as const }
    const via =
      <A extends unknown[], R>(
        call: (client: AskUniRestClient, ...args: A) => Promise<R>,
      ): ((...args: A) => Promise<R | typeof signedOut>) =>
      async (...args) => {
        const opts = options()
        return opts ? call(createAskUniRestClient(opts), ...args) : signedOut
      }
    rest = {
      capabilities: via((c, ws: string) => c.capabilities(ws)),
      conversations: via((c, ws: string) => c.conversations(ws)),
      messages: via((c, cid: string) => c.messages(cid)),
      rename: via((c, cid: string, title: string) => c.rename(cid, title)),
      remove: via((c, cid: string) => c.remove(cid)),
      feedbackSet: via((c, req: Parameters<AskUniRestClient['feedbackSet']>[0]) =>
        c.feedbackSet(req),
      ),
      feedbackClear: via((c, cid: string, mid: string) => c.feedbackClear(cid, mid)),
    }
    lookup = {
      lookup: async (req) => {
        const opts = options()
        return opts ? createAskUniLookupClient(opts).lookup(req) : signedOut
      },
    }
    const proposalClient = (): AskUniProposalClient => {
      const opts = options()
      if (!opts) throw new UniworkDocError('not_signed_in')
      return createAskUniProposalClient(opts)
    }
    proposals = {
      command: async (id, command) => proposalClient().command(id, command),
      applyMany: async (cid, mid, ids) => proposalClient().applyMany(cid, mid, ids),
      rows: async (cid, mid) => proposalClient().rows(cid, mid),
      setMode: async (mode) => proposalClient().setMode(mode),
    }
  }
  if (proposals) {
    registerAskUniProposalIpc(
      ipcMain,
      createAskUniProposalService({ isSignedIn, scopeKey, client: proposals }),
    )
  }
  registerAskUniIpc(ipcMain, service)
  wiring.onFlags?.(flags)
  registerAskUniStreamIpc(ipcMain, {
    stream: createAskUniStreamService({
      isSignedIn,
      scopeKey,
      checkWorkspace: (id) => service.checkWorkspace(id),
      client: streamClient,
    }),
    flags,
  })
  const restService = createAskUniRestService({
    isSignedIn,
    checkWorkspace: (id) => service.checkWorkspace(id),
    rest,
    lookup,
  })
  registerAskUniRestIpc(ipcMain, { rest: restService })
  // the editor family: workspace and focus come from the editor's bound path
  registerAskUniDocIpc(ipcMain, {
    doc: createAskUniDocService({
      isSignedIn,
      scopeKey,
      shownPath: (sender) => wiring.editorPath?.(sender) ?? null,
      binding: (path) => wiring.docBinding?.(path) ?? null,
      client: streamClient,
      rest: restService,
      flags,
    }),
  })
  registerMindDocumentIpc(ipcMain, { mind: documentMind(wiring, service) })
  registerAskUniOpenIpc(
    ipcMain,
    createAskUniOpener({
      isSignedIn: () => wiring.isSignedIn(),
      profile: () => wiring.profile(),
      openDocument: (id) => wiring.openDocument(id),
      openExternal: (url) => wiring.openExternal(url),
    }),
  )
  return service
}
