// @vitest-environment jsdom
// The Mind notice in a document's panel: nothing goes to Mind before it is confirmed, and its
// sentence stays in view.
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useUniworkNotice } from '../src/ai-uniwork-composer/notice'
import { ack, clearUniworkAcks } from '../src/ai-uniwork-composer/ack-store'
import { aiUniworkText } from '../src/strings-ai-uniwork'
import { answer, editor, fakeHost, gate, mountPanel, type Mounted } from './mind-document-kit'

const ORG = 'Công ty Một'
const STATUS = { signedIn: true, accountId: 'a1', orgId: 'o1', orgName: ORG }
const WEB = { capabilities: { platform: 'web' } }
const useNotice = () => useUniworkNotice(WEB, '/frame/document')

let panel: Mounted

/** the cloud status pull, answered when the test says so */
function cloud(now = true) {
  let give = (): void => {}
  const held = new Promise<typeof STATUS>((resolve) => (give = () => resolve(STATUS)))
  if (now) give()
  let push: (status: typeof STATUS & { identityUnavailable?: boolean }) => void = () => {}
  ;(window as unknown as { uniworkCloudStatus: unknown }).uniworkCloudStatus = {
    get: () => held,
    onChange: (heard: typeof push) => void (push = heard),
  }
  return {
    answer: () => act(async () => give()),
    /** another organization is the selected one from now on */
    moveTo: (orgId: string) => act(async () => push({ ...STATUS, orgId })),
    /** the host cannot name the account for a while */
    unnamed: (is: boolean) => act(async () => push({ ...STATUS, identityUnavailable: is })),
  }
}

/** an editor whose file is not read whole until `open()` */
function loading() {
  const ready = gate()
  return { ...ready, port: { ...editor(), ready: () => ready.promise } }
}

const sentence = () => panel.el.querySelector('.ai-uniwork-disclosure')
const shortLine = () => panel.el.querySelector('.ai-uniwork-disclosure-short')
const ackButton = () => aiUniworkText('vi', 'aiUniworkAck')

beforeEach(() => {
  vi.useFakeTimers()
  clearUniworkAcks()
})

afterEach(async () => {
  await panel.unmount()
  clearUniworkAcks()
  delete (window as unknown as { uniworkCloudStatus?: unknown }).uniworkCloudStatus
  vi.useRealTimers()
})

