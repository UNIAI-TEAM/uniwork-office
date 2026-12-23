import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join, sep } from 'node:path'
import { tmpdir } from 'node:os'
import { ProjectStore } from '../src/store.js'

let tmpDir: string
let store: ProjectStore

beforeEach(() => {
  tmpDir = mkdtempSync(join(tmpdir(), 'project-store-tar-'))
  store = new ProjectStore(tmpDir)
  store.ensureDefaultProject()
})

afterEach(() => {
  rmSync(tmpDir, { recursive: true, force: true })
  vi.restoreAllMocks()
})

const chatFile = (chatId: string) => join(tmpDir, 'projects', 'default', 'chats', `${chatId}.jsonl`)

describe('loadChat with a record larger than the tail window', () => {
  it('reads further back instead of returning an empty chat', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    mkdirSync(join(tmpDir, 'projects', 'default', 'chats'), { recursive: true })
    const huge = { seq: 1, ts: 't', role: 'assistant', text: 'x'.repeat(9 * 1024 * 1024) }
    writeFileSync(
      chatFile('big'),
      JSON.stringify({ seq: 0, ts: 't', role: 'user', text: 'q' }) +
        '\n' +
        JSON.stringify(huge) +
        '\n',
    )
    const messages = store.loadChat('default', 'big')
    expect(messages.map((m) => m.seq)).toEqual([0, 1])
    expect(warn).toHaveBeenCalled()
  })
})

describe('appendChatMessage write failure', () => {
  it('keeps the buffered opening messages and throws', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    store.appendChatMessage('default', 'c1', { role: 'user', text: 'q' })
    const chatsDir = join(tmpDir, 'projects', 'default', 'chats')
    mkdirSync(chatsDir, { recursive: true })
    // A directory at the transcript path makes the append fail
    mkdirSync(chatFile('c1'))
    expect(() =>
      store.appendChatMessage('default', 'c1', { role: 'assistant', text: 'a' }),
    ).toThrow()
    expect(store.loadChat('default', 'c1').map((m) => m.text)).toEqual(['q'])
    rmSync(chatFile('c1'), { recursive: true })
    store.appendChatMessage('default', 'c1', { role: 'assistant', text: 'a2' })
    expect(store.loadChat('default', 'c1').map((m) => m.text)).toEqual(['q', 'a2'])
  })
})

describe('fileRenamed onto an already-mapped path', () => {
  it('source mappings win and the displaced entries are cleaned up', () => {
    const src = join(tmpDir, 'src.docx')
    const dst = join(tmpDir, 'dst.docx')
    writeFileSync(src, '')
    writeFileSync(dst, '')
    const other = store.createProject('other')
    store.moveFileToProject(dst, other.id)
    const dstIds = store.resolveChatForFile(dst)
    store.appendChatMessage(dstIds.projectId, dstIds.chatId, { role: 'user', text: 'old q' })
    store.appendChatMessage(dstIds.projectId, dstIds.chatId, { role: 'assistant', text: 'old a' })
    const srcIds = store.resolveChatForFile(src)
    store.appendChatMessage(srcIds.projectId, srcIds.chatId, { role: 'user', text: 'q' })
    store.appendChatMessage(srcIds.projectId, srcIds.chatId, { role: 'assistant', text: 'a' })

    store.fileRenamed(src, dst)

    const after = store.resolveChatForFile(dst)
    expect(after).toEqual(srcIds)
    expect(store.loadChat(after.projectId, after.chatId).map((m) => m.text)).toEqual(['q', 'a'])
    expect(store.getProject(other.id)?.files).toEqual([])
    expect(store.getProject('default')?.files.filter((f) => f === dst)).toHaveLength(1)
    expect(existsSync(join(tmpDir, 'projects', other.id, 'chats', `${dstIds.chatId}.jsonl`))).toBe(
      false,
    )
    expect(readdirSync(join(tmpDir, 'projects', '.trash'))).toHaveLength(1)
    expect(store.knownFilePaths().filter((p) => p.endsWith('src.docx'))).toEqual([])
  })

  it('also displaces a destination stored under a legacy non-canonical key', () => {
    const src = join(tmpDir, 'src.docx')
    const dst = join(tmpDir, 'dst.docx')
    writeFileSync(src, '')
    writeFileSync(dst, '')
    mkdirSync(join(tmpDir, 'sub'))
    // Spelled with a ".." segment: an older version keyed the raw string
    const rawDst = `${tmpDir}${sep}sub${sep}..${sep}dst.docx`
    const dstIds = store.resolveChatForFile(dst)
    store.appendChatMessage(dstIds.projectId, dstIds.chatId, { role: 'user', text: 'old q' })
    store.appendChatMessage(dstIds.projectId, dstIds.chatId, { role: 'assistant', text: 'old a' })
    const srcIds = store.resolveChatForFile(src)
    store.appendChatMessage(srcIds.projectId, srcIds.chatId, { role: 'user', text: 'q' })
    store.appendChatMessage(srcIds.projectId, srcIds.chatId, { role: 'assistant', text: 'a' })
    const indexPath = join(tmpDir, 'projects', 'index.json')
    const index = JSON.parse(readFileSync(indexPath, 'utf8'))
    const canonicalDst = Object.keys(index.chatIdByPath).find(
      (k) => index.chatIdByPath[k] === dstIds.chatId,
    )!
    index.fileMap[rawDst] = index.fileMap[canonicalDst]
    delete index.fileMap[canonicalDst]
    index.chatIdByPath[rawDst] = dstIds.chatId
    delete index.chatIdByPath[canonicalDst]
    writeFileSync(indexPath, JSON.stringify(index))

    store.fileRenamed(src, rawDst)

    expect(store.resolveChatForFile(dst)).toEqual(srcIds)
    const after = JSON.parse(readFileSync(indexPath, 'utf8'))
    expect(after.fileMap[rawDst]).toBeUndefined()
    expect(after.chatIdByPath[rawDst]).toBeUndefined()
    expect(existsSync(chatFile(dstIds.chatId))).toBe(false)
    expect(readdirSync(join(tmpDir, 'projects', '.trash'))).toHaveLength(1)
  })
})

