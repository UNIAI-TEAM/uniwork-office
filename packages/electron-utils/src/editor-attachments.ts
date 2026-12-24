import { statSync } from 'node:fs'
import { basename } from 'node:path'

interface AttachmentMeta {
  path: string
  name: string
  ext: string
  sizeBytes: number
}

type MessageKey =
  | 'errUnsupportedExt'
  | 'errNotFile'
  | 'errTooLarge'
  | 'errImageTooLarge'
  | 'errUnreadable'
  | 'errFileTooLarge'
  | 'errParseFailed'

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string

export const ATTACHMENT_IMAGE_MAX_BYTES = 5 * 1024 * 1024
const ATTACHMENT_MAX_BYTES = 50 * 1024 * 1024

/** A separate cache and extension set per editor, including when hosted together in Shell.
 * IPC permission checks stay at the caller, before text extraction.
 */
export function createEditorAttachments(
  imageExts: ReadonlySet<string>,
  tm: Translate,
  parseFileToText: (
    path: string,
  ) => Promise<{ ok: boolean; kind: string; text?: string; error?: string }>,
) {
  const extensions = new Set([
    'txt',
    'md',
    'markdown',
    'csv',
    'tsv',
    'json',
    'yaml',
    'yml',
    'xml',
    'html',
    'htm',
    'log',
    'js',
    'ts',
    'tsx',
    'jsx',
    'py',
    'java',
    'c',
    'h',
    'cpp',
    'go',
    'rs',
    'rb',
    'sh',
    'sql',
    'css',
    'doc',
    'docx',
    'pdf',
    'pptx',
    'ppt',
    'xlsx',
    'xlsm',
    'xls',
    ...imageExts,
  ])
  const attachmentTextCache = new Map<string, { stamp: string; text: Promise<string> }>()

  function statAttachment(filePath: string): { meta?: AttachmentMeta; error?: string } {
    const name = basename(filePath)
    const ext = name.split('.').pop()?.toLowerCase() ?? ''
    if (!extensions.has(ext)) return { error: `${name}: ${tm('errUnsupportedExt', { ext })}` }
    try {
      const stat = statSync(filePath)
      if (!stat.isFile()) return { error: `${name}: ${tm('errNotFile')}` }
      if (stat.size > ATTACHMENT_MAX_BYTES) {
        return {
          error: `${name}: ${tm('errTooLarge', { mb: Math.round(ATTACHMENT_MAX_BYTES / 1024 / 1024) })}`,
        }
      }
      if (imageExts.has(ext) && stat.size > ATTACHMENT_IMAGE_MAX_BYTES) {
        return { error: `${name}: ${tm('errImageTooLarge')}` }
      }
      return { meta: { path: filePath, name, ext, sizeBytes: stat.size } }
    } catch {
      return { error: `${name}: ${tm('errUnreadable')}` }
    }
  }

  function collectAttachments(paths: string[]) {
    const accepted: AttachmentMeta[] = []
    const rejected: string[] = []
    for (const p of paths) {
      const { meta, error } = statAttachment(p)
      if (meta) accepted.push(meta)
      else if (error) rejected.push(error)
    }
    return { accepted, rejected }
  }

  async function extractAttachmentText(filePath: string): Promise<string> {
    const stat = statSync(filePath, { bigint: true })
    if (stat.size > ATTACHMENT_MAX_BYTES) throw new Error(tm('errFileTooLarge'))
    // A replacement may deliberately preserve size and mtime (for example a restored copy).
    const stamp = `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`
    const cached = attachmentTextCache.get(filePath)
    if (cached?.stamp === stamp) return cached.text

    const text = parseFileToText(filePath).then((parsed) => {
      if (!parsed.ok || parsed.kind !== 'text' || parsed.text == null)
        throw new Error(parsed.error ?? tm('errParseFailed'))
      return parsed.text
    })
    attachmentTextCache.set(filePath, { stamp, text })
    if (attachmentTextCache.size > 8) {
      const oldest = attachmentTextCache.keys().next().value
      if (oldest !== undefined) attachmentTextCache.delete(oldest)
    }
    try {
      return await text
    } catch (error) {
      // A newer file version may already be in the cache when this read fails.
      if (attachmentTextCache.get(filePath)?.text === text) attachmentTextCache.delete(filePath)
      throw error
    }
  }

  return { extensions, collectAttachments, extractAttachmentText }
}
