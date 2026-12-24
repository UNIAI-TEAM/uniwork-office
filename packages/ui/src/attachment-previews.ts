import { useEffect, useRef, useState } from 'react'

interface Attachment {
  path: string
  ext: string
}
interface Message {
  attachments?: readonly Attachment[] | undefined
}
interface Options {
  attachments: readonly Attachment[]
  chat: readonly Message[]
  history?: readonly Message[] | undefined
  imageExtensions: ReadonlySet<string>
  readImage: (path: string) => Promise<{ ok: boolean; mime?: string; base64?: string }>
}
const empty: readonly Message[] = []

/** The editor owns file access. This hook retains thumbnails only while their attachment is in view. */
export function useAttachmentPreviews({
  attachments,
  chat,
  history = empty,
  imageExtensions,
  readImage,
}: Options) {
  const [previews, setPreviews] = useState<Record<string, string>>({})
  const requests = useRef(new Map<string, symbol>())
  useEffect(() => {
    const pending = requests.current
    return () => pending.clear()
  }, [])
  useEffect(() => {
    const pending = requests.current
    const wanted = new Set<string>()
    const add = (items?: readonly Attachment[]) => {
      if (items) for (const a of items) if (imageExtensions.has(a.ext)) wanted.add(a.path)
    }
    add(attachments)
    for (const message of chat) add(message.attachments)
    for (const message of history) add(message.attachments)

    const removed = [...pending.keys()].filter((path) => !wanted.has(path))
    if (removed.length) {
      for (const path of removed) pending.delete(path)
      setPreviews((previous) => {
        if (!removed.some((path) => Object.hasOwn(previous, path))) return previous
        const next = { ...previous }
        for (const path of removed) delete next[path]
        return next
      })
    }
    for (const path of wanted) {
      if (pending.has(path)) continue
      const ticket = Symbol()
      pending.set(path, ticket)
      // Re-attaching the same path starts a different read. A late reply must
      // neither paint its old bytes nor clear the newer read's retry marker.
      void Promise.resolve().then(async () => {
        if (pending.get(path) !== ticket) return
        try {
          const result = await readImage(path)
          if (pending.get(path) === ticket && result.ok && result.mime && result.base64) {
            const url = 'data:' + result.mime + ';base64,' + result.base64
            setPreviews((previous) => ({ ...previous, [path]: url }))
          }
        } catch {
          if (pending.get(path) === ticket) pending.delete(path)
        }
      })
    }
  }, [attachments, chat, history, imageExtensions, readImage])
  return previews
}
