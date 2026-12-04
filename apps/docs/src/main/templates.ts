import { readdir, readFile, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import {
  docxAsTemplate,
  templateAsDocx,
  templateThumbnail,
  withTemplateThumbnail,
} from '@genoffice/docx-engine'
import type { OpenDocxResult, TemplateEntry, TemplatePreviewRect } from '../shared/ipc'

const TEMPLATE_FILE = /\.(dotx|docx)$/i
const MAX_OPEN_BYTES = 512 * 1024 * 1024
const MAX_THUMBNAIL_BYTES = 2 * 1024 * 1024

export interface TemplateFilesHost {
  directory(): string
  chooseOpen(wcId: number): Promise<string | null>
  chooseSave(wcId: number, defaultPath: string): Promise<string | null>
  blocked(wcId: number, sourcePath?: string | null): boolean
  targetAllowed(wcId: number, target: string): boolean
  openBytes(wcId: number, path: string): Promise<Uint8Array>
  encrypted(bytes: Uint8Array): boolean
  decrypt(bytes: Uint8Array, password: string): Promise<Uint8Array>
  handOff(bytes: Uint8Array): string
  materialize(bytes: Uint8Array): Promise<Uint8Array>
  protectCopy(wcId: number, sourcePath: string | null, bytes: Uint8Array): Uint8Array
  write(path: string, bytes: Uint8Array): Promise<void>
  capturePreview?(wcId: number, rect: TemplatePreviewRect): Promise<Uint8Array | null>
}

/** Only a finite, bounded rectangle of the requesting document's own surface. */
export function templatePreviewRect(value: unknown): TemplatePreviewRect | null {
  if (!value || typeof value !== 'object') return null
  const rect = value as TemplatePreviewRect
  if (
    ![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) ||
    rect.x < 0 ||
    rect.y < 0 ||
    rect.width <= 0 ||
    rect.height <= 0 ||
    rect.x + rect.width > 16384 ||
    rect.y + rect.height > 16384
  )
    return null
  return {
    x: Math.round(rect.x),
    y: Math.round(rect.y),
    width: Math.max(1, Math.round(rect.width)),
    height: Math.max(1, Math.round(rect.height)),
  }
}

/** The gallery reads ordinary templates; opening one never grants a write to its source. */
export function createTemplateFiles(host: TemplateFilesHost) {
  const pending = new Map<number, string>()
  const result = (bytes: Uint8Array, path: string): OpenDocxResult => ({
    path: '',
    name: basename(path),
    dataUrl: host.handOff(bytes),
    hash: '',
    template: true,
  })
  const read = async (wcId: number, path: string) => {
    const info = await stat(path)
    if (!info.isFile() || info.size > MAX_OPEN_BYTES)
      throw new Error('Template is too large or unavailable')
    return host.openBytes(wcId, path)
  }
  return {
    release(wcId: number) {
      pending.delete(wcId)
    },
    async list(): Promise<TemplateEntry[]> {
      let names: string[]
      try {
        names = await readdir(host.directory())
      } catch {
        return []
      }
      const entries: TemplateEntry[] = []
      for (const name of names
        .filter((n) => TEMPLATE_FILE.test(n) && !n.startsWith('~$') && !n.startsWith('.'))
        .sort()
        .slice(0, 200)) {
        const entry: TemplateEntry = { name }
        try {
          const path = join(host.directory(), name)
          const info = await stat(path)
          if (!info.isFile()) continue
          if (info.size <= MAX_OPEN_BYTES) {
            const thumbnail = await templateThumbnail(new Uint8Array(await readFile(path)))
            if (thumbnail && thumbnail.data.length <= MAX_THUMBNAIL_BYTES) {
              entry.thumbnail = `data:${thumbnail.mime};base64,${Buffer.from(thumbnail.data).toString('base64')}`
            }
          }
        } catch {
          /* an unreadable preview does not hide the template */
        }
        entries.push(entry)
      }
      return entries
    },
    async open(wcId: number, name?: string): Promise<OpenDocxResult> {
      pending.delete(wcId)
      if (host.blocked(wcId)) return null
      if (
        name !== undefined &&
        (typeof name !== 'string' || name !== basename(name) || !TEMPLATE_FILE.test(name))
      )
        return null
      const path = name === undefined ? await host.chooseOpen(wcId) : join(host.directory(), name)
      if (!path || !TEMPLATE_FILE.test(path) || host.blocked(wcId, path)) return null
      const bytes = await read(wcId, path)
      if (host.blocked(wcId, path)) return null
      if (host.encrypted(bytes)) {
        pending.set(wcId, path)
        return { needsPassword: true, path, name: basename(path), template: true }
      }
      return result(bytes, path)
    },
    async decrypt(wcId: number, password: string): Promise<OpenDocxResult> {
      const path = pending.get(wcId)
      if (!path || typeof password !== 'string' || !password || host.blocked(wcId, path))
        return null
      const bytes = await host.decrypt(await read(wcId, path), password)
      if (bytes.length > MAX_OPEN_BYTES || host.blocked(wcId, path)) return null
      return result(bytes, path)
    },
    async save(
      wcId: number,
      defaultName: string,
      data: ArrayBuffer,
      sourcePath: string | null,
      preview?: unknown,
      printedPreview?: unknown,
    ) {
      if (host.blocked(wcId, sourcePath)) return { ok: false }
      const rect = templatePreviewRect(preview)
      // Capture before the native save dialog, from the sender only. Failure must not prevent saving.
      const captured =
        rect && host.capturePreview ? await host.capturePreview(wcId, rect).catch(() => null) : null
      const printed =
        printedPreview instanceof ArrayBuffer &&
        printedPreview.byteLength > 3 &&
        printedPreview.byteLength <= MAX_THUMBNAIL_BYTES
          ? new Uint8Array(printedPreview)
          : null
      const thumbnail =
        captured ??
        (printed?.[0] === 0xff &&
        printed[1] === 0xd8 &&
        printed[printed.length - 2] === 0xff &&
        printed[printed.length - 1] === 0xd9
          ? printed
          : null)
      if (host.blocked(wcId, sourcePath)) return { ok: false }
      const stem = basename(String(defaultName || '')).replace(/\.(docx|dotx)$/i, '') || 'Template'
      const target = await host.chooseSave(wcId, join(host.directory(), `${stem}.dotx`))
      if (
        !target ||
        !/\.dotx$/i.test(target) ||
        host.blocked(wcId, sourcePath) ||
        !host.targetAllowed(wcId, target)
      )
        return { ok: false }
      // A template copy is always a new package declaration. Do not carry a stale first-page preview.
      const materialized = await host.materialize(new Uint8Array(data))
      let bytes = await docxAsTemplate(await templateAsDocx(materialized))
      if (thumbnail && thumbnail.length > 0 && thumbnail.length <= MAX_THUMBNAIL_BYTES)
        bytes = await withTemplateThumbnail(bytes, thumbnail)
      if (host.blocked(wcId, sourcePath) || !host.targetAllowed(wcId, target)) return { ok: false }
      await host.write(target, host.protectCopy(wcId, sourcePath, bytes))
      return { ok: true, path: target }
    },
  }
}
