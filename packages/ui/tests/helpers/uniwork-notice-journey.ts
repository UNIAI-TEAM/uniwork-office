// What a person does with one editor's panel, and what the Mind notice says at each step: a blank
// file, save, open another, save into UniWork, change organization, change account. Each app's test
// mounts its real panel; the words and the confirmation are checked here for all of them.
import { act } from 'react'
import { expect } from 'vitest'
import { setUniworkAiAvailable } from '@genoffice/ai-provider'
import { ack, aiUniworkText, clearUniworkAcks, type UniworkDisclosureVariant } from '@genoffice/ui'

interface Status {
  state: 'ready'
  signedIn: boolean
  accountId: string
  orgId: string
  orgName: string
}

/** the shell as one panel sees it: the signed-in identity, and whether the open file is UniWork's */
export function noticeWorld() {
  let bound = false
  /** the organization of the open UniWork document, as the shell names it */
  let documentOrg = { orgId: 'org-1', orgName: 'Org One' }
  let status: Status = {
    state: 'ready',
    signedIn: true,
    accountId: 'acct-1',
    orgId: 'org-1',
    orgName: 'Org One',
  }
  const statusListeners = new Set<(next: Status) => void>()
  const pings = new Set<(path: string) => void>()
  /** the pulls not answered yet, each with what was true when it was asked; `null`: answered at once */
  let heldPulls: Array<() => void> | null = null
  setUniworkAiAvailable(true)
  ;(window as unknown as { uniworkCloudStatus: unknown }).uniworkCloudStatus = {
    get: () => {
      const asked = status
      return heldPulls
        ? new Promise<Status>((resolve) => heldPulls!.push(() => resolve(asked)))
        : Promise.resolve(asked)
    },
    onChange: (handler: (next: Status) => void) => {
      statusListeners.add(handler)
      return () => statusListeners.delete(handler)
    },
  }
  const members: Record<string, unknown> = {
    capabilities: {},
    uniworkState: async () => ({ bound, readOnly: false, ...(bound ? documentOrg : {}) }),
    onUniworkStateChanged: (cb: (path: string) => void) => {
      pings.add(cb)
      return () => pings.delete(cb)
    },
  }
  return {
    /** the editor's preload: the two members above, every other one a no-op */
    preload: (extra: Record<string, unknown> = {}): never =>
      new Proxy(
        { ...members, ...extra },
        {
          get(target: Record<string, unknown>, prop: string) {
            if (!(prop in target))
              target[prop] = /^on[A-Z]/.test(prop) ? () => () => {} : async () => undefined
            return target[prop]
          },
        },
      ) as never,
    holdStatus() {
      heldPulls = []
    },
    answerStatus() {
      const pulls = heldPulls ?? []
      heldPulls = null
      pulls.forEach((answer) => answer())
    },
    setBound(next: boolean, org = { orgId: 'org-1', orgName: 'Org One' }) {
      bound = next
      documentOrg = org
    },
    ping(path: string) {
      pings.forEach((cb) => cb(path))
    },
    signIn(accountId: string, orgId: string) {
      status = { ...status, accountId, orgId }
      statusListeners.forEach((handler) => handler(status))
    },
    dispose() {
      delete (window as unknown as { uniworkCloudStatus?: unknown }).uniworkCloudStatus
      setUniworkAiAvailable(false)
      clearUniworkAcks()
    },
  }
}

const LANGS = ['en', 'vi', 'zh'] as const

/** the card or the short line says "on your computer" exactly when it carries the local sentence */
function wordsOf(element: Element | null): UniworkDisclosureVariant | null {
  if (!element) return null
  const text = element.textContent ?? ''
  return LANGS.some((lang) => text.includes(aiUniworkText(lang, 'aiUniworkLocalFileRestart')))
    ? 'local'
    : 'document'
}

function seen(container: HTMLElement) {
  return {
    card: wordsOf(container.querySelector('.ai-uniwork-disclosure')),
    line: wordsOf(container.querySelector('.ai-uniwork-disclosure-short')),
  }
}

const settle = async (): Promise<void> => {
  for (let i = 0; i < 4; i++) await act(async () => {})
}

export async function noticeJourney(
  world: ReturnType<typeof noticeWorld>,
  container: HTMLElement,
  /** renders the panel on this file; null is a blank one with no file yet */
  show: (path: string | null) => void,
): Promise<void> {
  const open = async (path: string | null): Promise<void> => {
    act(() => show(path))
    await settle()
  }
  const confirm = async (): Promise<void> => {
    await act(async () => {
      container.querySelector<HTMLButtonElement>('.ai-uniwork-disclosure-ack')!.click()
    })
  }

  // a slow first pull for a person who has confirmed, and another one pushed before it answers
  ack({ account: 'acct-1', org: 'org-1' })
  world.holdStatus()
  await open(null)
  act(() => world.signIn('acct-2', 'org-2'))
  await settle()
  await act(async () => world.answerStatus())
  await settle()
  expect(seen(container), 'the late answer is dropped').toEqual({ card: 'local', line: null })
  act(() => clearUniworkAcks())
  act(() => world.signIn('acct-1', 'org-1'))
  await settle()

  expect(seen(container), 'blank: the card').toEqual({ card: 'local', line: null })
  await confirm()
  expect(seen(container), 'confirmed: the sentence stays').toEqual({ card: null, line: 'local' })

  await open('/home/a.file')
  expect(seen(container), 'saved on the computer').toEqual({ card: null, line: 'local' })

  await open('/home/b.file')
  expect(seen(container), 'another file').toEqual({ card: null, line: 'local' })

  world.setBound(true)
  await open('/uniwork/b.file')
  act(() => world.ping('/uniwork/b.file'))
  await settle()
  expect(seen(container), 'saved into UniWork: new words, no card').toEqual({
    card: null,
    line: 'document',
  })

  act(() => world.signIn('acct-1', 'org-2'))
  await settle()
  expect(seen(container), 'another organization selected: the document keeps its own').toEqual({
    card: null,
    line: 'document',
  })

  world.setBound(true, { orgId: 'org-3', orgName: 'Org Three' })
  await open('/uniwork/c.file')
  expect(seen(container), 'a document of another organization').toEqual({
    card: 'document',
    line: null,
  })
  expect(container.querySelector('.ai-uniwork-disclosure')!.textContent).toContain('Org Three')
  await confirm()

  act(() => world.signIn('acct-2', 'org-2'))
  await settle()
  expect(seen(container), 'another account').toEqual({ card: 'document', line: null })

  act(() => world.signIn('acct-1', 'org-1'))
  await settle()
  expect(seen(container), 'the first person again').toEqual({ card: null, line: 'document' })

  world.setBound(false)
  await open('/home/c.file')
  expect(seen(container), 'a file on the computer again').toEqual({ card: null, line: 'local' })
}

/** the short sentence is on screen: one that sits in a hidden composer does not count */
export function noticeLineInView(container: HTMLElement): boolean {
  return [...container.querySelectorAll('.ai-uniwork-disclosure-short')].some(
    (line) => !line.closest('[style*="display: none"]'),
  )
}
