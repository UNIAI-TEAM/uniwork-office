/**
 * projectApi on the web (GO-B3): in-memory projects / chats (lost on reload).
 *
 * Only the AI panel uses projectApi, and AI is stubbed + hidden on the web
 * (lane decision, ADR GO-C2 pending), so no UniWork endpoint backs it yet.
 * When AI ships on the web these become host requests keyed by document id:
 *
 * PROJECT_ENDPOINTS (future UniWork API):
 *   resolveChat   POST   /api/chats/resolve      {filePath|fileId, tempChatId?} -> {projectId, chatId}
 *   appendChat    POST   /api/projects/:pid/chats/:cid/messages  {role, text, tools?, attachments?, scope?, askedFor?}
 *   loadChat      GET    /api/projects/:pid/chats/:cid/messages?limit=N -> ChatMessage[]
 *   rebindChat    POST   /api/projects/:pid/chats/:tempCid/rebind {newChatId|fileId} -> {projectId, chatId}
 */
import type { ChatMessage, ProjectApi, ResolveChatResult } from '@genoffice/project-store'

const DEFAULT_PROJECT = 'default'

const nowIso = () => new Date().toISOString()
/** `${projectId}/${chatId}` -> messages */
const chats = new Map<string, ChatMessage[]>()
const files = new Map<string, ResolveChatResult>()
const pathByChat = new Map<string, string>()
let chatCounter = 0

const chatKey = (projectId: string, chatId: string) => JSON.stringify([projectId, chatId])

function chatForFile(filePath: string, projectId: string): ResolveChatResult {
  let binding = files.get(filePath)
  if (!binding) {
    binding = { projectId, chatId: `chat-${++chatCounter}` }
    files.set(filePath, binding)
    pathByChat.set(chatKey(projectId, binding.chatId), filePath)
  }
  return { ...binding }
}

export const projectApi = {
  async resolveChat({ filePath, tempChatId }): Promise<ResolveChatResult> {
    if (!filePath) {
      return { projectId: DEFAULT_PROJECT, chatId: tempChatId ?? `unsaved-${crypto.randomUUID()}` }
    }
    return chatForFile(filePath, DEFAULT_PROJECT)
  },

  async appendChat({ projectId, chatId, role, text, tools, attachments, scope, askedFor }) {
    const key = chatKey(projectId, chatId)
    const list = chats.get(key) ?? []
    const fileRef = pathByChat.get(key)
    list.push({
      seq: (list[list.length - 1]?.seq ?? 0) + 1,
      ts: nowIso(),
      role,
      text,
      ...(fileRef ? { fileRef } : {}),
      ...(tools ? { tools } : {}),
      ...(attachments ? { attachments } : {}),
      ...(scope ? { scope } : {}),
      ...(askedFor ? { askedFor } : {}),
    })
    chats.set(key, list)
  },

  async loadChat({ projectId, chatId, limit }) {
    const list = chats.get(chatKey(projectId, chatId)) ?? []
    return limit && limit > 0 ? list.slice(-limit) : list.slice()
  },

  async rebindChat({ projectId, tempChatId, newChatId, newFilePath }) {
    const target =
      !newChatId && newFilePath
        ? chatForFile(newFilePath, projectId)
        : { projectId, chatId: newChatId || tempChatId }
    const from = chatKey(projectId, tempChatId)
    const to = chatKey(target.projectId, target.chatId)
    if (from === to) return target
    const moved = chats.get(from)
    if (moved) {
      const existing = chats.get(to)
      if (existing) {
        let seq = existing.at(-1)?.seq ?? 0
        for (const message of moved) existing.push({ ...message, seq: ++seq })
      } else chats.set(to, moved)
      chats.delete(from)
    }
    return target
  },
} satisfies ProjectApi
