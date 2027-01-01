// A question handed to an editor (the Mind page, a web host's job) while the Mind notice does not
// know yet who is asking or whether the file is UniWork's. Each app mounts the component that owns
// the preset (App, ExcelShell) with its real send path; what may happen to the question is the same.
import { act } from 'react'
import { expect, it, vi } from 'vitest'
import { setUniworkAiAvailable } from '@genoffice/ai-provider'
import { ack, clearUniworkAcks } from '@genoffice/ui'

interface Status {
  state: 'ready'
  signedIn: boolean
  accountId: string | null
  orgId: string | null
  orgName: string
}

/** the shell, whose answer about the open file comes when the test says so */
export function heldWorld() {
  let status: Status = {
    state: 'ready',
    signedIn: true,
    accountId: 'acct-1',
    orgId: 'org-1',
    orgName: 'Org One',
  }
  const statusListeners = new Set<(next: Status) => void>()
  let reads: Array<() => void> | null = []
  /** what a panel reads between Send and the run, held while not null */
  let beforeRun: Array<() => void> | null = null
  setUniworkAiAvailable(true)
  const push = async (next: Partial<Status>) => {
    status = { ...status, ...next }
    await act(async () => statusListeners.forEach((handler) => handler(status)))
    await heldSettle()
  }
  ;(window as unknown as { uniworkCloudStatus: unknown }).uniworkCloudStatus = {
    get: async () => status,
    onChange: (handler: (next: Status) => void) => {
      statusListeners.add(handler)
      return () => statusListeners.delete(handler)
    },
  }
  return {
    /** the preload's `uniworkState`: held until `answer` */
    uniworkState: (): Promise<{ bound: boolean; readOnly: boolean }> => {
      const state = { bound: false, readOnly: false }
      return reads
        ? new Promise((resolve) => reads!.push(() => resolve(state)))
        : Promise.resolve(state)
    },
    /** every read is answered from here on */
    async answer() {
      const waiting = reads ?? []
      reads = null
      await act(async () => waiting.forEach((read) => read()))
      await heldSettle()
    },
    holdRun() {
      beforeRun = []
    },
    /** an app's test answers one of its pre-run reads through this */
    preRun<T>(value: T): Promise<T> {
      return beforeRun
        ? new Promise<T>((resolve) => beforeRun!.push(() => resolve(value)))
        : Promise.resolve(value)
    },
    async releaseRun() {
      const waiting = beforeRun ?? []
      beforeRun = null
      await act(async () => waiting.forEach((read) => read()))
      await heldSettle()
    },
    organization: (orgId: string) => push({ orgId }),
    /** the shell cannot name the signed-in person for a moment, then can again */
    identityUnread: () => push({ accountId: null, orgId: null }),
    identityRead: () => push({ accountId: 'acct-1', orgId: 'org-1' }),
    /** another account signs in, with no time passing */
    switchAccount() {
      status = { ...status, accountId: 'acct-2' }
      act(() => statusListeners.forEach((handler) => handler(status)))
    },
    signOut: () => push({ signedIn: false, accountId: null, orgId: null }),
    /** the person has confirmed in both organizations */
    confirm() {
      act(() => {
        ack({ account: 'acct-1', org: 'org-1' })
        ack({ account: 'acct-1', org: 'org-2' })
      })
    },
    dispose() {
      delete (window as unknown as { uniworkCloudStatus?: unknown }).uniworkCloudStatus
      setUniworkAiAvailable(false)
      clearUniworkAcks()
    },
  }
}

/** long enough for a panel that takes a question after a moment (Sheets) */
export async function heldSettle(ms = 60): Promise<void> {
  for (let i = 0; i < 6; i++) await act(async () => new Promise((r) => setTimeout(r, ms)))
}