it('keeps the opening message available for retry if binding to the file cannot flush it', () => {
  store.appendChatMessage('default', 'draft', { role: 'user', text: 'Please review the bid.' })
  mkdirSync(chatFile('draft'), { recursive: true })
  expect(() => store.rebindChat('default', 'draft', 'saved-bid')).toThrow()
  expect(store.loadChat('default', 'draft').map((m) => m.text)).toEqual(['Please review the bid.'])
  rmSync(chatFile('draft'), { recursive: true })
  store.rebindChat('default', 'draft', 'saved-bid')
  store.appendChatMessage('default', 'saved-bid', { role: 'assistant', text: 'Reviewed.' })
  expect(
    new ProjectStore(tmpDir).loadChat('default', 'saved-bid').map((m) => [m.seq, m.text]),
  ).toEqual([
    [0, 'Please review the bid.'],
    [1, 'Reviewed.'],
  ])
})

it('does not switch project ownership when the destination cannot accept the transcript', () => {
  const filePath = join(tmpDir, 'Tender.md')
  writeFileSync(filePath, '# Tender')
  const project = store.createProject('Bids')
  const { chatId } = store.resolveChatForFile(filePath)
  store.appendChatMessage('default', chatId, { role: 'assistant', text: 'Original terms' })
  const target = join(tmpDir, 'projects', project.id, 'chats', chatId + '.jsonl')
  mkdirSync(target, { recursive: true })
  expect(() => store.moveFileToProject(filePath, project.id)).toThrow()
  expect(store.resolveProjectForFile(filePath)).toBe('default')
  expect(store.loadChat('default', chatId)[0]?.text).toBe('Original terms')
  rmSync(target, { recursive: true })
  store.moveFileToProject(filePath, project.id)
  expect(store.resolveProjectForFile(filePath)).toBe(project.id)
  expect(store.loadChat(project.id, chatId).map((m) => m.text)).toEqual(['Original terms'])
})

it('keeps later messages with the file when the draft conversation cannot be moved to it', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const saved = join(tmpDir, 'bid.docx')
  writeFileSync(saved, '')
  store.appendChatMessage('default', 'unsaved-1', { role: 'user', text: 'Draft a bid.' })
  // A directory at the draft's transcript path makes the move fail
  mkdirSync(chatFile('unsaved-1'), { recursive: true })

  const ids = store.rebindChatToFile('default', 'unsaved-1', saved)

  expect(warn).toHaveBeenCalled()
  // the opening message was only in memory: a restart now must not lose it
  const restarted = new ProjectStore(tmpDir).loadChat(ids.projectId, ids.chatId)
  expect(restarted.map((m) => m.text)).toEqual(['Draft a bid.'])
  store.appendChatMessage(ids.projectId, ids.chatId, { role: 'user', text: 'Shorten it.' })
  store.appendChatMessage(ids.projectId, ids.chatId, { role: 'assistant', text: 'Done.' })
  const reopened = new ProjectStore(tmpDir)
  const again = reopened.resolveChatForFile(saved)
  const messages = reopened.loadChat(again.projectId, again.chatId)
  expect(messages.map((m) => m.text)).toEqual(['Draft a bid.', 'Shorten it.', 'Done.'])
  expect(messages.map((m) => m.seq)).toEqual([0, 1, 2])
})

it('shows a draft conversation already on disk with the file when it cannot be moved', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const saved = join(tmpDir, 'bid.docx')
  writeFileSync(saved, '')
  store.appendChatMessage('default', 'unsaved-1', { role: 'user', text: 'Draft a bid.' })
  store.appendChatMessage('default', 'unsaved-1', { role: 'assistant', text: 'Here it is.' })
  // The file's own transcript path is taken by a directory, so the merge fails
  const { projectId, chatId } = store.resolveChatForFile(saved)
  mkdirSync(chatFile(chatId), { recursive: true })

  expect(store.rebindChatToFile('default', 'unsaved-1', saved)).toEqual({ projectId, chatId })

  expect(warn).toHaveBeenCalled()
  const texts = (s: ProjectStore) => s.loadChat(projectId, chatId).map((m) => m.text)
  expect(texts(store)).toEqual(['Draft a bid.', 'Here it is.'])
  // Once the path is free again the next reply writes everything
  rmSync(chatFile(chatId), { recursive: true })
  store.appendChatMessage(projectId, chatId, { role: 'assistant', text: 'Shortened.' })
  expect(texts(new ProjectStore(tmpDir))).toEqual(['Draft a bid.', 'Here it is.', 'Shortened.'])
})