describe('the Mind notice', () => {
  it('holds a typed question until it is confirmed, and keeps its sentence in view after', async () => {
    cloud()
    const { host, server } = fakeHost()
    server.segments[0] = [answer('Xong.')]
    panel = await mountPanel({ host, editor: editor(), useNotice })
    await panel.settle()

    expect(sentence()?.textContent).toContain(ORG)
    await panel.say('câu một')
    expect(server.starts).toEqual([])
    expect(panel.box()!.value).toBe('câu một')
    expect(document.activeElement).toBe(sentence())

    await panel.press(ackButton())
    expect(sentence()).toBeNull()
    expect(shortLine()?.textContent).toContain(ORG)
    await panel.say('câu một')
    expect(server.starts.map((s) => s.question)).toEqual(['câu một'])
    expect(shortLine()?.textContent).toContain(ORG)
  })

  it('puts a preset of the editor in the box instead of asking it', async () => {
    cloud()
    const { host, server } = fakeHost()
    panel = await mountPanel({ host, editor: editor(), useNotice })
    await panel.settle()

    let how: unknown
    await act(async () => {
      how = panel.session().request('tóm tắt bảng')
    })
    expect(how).toBe('composer')
    expect(panel.box()!.value).toBe('tóm tắt bảng')
    expect(server.starts).toEqual([])
  })

  it('runs a job that waits on the file only once it is confirmed', async () => {
    cloud()
    const { host, server } = fakeHost({ pending: { title: 'Bảng lương' } })
    server.segments[0] = [answer('Xong.')]
    panel = await mountPanel({ host, editor: editor(), useNotice })
    await panel.settle()
    expect(server.starts).toEqual([])

    await panel.press(ackButton())
    expect(server.starts).toHaveLength(1)
  })

  it('sends nothing for an organization not confirmed when the file took long to read', async () => {
    const status = cloud()
    ack({ account: 'a1', org: 'o1' })
    const { host, server } = fakeHost()
    server.segments[0] = [answer('Xong.')]
    const file = loading()
    panel = await mountPanel({ host, editor: file.port, useNotice })
    await panel.settle()
    await panel.say('câu một')

    await status.moveTo('o2')
    await act(async () => file.open())
    await panel.settle()
    expect(server.starts).toEqual([])
    expect(panel.box()!.value).toBe('câu một')

    await panel.press(ackButton())
    await panel.say('câu một')
    expect(server.starts.map((s) => s.question)).toEqual(['câu một'])
  })

  it('keeps a job on the file that the notice took back as it was about to leave', async () => {
    const status = cloud()
    ack({ account: 'a1', org: 'o1' })
    const { host, server } = fakeHost({ pending: { title: 'Bảng lương' } })
    server.segments[0] = [answer('Xong.')]
    const file = loading()
    panel = await mountPanel({ host, editor: file.port, useNotice })
    await panel.settle()

    await status.moveTo('o2')
    await act(async () => file.open())
    await panel.settle()
    expect(server.starts).toEqual([])

    await panel.press(ackButton())
    expect(server.starts).toHaveLength(1)
  })

  it('holds a job, without trying over and over, while nobody can be named', async () => {
    const status = cloud()
    ack({ account: 'a1', org: 'o1' })
    const { host, server } = fakeHost({ pending: { title: 'Bảng lương' } })
    server.segments[0] = [answer('Xong.')]
    const file = loading()
    const ready = vi.fn(file.port.ready)
    panel = await mountPanel({ host, editor: { ...file.port, ready }, useNotice })
    await panel.settle()

    await status.unnamed(true)
    await panel.press(ackButton())
    await act(async () => file.open())
    await panel.settle(5_000)
    expect(server.starts).toEqual([])
    const tries = ready.mock.calls.length
    await panel.settle(5_000)
    expect(ready.mock.calls.length).toBe(tries)

    await status.unnamed(false)
    await panel.settle()
    expect(server.starts).toHaveLength(1)
  })

  it('asks a job the server refuses for good only once', async () => {
    cloud()
    ack({ account: 'a1', org: 'o1' })
    const { host, server } = fakeHost({ pending: { title: 'Bảng lương' } })
    server.refuse.start = 'invalid_request'
    panel = await mountPanel({ host, editor: editor(), useNotice })
    await panel.settle(30_000)
    expect(server.starts).toHaveLength(1)
  })

  it('does not send words queued for one organization in another until the person does', async () => {
    const status = cloud()
    ack({ account: 'a1', org: 'o1' })
    ack({ account: 'a1', org: 'o2' })
    const first = gate()
    const { host, server } = fakeHost({}, [answer('một', first.promise), answer('hai')])
    panel = await mountPanel({ host, editor: editor(), useNotice })
    await panel.settle()
    await panel.say('câu một')
    await panel.say('câu hai')

    await status.moveTo('o2')
    first.open()
    await panel.settle(2_000)
    expect(server.starts.map((s) => s.question)).toEqual(['câu một'])

    await act(async () => panel.session().queue.setPaused(false))
    await panel.settle(2_000)
    expect(server.starts.map((s) => s.question)).toEqual(['câu một', 'câu hai'])
  })

  it('keeps every preset that comes while it is not known whom it would be for', async () => {
    const status = cloud(false)
    const { host, server } = fakeHost()
    server.segments[0] = [answer('Xong.', gate().promise)]
    panel = await mountPanel({ host, editor: editor(), useNotice })
    await panel.settle()
    await act(async () => {
      panel.session().request('một')
      panel.session().request('hai')
      panel.session().request('ba')
    })
    ack({ account: 'a1', org: 'o1' })
    await status.answer()
    await panel.settle()

    // the first is asked; the second goes into the box, and the third waits beside it
    expect(server.starts.map((s) => s.question)).toEqual(['một'])
    expect(panel.box()!.value).toBe('hai')
    expect(panel.session().queue.queued.map((m) => m.text)).toEqual(['ba'])
  })

  it('keeps a preset waiting while it is not known whom it would be for', async () => {
    const status = cloud(false)
    const { host, server } = fakeHost()
    server.segments[0] = [answer('Xong.')]
    panel = await mountPanel({ host, editor: editor(), useNotice })
    await panel.settle()

    let how: unknown
    await act(async () => {
      how = panel.session().request('tóm tắt bảng')
    })
    expect(how).toBe('waiting')
    // confirmed before, for this account and organization
    ack({ account: 'a1', org: 'o1' })
    await status.answer()
    await panel.settle()
    expect(server.starts.map((s) => s.question)).toEqual(['tóm tắt bảng'])
  })
})