/** one editor, mounted on the document `A` */
export interface HeldEditor {
  /** hands a question over, as the shell does */
  fire(text: string): Promise<void>
  /** two in one go: the panel sees neither before both are there */
  fireTogether(first: string, second: string): Promise<void>
  /** the window shows another document, `B` */
  openOther(): Promise<void>
  /** what the agent was asked to run, in order */
  runs(): string[]
  /** what is in Mind's box */
  box(): string
  type(text: string): Promise<void>
  unmount(): void
}

export function heldQuestionScenarios(
  mount: (world: ReturnType<typeof heldWorld>) => Promise<HeldEditor>,
  /** false for an editor whose run starts outside what its test mounts */
  { startsRuns = true }: { startsRuns?: boolean } = {},
): void {
  const on = async (
    scenario: (editor: HeldEditor, world: ReturnType<typeof heldWorld>) => Promise<void>,
    confirmed = true,
  ) => {
    const world = heldWorld()
    if (confirmed) world.confirm()
    const editor = await mount(world)
    try {
      await scenario(editor, world)
    } finally {
      editor.unmount()
      world.dispose()
    }
  }
  const nothingHappens = (editor: HeldEditor) => {
    expect(editor.runs(), 'nothing is sent').toEqual([])
    expect(editor.box(), 'nothing is put in the box').toBe('')
  }

  it('runs once, when everything is known and confirmed', () =>
    on(async (editor, world) => {
      await editor.fire('question one')
      expect(editor.runs()).toEqual([])
      await world.answer()
      expect(editor.runs()).toEqual(['question one'])
      expect(editor.box()).toBe('')
    }))

  it('never runs on another file, and is not put into its box', () =>
    on(async (editor, world) => {
      await editor.fire('question one')
      await editor.openOther()
      await world.answer()
      nothingHappens(editor)
    }))

  it('goes for good when the organization changes meanwhile', () =>
    on(async (editor, world) => {
      await editor.fire('question one')
      await world.organization('org-2')
      await world.answer()
      nothingHappens(editor)
    }))

  it('goes for good when the person signs out meanwhile', () =>
    on(async (editor, world) => {
      await editor.fire('question one')
      await world.signOut()
      await world.answer()
      nothingHappens(editor)
    }))

  it.runIf(startsRuns)(
    'does not start when the organization changes between Send and the run',
    () =>
      on(async (editor, world) => {
        await world.answer()
        world.holdRun()
        await editor.fire('question one')
        expect(editor.runs()).toEqual([])
        await world.organization('org-2')
        await world.releaseRun()
        expect(editor.runs()).toEqual([])
        expect(editor.box()).toBe('question one')
      }),
  )

  it.runIf(startsRuns)('starts after a slow read when nothing changed', () =>
    on(async (editor, world) => {
      await world.answer()
      world.holdRun()
      await editor.fire('question one')
      await world.releaseRun()
      expect(editor.runs()).toEqual(['question one'])
      expect(editor.box()).toBe('')
    }),
  )

  it('keeps two in order: the first runs, the second waits in the box', () =>
    on(async (editor, world) => {
      await editor.fire('question one')
      await editor.fire('question two')
      await world.answer()
      expect(editor.runs()).toEqual(['question one'])
      expect(editor.box()).toBe('question two')
    }))

  it('keeps two that arrive together, before the panel sees either', () =>
    on(async (editor, world) => {
      await world.answer()
      await editor.fireTogether('question one', 'question two')
      expect(editor.runs()).toEqual(['question one'])
      expect(editor.box()).toBe('question two')
    }))

  it.runIf(startsRuns)('goes for good when New chat empties the conversation', () =>
    on(async (editor, world) => {
      await world.answer()
      await editor.fire('question one')
      await world.identityUnread()
      await editor.fire('question two')
      await pressNewChat()
      await world.identityRead()
      expect(editor.runs()).toEqual(['question one'])
      expect(editor.box()).toBe('')
    }),
  )

  it('goes below a draft when it ends in the box', () =>
    on(async (editor, world) => {
      await editor.fire('question one')
      await editor.type('my draft')
      await world.answer()
      expect(editor.runs()).toEqual([])
      expect(editor.box()).toBe('my draft\n\nquestion one')
    }, false))
}

