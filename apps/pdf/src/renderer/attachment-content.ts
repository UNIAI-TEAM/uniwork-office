import { useEffect, useState } from 'react'
import type { PDFDocumentProxy } from 'pdfjs-dist'

type Source = Pick<PDFDocumentProxy, 'getAttachments' | 'getAttachmentContent'>
type Files = Map<string, Uint8Array>

/** Names in the embedded-file tree are the export/remove keys, not display filenames. */
export async function readAttachments(doc: Source, signal: AbortSignal): Promise<Files> {
  const files: Files = new Map()
  for (const [name, entry] of (await doc.getAttachments()) ?? []) {
    if (signal.aborted) break
    const bytes = entry.content ?? (await doc.getAttachmentContent(name))
    if (bytes) files.set(name, bytes)
  }
  return files
}

/** Only the attachments panel needs the decoded payloads. Pending add/remove edits live in App. */
export function useAttachmentContent(doc: Source | null, visible: boolean) {
  const [result, setResult] = useState<{ doc: Source; files: Files; error?: string } | null>(null)
  useEffect(() => {
    setResult(null)
    if (!doc || !visible) return
    const abort = new AbortController()
    void readAttachments(doc, abort.signal).then(
      (files) => {
        if (!abort.signal.aborted) setResult({ doc, files })
      },
      (error: unknown) => {
        if (!abort.signal.aborted) setResult({ doc, files: new Map(), error: String(error) })
      },
    )
    return () => abort.abort()
  }, [doc, visible])
  return visible && result?.doc === doc ? result : null
}

/** btoa takes a binary string. Work in complete triples so independently encoded chunks join. */
export function attachmentBase64(bytes: Uint8Array): string {
  const chunks: string[] = []
  for (let i = 0; i < bytes.length; i += 24_576)
    chunks.push(btoa(String.fromCharCode(...bytes.subarray(i, i + 24_576))))
  return chunks.join('')
}
