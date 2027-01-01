/**
 * What a conversation started must not reach the next one (New chat, or another account). App.tsx
 * cannot be mounted in jsdom because of Univer, so the behaviour is tested on the helpers it uses
 * and the wiring is pinned from source.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import { forThisConversation, startRun, storePasted } from '../src/renderer/ai/conversation'

function held<T>() {
  let answer!: (value: T) => void
  const promise = new Promise<T>((resolve) => (answer = resolve))
  return { promise, answer }
}

function conversation() {
  const generation = { current: 0 }
  const lock = { current: false }
  const start = (load: () => Promise<string>, wanted = () => true) => {
    const go = vi.fn()
    const drop = vi.fn()
    const done = startRun({ generation, lock, load, wanted, go, drop })
    return { go, drop, done }
  }
  return {
    generation,
    lock,
    start,
    /** as handleNewChat does */
    newChat: () => {
      generation.current++
      lock.current = false
    },
  }
}

describe('a run still loading when the conversation changes', () => {
  it('lets the next one send, and touches neither its lock nor its run when it answers', async () => {
    const chat = conversation()
    const first = held<string>()
    const second = held<string>()
    const a = chat.start(() => first.promise)
    chat.newChat()
    expect(chat.lock.current).toBe(false)
    const b = chat.start(() => second.promise)

    first.answer('images of the first')
    await a.done
    expect(a.go).not.toHaveBeenCalled()
    expect(a.drop).not.toHaveBeenCalled()
    expect(chat.lock.current).toBe(true)

    second.answer('images of the second')
    await b.done
    expect(b.go).toHaveBeenCalledWith('images of the second')
    expect(chat.lock.current).toBe(false)
  })

  it('frees the lock and drops the run when only its skills are no longer current', async () => {
    const chat = conversation()
    const a = chat.start(
      async () => 'images',
      () => false,
    )
    await a.done
    expect(a.drop).toHaveBeenCalled()
    expect(a.go).not.toHaveBeenCalled()
    expect(chat.lock.current).toBe(false)
  })

  it('runs without them when the images cannot be read', async () => {
    const chat = conversation()
    const a = chat.start(() => Promise.reject(new Error('unreadable')))
    await a.done
    expect(a.go).toHaveBeenCalledWith(undefined)
  })
})

describe('attachments answered after the conversation changed', () => {
  it('stay out of the next box', async () => {
    const chat = conversation()
    const pick = held<string>()
    const take = vi.fn()
    const done = forThisConversation(chat.generation, pick.promise, take)
    chat.newChat()
    pick.answer('the first person’s file')
    await done
    expect(take).not.toHaveBeenCalled()

    await forThisConversation(chat.generation, Promise.resolve('mine'), take)
    expect(take).toHaveBeenCalledWith('mine')
  })
})

describe('a picture pasted while its bytes are still being read', () => {
  it('is not stored once the conversation changed', async () => {
    const chat = conversation()
    const bytes = held<ArrayBuffer>()
    const store = vi.fn(async () => 'stored')
    const take = vi.fn()
    const done = storePasted(chat.generation, bytes.promise, store, take)
    chat.newChat()
    bytes.answer(new ArrayBuffer(1))
    await done
    expect(store).not.toHaveBeenCalled()
    expect(take).not.toHaveBeenCalled()

    await storePasted(chat.generation, Promise.resolve(new ArrayBuffer(1)), store, take)
    expect(take).toHaveBeenCalledWith('stored')
  })

  it('stays out of the box when the conversation changes while it is stored', async () => {
    const chat = conversation()
    const stored = held<string>()
    const take = vi.fn()
    const done = storePasted(
      chat.generation,
      Promise.resolve(new ArrayBuffer(1)),
      () => stored.promise,
      take,
    )
    await Promise.resolve()
    chat.newChat()
    stored.answer('stored')
    await done
    expect(take).not.toHaveBeenCalled()
  })
})

describe('App.tsx (pinned from source)', () => {
  const app = readFileSync(
    fileURLToPath(new URL('../src/renderer/App.tsx', import.meta.url)),
    'utf8',
  )

  it('New chat frees the lock and starts a new generation', () => {
    expect(app).toMatch(
      /function handleNewChat\(\): void \{\s+chatGenerationRef\.current\+\+\s+(\/\/[^\n]*\s+)?runStartingRef\.current = false/,
    )
  })

  it('starts a run and takes attachments only through the conversation helpers', () => {
    expect(app).toContain('void startRun({')
    for (const call of ['pickAttachments', 'addAttachmentPaths']) {
      expect(app).toMatch(
        new RegExp(
          `forThisConversation\\(\\s*chatGenerationRef,\\s*window\\.desktopApi\\.${call}\\(`,
        ),
      )
    }
    expect(app).toMatch(/storePasted\(\s*chatGenerationRef,\s*bytes,/)
    expect(app).not.toMatch(/mergeAttachments\(await/)
  })
})