async function pressNewChat(): Promise<void> {
  const button = [...document.querySelectorAll<HTMLButtonElement>('button[aria-label]')].find(
    (found) =>
      /new (chat|conversation)|新对话/i.test(found.ariaLabel ?? found.getAttribute('aria-label')!),
  )
  expect(button, 'there is a conversation to leave').toBeDefined()
  await act(async () => button!.click())
  await heldSettle()
}

/** types into a React-controlled textarea */
export async function typeInto(input: HTMLTextAreaElement, text: string): Promise<void> {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
  await act(async () => {
    setter.call(input, text)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

/** the window's clock moves by hand (fake timers); real ticks let bytes be read */
export async function clockStep(ms = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
    await new Promise((resolve) => setImmediate(resolve))
  })
}

/** steps with no time passing until the window shows it */
export async function untilShown(shown: () => boolean): Promise<void> {
  for (let i = 0; i < 2000 && !shown(); i++) await clockStep()
  expect(shown(), 'the window shows the document').toBe(true)
}

/** an answer the test gives when it says so */
export function held<T>(): { promise: Promise<T>; give: (value: T) => void } {
  let give!: (value: T) => void
  const promise = new Promise<T>((resolve) => (give = resolve))
  return { promise, give }
}

/** one editor as it boots, with the question the shell queued for its window */
export interface StartingEditor {
  /** consumeAiPreset answers */
  answerStart(text: string): Promise<void>
  /** the document the window was opened for arrives */
  load(): Promise<void>
  /** the window shows another document, B */
  openOther(): Promise<void>
  runs(): string[]
  box(): string
  unmount(): void
}

export function startQuestionScenarios(
  mount: (world: ReturnType<typeof heldWorld>) => Promise<StartingEditor>,
  /** false for an editor that takes the question the moment its document is there */
  { waitsBeforeTaking = true }: { waitsBeforeTaking?: boolean } = {},
): void {
  const on = async (
    scenario: (editor: StartingEditor, world: ReturnType<typeof heldWorld>) => Promise<void>,
  ) => {
    const world = heldWorld()
    world.confirm()
    await world.answer()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    let editor: StartingEditor | null = null
    try {
      editor = await mount(world)
      await scenario(editor, world)
    } finally {
      editor?.unmount()
      vi.useRealTimers()
      world.dispose()
    }
  }
  const dropped = async (editor: StartingEditor) => {
    await clockStep(1000)
    expect(editor.runs(), 'nothing is sent').toEqual([])
    expect(editor.box(), 'nothing is put in the box').toBe('')
  }

  it('the question of the start runs once, on the document the window was opened for', () =>
    on(async (editor) => {
      await editor.answerStart('start job')
      await editor.load()
      await clockStep(1000)
      expect(editor.runs()).toEqual(['start job'])
      expect(editor.box()).toBe('')
    }))

  it.runIf(waitsBeforeTaking)('is dropped when the file changes before it is taken', () =>
    on(async (editor) => {
      await editor.answerStart('start job')
      await editor.load()
      await clockStep(20)
      await editor.openOther()
      await dropped(editor)
    }),
  )

  it.runIf(waitsBeforeTaking)('is dropped when another account signs in before it is taken', () =>
    on(async (editor, world) => {
      await editor.answerStart('start job')
      await editor.load()
      await clockStep(20)
      world.switchAccount()
      await dropped(editor)
    }),
  )

  it('is dropped when the file changes while the window still loads', () =>
    on(async (editor) => {
      await editor.answerStart('start job')
      await editor.openOther()
      await editor.load()
      await dropped(editor)
    }))

  it('is dropped when another account signs in while the window still loads', () =>
    on(async (editor, world) => {
      await editor.answerStart('start job')
      world.switchAccount()
      await editor.load()
      await dropped(editor)
    }))
}
