// A question handed to an editor (the Mind page, a web host's job) while the Mind notice does not
// know yet who is asking or whether the file is UniWork's. Each app mounts the component that owns
// the preset (App, ExcelShell) with its real send path; what may happen to the question is the same.
import { act } from 'react'
import { expect, it, vi } from 'vitest'
import { setUniworkAiAvailable } from '@genoffice/ai-provider'
import { ack, clearUniworkAcks } from '@genoffice/ui'
import { agentFiles, agentHistory, finishAgentRun } from './fake-agent-loop'

interface Status {
  state: 'ready' | 'signed-out'
  signedIn: boolean
  accountId: string | null
  orgId: string | null
  orgName: string
}

interface SavedMessage {
  role: 'user' | 'assistant'
  text: string
  attachments?: object[]
  askedFor?: { account: string; org: string }
  /** the file whose chat it is in */
  file?: string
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
  let beforeRun: Array<(error?: Error) => void> | null = null
  const preRun = <T>(value: T): Promise<T> =>
    beforeRun
      ? new Promise<T>((resolve, reject) =>
          beforeRun!.push((error) => (error ? reject(error) : resolve(value))),
        )
      : Promise.resolve(value)
  let nextFile = 'a.png'
  /** the chat the shell saved for the file, shared by every panel mounted in this world */
  const saved: SavedMessage[] = []
  const files: string[] = []
  const store = {
    resolveChat: async ({ filePath }: { filePath?: string | null }) => {
      files.push(filePath ?? 'c')
      return { projectId: 'p', chatId: filePath ?? 'c' }
    },
    rebindChat: async () => ({ projectId: 'p', chatId: 'c' }),
    appendChat: async ({ projectId: _p, chatId: file, ...message }: Record<string, unknown>) => {
      saved.push({ ...message, file } as unknown as SavedMessage)
    },
    loadChat: async () => saved.map((message) => ({ ...message })),
  }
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
    preRun,
    async releaseRun(error?: Error) {
      const waiting = beforeRun ?? []
      beforeRun = null
      await act(async () => waiting.forEach((read) => read(error)))
      await heldSettle()
    },
    /** the preload's answers about attached files; the picture is read before the run */
    files: {
      pickAttachments: async () => ({
        accepted: [{ name: nextFile, path: `/in/${nextFile}`, ext: 'png', sizeBytes: 1 }],
        rejected: [],
      }),
      readAttachmentImage: () => preRun({ ok: true, base64: 'AA==', mime: 'image/png' }),
    },
    /** the file the next pick answers with */
    nextFile: (name: string) => (nextFile = name),
    /** what the shell has saved of the chat; asking for it turns saving on */
    savedChat: () => {
      ;(window as unknown as { projectApi: unknown }).projectApi = store
      return saved
    },
    /** the files whose chats were asked for, in order */
    chatFiles: () => files,
    organization: (orgId: string) => push({ orgId }),
    /** the shell cannot name the signed-in person for a moment, then can again */
    identityUnread: () => push({ accountId: null, orgId: null }),
    identityRead: () => push({ accountId: 'acct-1', orgId: 'org-1' }),
    /** the shell tells it, and `then` happens before any panel is drawn again */
    async inOneStep(next: 'signed out' | 'another organization', then: () => void) {
      status =
        next === 'signed out'
          ? { ...status, state: 'signed-out', signedIn: false, accountId: null, orgId: null }
          : { ...status, orgId: 'org-2' }
      await act(async () => {
        statusListeners.forEach((handler) => handler(status))
        then()
      })
      await heldSettle()
    },
    /** signed out, or the organizations cannot be read, or one is still to be chosen */
    signOut: () => push({ state: 'signed-out', signedIn: false, accountId: null, orgId: null }),
    signIn: (accountId = 'acct-1', orgId = 'org-1') =>
      push({ state: 'ready', signedIn: true, accountId, orgId }),
    /** another account signs in, with no time passing */
    switchAccount() {
      status = { ...status, accountId: 'acct-2' }
      act(() => statusListeners.forEach((handler) => handler(status)))
    },
    /** the person has confirmed in these organizations */
    confirm(...orgs: string[]) {
      act(() => {
        for (const org of orgs.length > 0 ? orgs : ['org-1', 'org-2'])
          ack({ account: 'acct-1', org })
      })
    },
    dispose() {
      delete (window as unknown as { uniworkCloudStatus?: unknown }).uniworkCloudStatus
      delete (window as unknown as { projectApi?: unknown }).projectApi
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
  {
    startsRuns = true,
    attaches = false,
    regenerates = false,
    restoresFiles = false,
    startCanFail = false,
    stopGivesBack = true,
  }: {
    startsRuns?: boolean
    /** the editor takes files, and its test answers with `world.files` */
    attaches?: boolean
    /** an answer has its Regenerate */
    regenerates?: boolean
    /** files of a saved conversation can be read again */
    restoresFiles?: boolean
    /** what is read before the run may fail, and then nothing runs */
    startCanFail?: boolean
    /** false where a stopped question stays on screen instead of going back to the box */
    stopGivesBack?: boolean
  } = {},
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

  const intoTheBox = (editor: HeldEditor) => {
    expect(editor.runs(), 'nothing is sent').toEqual([])
    expect(editor.box(), 'it waits in the box').toBe('question one')
  }

  it('goes into the box when the organization changes meanwhile', () =>
    on(async (editor, world) => {
      await editor.fire('question one')
      await world.organization('org-2')
      nothingHappens(editor)
      await world.answer()
      intoTheBox(editor)
    }))

  // a sign-out is also what the shell tells while the list cannot be read, a choice is pending, or
  // the cloud is read again after it
  const handedAround = async (
    editor: HeldEditor,
    world: ReturnType<typeof heldWorld>,
    when: 'before' | 'after',
  ) => {
    if (when === 'after') {
      await world.answer()
      await world.signOut()
    }
    await editor.fire('question one')
    if (when === 'before') {
      await world.signOut()
      await world.answer()
    }
    nothingHappens(editor)
  }

  for (const when of ['before', 'after'] as const) {
    it(`handed over ${when} a sign-out: waits, and runs for the same account and organization`, () =>
      on(async (editor, world) => {
        await handedAround(editor, world, when)
        // the organization is chosen again, and its cloud is not read yet
        await world.signOut()
        await world.signIn()
        expect(editor.runs()).toEqual(['question one'])
        expect(editor.box()).toBe('')
      }))

    it(`handed over ${when} a sign-out: goes into the box in another organization`, () =>
      on(async (editor, world) => {
        await handedAround(editor, world, when)
        await world.signIn('acct-1', 'org-2')
        intoTheBox(editor)
      }))

    it(`handed over ${when} a sign-out: goes for good with another account`, () =>
      on(async (editor, world) => {
        await handedAround(editor, world, when)
        await world.signIn('acct-2', 'org-1')
        nothingHappens(editor)
        await world.signIn()
        nothingHappens(editor)
      }))
  }

  if (startsRuns)
    queuedMessageScenarios(mount, {
      attaches,
      regenerates,
      restoresFiles,
      startCanFail,
      stopGivesBack,
    })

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

/** a message queued with Enter while an answer runs belongs to the organization of that Enter */
export function queuedMessageScenarios(
  mount: (
    world: ReturnType<typeof heldWorld>,
  ) => Promise<
    Pick<HeldEditor, 'fire' | 'runs' | 'box' | 'unmount'> & Partial<Pick<HeldEditor, 'openOther'>>
  >,
  {
    attaches = false,
    regenerates = false,
    restoresFiles = false,
    startCanFail = false,
    stopGivesBack = true,
    panelCloses = true,
  }: {
    attaches?: boolean
    regenerates?: boolean
    restoresFiles?: boolean
    startCanFail?: boolean
    stopGivesBack?: boolean
    /** false where the panel lives as long as its window */
    panelCloses?: boolean
  } = {},
): void {
  const strip = () => document.querySelector('.ai-queue-strip')
  const held = () => strip()?.getAttribute('data-paused') === 'true'
  const press = async (selector: string) => {
    const button = document.querySelector<HTMLButtonElement>(selector)
    expect(button, selector).not.toBeNull()
    await act(async () => button!.click())
    await heldSettle(120)
  }
  /** writes in the box and presses Enter: sent, or queued while an answer runs */
  const enter = async (text: string) => {
    const box = document.querySelector<HTMLTextAreaElement>('textarea.ai-input')!
    await typeInto(box, text)
    await act(async () => {
      box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
  }
  const attach = async () => {
    await press('.ai-plus-btn, .ai-attach-btn')
    if (!document.querySelector('.ai-attachment-thumb-remove')) await press('[role="menuitem"]')
  }
  const on = async (
    confirmed: string[],
    scenario: (runs: () => string[], world: ReturnType<typeof heldWorld>) => Promise<void>,
    before = async () => {},
  ) => {
    const world = heldWorld()
    world.confirm(...confirmed)
    await world.answer()
    const editor = await mount(world)
    try {
      await editor.fire('question one')
      expect(editor.runs()).toEqual(['question one'])
      await before()
      await enter('follow-up')
      expect(strip()?.textContent).toContain('follow-up')
      await scenario(editor.runs, world)
    } finally {
      editor.unmount()
      world.dispose()
    }
  }
  const answered = async () => {
    await act(async () => finishAgentRun())
    await heldSettle(120)
  }

  it('a message queued for one organization stays in the strip in another, until the person resumes it', () =>
    on(['org-1', 'org-2'], async (runs, world) => {
      await world.organization('org-2')
      await answered()
      expect(runs()).toEqual(['question one'])
      expect(strip()?.textContent).toContain('follow-up')
      expect(held()).toBe(true)
      await press('.ai-queue-pause')
      expect(runs()).toEqual(['question one', 'follow-up'])
      expect(strip()).toBeNull()
    }))

  it.runIf(attaches)('the file of a queued message goes with that message, and with no other', () =>
    on(
      ['org-1'],
      async (runs) => {
        await press('.ai-stop-btn')
        await answered()
        await enter('another one')
        await heldSettle()
        expect(runs()).toEqual(['question one', 'another one'])
        expect(agentFiles[1]).not.toContain('a.png')
        await answered()
        await press('.ai-queue-pause')
        expect(runs()).toEqual(['question one', 'another one', 'follow-up'])
        expect(agentFiles[2]).toContain('a.png')
      },
      attach,
    ),
  )

  it.runIf(attaches)(
    'a file given back with its message, and removed, is not read later',
    async () => {
      const world = heldWorld()
      world.confirm()
      await world.answer()
      const editor = await mount(world)
      try {
        await attach()
        world.holdRun()
        await enter('with a file')
        await world.organization('org-2')
        await world.releaseRun()
        expect(editor.runs()).toEqual([])
        expect(editor.box()).toBe('with a file')
        await press('.ai-attachment-thumb-remove')
        await enter('without it')
        await heldSettle()
        expect(editor.runs()).toEqual(['without it'])
        expect(agentFiles[0]).not.toContain('a.png')
      } finally {
        editor.unmount()
        world.dispose()
      }
    },
  )

  it('confirming in the other organization releases no message queued before', () =>
    on(['org-1'], async (runs, world) => {
      await world.organization('org-2')
      await answered()
      world.confirm('org-2')
      await heldSettle(120)
      expect(runs()).toEqual(['question one'])
      expect(strip()?.textContent).toContain('follow-up')
    }))

  it('a queued message goes out by itself where it was written, also after a moment signed out', () =>
    on(['org-1'], async (runs, world) => {
      await world.signOut()
      await answered()
      expect(runs()).toEqual(['question one'])
      await world.signIn()
      await heldSettle(120)
      expect(runs()).toEqual(['question one', 'follow-up'])
    }))

  /** one window, or several after each other on the same file */
  const windows = async (
    scenario: (
      open: () => Promise<Awaited<ReturnType<typeof mount>>>,
      world: ReturnType<typeof heldWorld>,
    ) => Promise<void>,
  ) => {
    const world = heldWorld()
    world.confirm()
    await world.answer()
    let shown: Awaited<ReturnType<typeof mount>> | null = null
    try {
      await scenario(async () => {
        shown?.unmount()
        shown = await mount(world)
        for (let i = 0; i < 20 && !document.querySelector('textarea.ai-input'); i++)
          await heldSettle()
        return shown
      }, world)
    } finally {
      shown = shown as Awaited<ReturnType<typeof mount>> | null
      shown?.unmount()
      world.dispose()
    }
  }
  const ask = async (text: string) => {
    await enter(text)
    await heldSettle()
  }
  const onScreen = () => document.body.textContent ?? ''
  const regenerate = () =>
    [...document.querySelectorAll<HTMLButtonElement>('.ai-msg-tool-btn')].find((button) =>
      /regenerate|again|retry|重新生成/i.test(button.getAttribute('aria-label') ?? ''),
    )

  for (const [leaving, leave] of [
    ['New chat', pressNewChat],
    ['Stop', () => press('.ai-stop-btn, .ai-send-btn.stop')],
  ] as const)
    it(`${leaving} while a question is prepared ends it, also when what it read arrives`, () =>
      windows(async (open, world) => {
        const saved = world.savedChat()
        const editor = await open()
        if (attaches) await attach()
        world.holdRun()
        await ask('not this one')
        await leave()
        await world.releaseRun()
        expect(editor.runs()).toEqual([])
        if (leaving === 'New chat') {
          expect(editor.box()).toBe('')
          expect(onScreen()).not.toContain('a.png')
        } else expect(onScreen() + editor.box()).toContain('not this one')
        // saved is what stays on screen
        const bubbles = document.querySelectorAll('.ai-msg-user').length
        expect(saved.map((message) => message.text)).toEqual(bubbles ? ['not this one'] : [])
        await typeInto(document.querySelector<HTMLTextAreaElement>('textarea.ai-input')!, '')
        if (document.querySelector('.ai-attachment-thumb-remove'))
          await press('.ai-attachment-thumb-remove')
        await ask('this one')
        expect(editor.runs()).toEqual(['this one'])
        if (attaches) expect(agentFiles[0]).not.toContain('a.png')
      }))

  /** a question is being prepared, and the chat of its file is saved */
  const preparing = (
    scenario: (
      editor: Awaited<ReturnType<typeof mount>>,
      world: ReturnType<typeof heldWorld>,
      saved: SavedMessage[],
      open: () => Promise<unknown>,
    ) => Promise<void>,
  ) =>
    windows(async (open, world) => {
      const saved = world.savedChat()
      const editor = await open()
      if (attaches) await attach()
      world.holdRun()
      await ask('question one')
      await scenario(editor, world, saved, open)
      await world.releaseRun()
      expect(editor.runs(), 'it never runs afterwards').toEqual([])
    })

  it.runIf(panelCloses)('a panel closed while a question is prepared has it when it is back', () =>
    preparing(async (editor, world, saved, open) => {
      await open()
      await world.releaseRun()
      expect(saved.map((message) => message.text)).toEqual(['question one'])
      expect(saved[0]!.askedFor).toEqual({ account: 'acct-1', org: 'org-1' })
      const bubbles = [...document.querySelectorAll('.ai-msg-user')]
      expect(bubbles.map((bubble) => bubble.textContent)).toEqual([
        expect.stringContaining('question one'),
      ])
      expect(editor.runs()).toEqual([])
    }),
  )

  it.runIf(panelCloses)('a panel closed by another account leaves nothing of it behind', () =>
    preparing(async (editor, world, saved) => {
      world.switchAccount()
      await heldSettle()
      expect(saved).toEqual([])
      expect(onScreen()).not.toContain('question one')
      expect(editor.box()).toBe('')
    }),
  )

  it.runIf(panelCloses).each([
    ['signed out', (world: ReturnType<typeof heldWorld>) => world.signOut()],
    [
      'in another organization',
      (world: ReturnType<typeof heldWorld>) => world.organization('org-2'),
    ],
  ])('a panel closed while %s saves nothing of a question prepared before', (_case, leave) =>
    preparing(async (_editor, world, saved, open) => {
      await leave(world)
      await open()
      expect(saved).toEqual([])
    }),
  )

  it.runIf(panelCloses).each(['signed out', 'another organization'] as const)(
    'a panel closed in the same step as %s saves nothing of it',
    (next) =>
      preparing(async (editor, world, saved) => {
        await world.inOneStep(next, () => editor.unmount())
        expect(saved).toEqual([])
      }),
  )

  it.runIf(panelCloses)('a question prepared for a file stays with that file', () =>
    preparing(async (editor, world, saved) => {
      const file = world.chatFiles()[0]
      await editor.openOther!()
      await world.releaseRun()
      expect(saved.map((message) => message.text).join() || editor.box()).toBe('question one')
      expect(saved.filter((message) => message.file !== file)).toEqual([])
    }),
  )

  it.runIf(attaches)('a file still in the box is not read by what runs without it', () =>
    on(['org-1'], async (runs) => {
      await attach()
      await answered()
      expect(runs()).toEqual(['question one', 'follow-up'])
      expect(agentFiles[1]).not.toContain('a.png')
      await answered()
      await ask('with the file')
      expect(agentFiles[2]).toContain('a.png')
    }),
  )

  it.runIf(regenerates)('a question that was given back is not what Regenerate sends', () =>
    windows(async (open, world) => {
      const editor = await open()
      await ask('question one')
      await answered()
      if (attaches) await attach()
      world.holdRun()
      await ask('question two')
      await world.organization('org-2')
      await world.releaseRun()
      expect(editor.box()).toBe('question two')
      await world.organization('org-1')
      await act(async () => regenerate()!.click())
      await heldSettle()
      expect(editor.runs()).toEqual(['question one', 'question one'])
      if (attaches) expect(agentFiles[1]).not.toContain('a.png')
    }),
  )

  it('a conversation starts anew with the first question for another organization', () =>
    windows(async (open, world) => {
      const editor = await open()
      if (attaches) await attach()
      await ask('question one')
      await ask('follow-up')
      await world.organization('org-2')
      await answered()
      expect(onScreen()).toContain('question one')
      expect(regenerate(), 'nothing of org-1 can be sent again').toBeUndefined()
      // one that is taken back leaves the conversation as it is
      if (attaches) {
        world.nextFile('b.png')
        await attach()
        world.holdRun()
        await ask('asked in B')
        await world.organization('org-1')
        await world.releaseRun()
        expect(editor.runs()).toEqual(['question one'])
        expect(onScreen()).toContain('question one')
        await world.organization('org-2')
      } else await typeInto(document.querySelector('textarea.ai-input')!, 'asked in B')
      await ask('asked in B')
      expect(editor.runs()).toEqual(['question one', 'asked in B'])
      expect(agentHistory[1]).toEqual([])
      if (attaches) {
        expect(agentFiles[1]).not.toContain('a.png')
        expect(agentFiles[1]).toContain('b.png')
      }
      expect(onScreen()).not.toContain('question one')
      expect(onScreen()).toContain('asked in B')
      expect(strip(), 'what waited goes with its conversation').toBeNull()
      await answered()
      await ask('more in B')
      expect(agentHistory[2]).toEqual(['asked in B', 'reply'])
      await answered()
      await world.organization('org-1')
      await ask('back in A')
      expect(agentHistory[3]).toEqual([])
      if (attaches) expect(agentFiles[3]).not.toMatch(/[ab]\.png/)
      expect(onScreen()).not.toContain('asked in B')
    }))

  it('not knowing the organization for a moment leaves the conversation as it is', () =>
    windows(async (open, world) => {
      await open()
      await ask('question one')
      await answered()
      await world.signOut()
      await world.signIn()
      await ask('question two')
      expect(agentHistory[1]).toEqual(['question one', 'reply'])
      expect(onScreen()).toContain('question one')
    }))

  it.runIf(attaches)(
    'the file of a saved question that never ran is not read after reopening',
    () =>
      windows(async (open, world) => {
        world.savedChat()
        await open()
        await ask('question one')
        await answered()
        await attach()
        world.holdRun()
        await ask('never ran')
        await world.organization('org-2')
        await world.releaseRun()
        await world.organization('org-1')
        await open()
        await ask('question two')
        expect(agentFiles[1]).not.toContain('a.png')
      }),
  )

  it('a saved conversation goes on after reopening', () =>
    windows(async (open, world) => {
      world.savedChat()
      await open()
      if (attaches) await attach()
      await ask('question one')
      await answered()
      await open()
      expect(onScreen()).toContain('question one')
      await ask('question two')
      expect(agentHistory[1]).toEqual(['question one', 'reply'])
      if (restoresFiles) expect(agentFiles[1]).toContain('a.png')
    }))

  const exchange = (text: string, org?: string): SavedMessage[] => {
    const askedFor = org ? { askedFor: { account: 'acct-1', org } } : {}
    const attachments = [{ name: 'a.png', path: '/in/a.png', ext: 'png', sizeBytes: 1 }]
    return [
      { role: 'user', text, attachments, ...askedFor },
      { role: 'assistant', text: `answer to ${text}`, ...askedFor },
    ]
  }
  it.each([
    ['for another organization', exchange('old question', 'org-1')],
    ['by an older version, which does not say for whom', exchange('old question')],
  ])('a conversation saved %s is shown, and not given to the model', (_case, messages) =>
    windows(async (open, world) => {
      world.savedChat().push(...messages)
      await world.organization('org-2')
      await open()
      expect(onScreen()).toContain('old question')
      await ask('asked in B')
      expect(agentHistory[0]).toEqual([])
      expect(agentFiles[0]).not.toContain('a.png')
      expect(onScreen()).not.toContain('old question')
      expect(onScreen()).toContain('asked in B')
    }),
  )

  it('of a file asked in two organizations only the last conversation goes on', () =>
    windows(async (open, world) => {
      world.savedChat().push(...exchange('in A', 'org-1'), ...exchange('in B', 'org-2'))
      await world.organization('org-2')
      await open()
      await ask('more in B')
      expect(agentHistory[0]).toEqual(['in B', 'answer to in B'])
    }))

  it.runIf(startCanFail)('a start that failed gives back its words and its file', () =>
    windows(async (open, world) => {
      const saved = world.savedChat()
      const editor = await open()
      if (attaches) await attach()
      world.holdRun()
      await ask('question one')
      await world.releaseRun(new Error('not read'))
      expect(editor.runs()).toEqual([])
      expect(saved.map((message) => message.text)).toEqual(['question one'])
      expect(onScreen()).toContain('not read')
      expect(editor.box()).toBe('question one')
      await ask('question one')
      expect(editor.runs()).toEqual(['question one'])
      if (attaches) expect(agentFiles[0]).toContain('a.png')
    }),
  )

  for (const ended of ['failed to start', 'was stopped'] as const)
    it.runIf(startCanFail)(`Retry sends the question that ${ended}, not the one before it`, () =>
      windows(async (open, world) => {
        const editor = await open()
        await ask('question one')
        await answered()
        if (attaches) await attach()
        world.holdRun()
        await ask('question two')
        if (ended === 'was stopped') await press('.ai-stop-btn, .ai-send-btn.stop')
        await world.releaseRun(ended === 'was stopped' ? undefined : new Error('ai_uniwork_busy'))
        expect(editor.runs()).toEqual(['question one'])
        const again =
          regenerate() ??
          document.querySelector<HTMLButtonElement>('.ai-retry-btn, [data-action="retry"]')
        // where Stop leaves no Retry, the words are in the box
        if (!again && ended === 'was stopped') {
          expect(editor.box()).toBe('question two')
          return
        }
        await act(async () => again!.click())
        await heldSettle()
        expect(editor.runs()).toEqual(['question one', 'question two'])
        if (attaches) expect(agentFiles[1]).toContain('a.png')
      }),
    )

  const stop = () => press('.ai-stop-btn, .ai-send-btn.stop')
  const waysToEnd: Array<[string, (world: ReturnType<typeof heldWorld>) => Promise<void>]> = [
    ['it is stopped', (world) => stop().then(() => world.releaseRun())],
    ['it may start', (world) => world.releaseRun()],
  ]
  if (startCanFail)
    waysToEnd.push(['its start fails', (world) => world.releaseRun(new Error('ai_uniwork_busy'))])

  it.each(waysToEnd)(
    'a question for another organization leaves nothing behind when %s after coming back',
    (_case, end) =>
      windows(async (open, world) => {
        const saved = world.savedChat()
        const editor = await open()
        await ask('asked in A')
        await answered()
        await world.organization('org-2')
        if (attaches) await attach()
        world.holdRun()
        await ask('meant for B')
        await typeInto(document.querySelector('textarea.ai-input')!, 'newer draft')
        await world.organization('org-1')
        await end(world)
        expect(editor.runs()).toEqual(['asked in A'])
        expect(onScreen()).toContain('asked in A')
        expect(
          [...document.querySelectorAll('.ai-msg-user')].map((bubble) => bubble.textContent).join(),
        ).not.toContain('meant for B')
        expect(document.querySelector('.ai-retry-btn, [data-action="retry"]')).toBeNull()
        expect(editor.box()).toBe('newer draft\n\nmeant for B')
        if (attaches) {
          expect(document.querySelector('.ai-attachment-thumb-remove')).not.toBeNull()
          await press('.ai-attachment-thumb-remove')
        }
        // the saved conversation is still the one of A
        expect(saved.map((message) => message.text)).toEqual(['asked in A', 'reply'])
        await open()
        await ask('more in A')
        expect(agentHistory[1]).toEqual(['asked in A', 'reply'])
      }),
  )

  it('each question is saved once, before its answer', () =>
    windows(async (open, world) => {
      const saved = world.savedChat()
      await open()
      if (attaches) await attach()
      world.holdRun()
      await ask('question one')
      expect(saved).toEqual([])
      await world.releaseRun()
      await answered()
      await ask('question two')
      await answered()
      expect(saved.map((message) => message.text)).toEqual([
        'question one',
        'reply',
        'question two',
        'reply',
      ])
    }))

  it('a second question waits below the draft while the first is prepared', () =>
    windows(async (open, world) => {
      const editor = await open()
      if (attaches) await attach()
      world.holdRun()
      await ask('question one')
      await typeInto(document.querySelector('textarea.ai-input')!, 'my draft')
      await editor.fire('question two')
      expect(editor.box()).toBe('my draft\n\nquestion two')
      await world.releaseRun()
      expect(editor.runs()).toEqual(['question one'])
      expect(onScreen()).toContain('question one')
    }))

  it.runIf(stopGivesBack)('a question that is stopped goes below a newer draft', () =>
    windows(async (open, world) => {
      const editor = await open()
      if (attaches) await attach()
      world.holdRun()
      await ask('question one')
      await typeInto(document.querySelector('textarea.ai-input')!, 'newer draft')
      await stop()
      await world.releaseRun()
      expect(editor.runs()).toEqual([])
      expect(editor.box()).toBe('newer draft\n\nquestion one')
    }),
  )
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

/** types into a React-controlled textarea or input */
export async function typeInto(
  input: HTMLTextAreaElement | HTMLInputElement,
  text: string,
): Promise<void> {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')!.set!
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
export function held<T>() {
  let give!: (value: T) => void
  let fail!: (error: Error) => void
  const promise = new Promise<T>((resolve, reject) => {
    give = resolve
    fail = reject
  })
  return { promise, give, fail }
}

/** one editor as it boots, with the question the shell queued for its window */
export interface StartingEditor {
  /** consumeAiPreset answers */
  answerStart(text: string): Promise<void>
  /** the document the window was opened for arrives */
  load(): Promise<void>
  /** the window shows another document, B */
  openOther(): Promise<void>
  /** another question is handed over meanwhile, as the ribbon does */
  push?(text: string): Promise<void>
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

  it.runIf(waitsBeforeTaking)('keeps its own time when another question is handed over', () =>
    on(async (editor) => {
      await editor.answerStart('start job')
      await editor.load()
      await clockStep(20)
      await editor.push!('ribbon job')
      await clockStep(60)
      expect(editor.runs()).toEqual([])
      await clockStep(1000)
      expect(editor.runs()).toEqual(['start job'])
      expect(editor.box()).toBe('ribbon job')
    }),
  )

  it.runIf(waitsBeforeTaking)('is dropped in the rest of its time, whatever came behind it', () =>
    on(async (editor) => {
      await editor.answerStart('start job')
      await editor.load()
      await clockStep(20)
      await editor.push!('ribbon job')
      await editor.openOther()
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
