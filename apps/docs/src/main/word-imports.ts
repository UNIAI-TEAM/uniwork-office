import { basename, join } from 'node:path'
import { readFile, readdir, stat } from 'node:fs/promises'
import { buildThmx, readThemeFileXml, themeOfXml } from '@genoffice/docx-engine'

export interface WordImportHost {
  directory(): string
  chooseOpen(wcId: number, kind: 'combine' | 'theme'): Promise<string | null>
  chooseSave(wcId: number, defaultPath: string): Promise<string | null>
  blocked(wcId: number, path?: string | null): boolean
  targetAllowed(wcId: number, path: string): boolean
  write(path: string, bytes: Uint8Array): Promise<void>
}
const MAX_IMPORT_BYTES = 128 * 1024 * 1024
const MAX_THEME_XML = 4 * 1024 * 1024
const THEME = /\.thmx$/i

/** Picker-owned reads do not register a writer, adopt passwords, or change the open document. */
export function createWordImports(host: WordImportHost) {
  const read = async (path: string) => {
    const info = await stat(path)
    if (!info.isFile() || info.size > MAX_IMPORT_BYTES)
      throw new Error('File is too large or unavailable')
    return new Uint8Array(await readFile(path))
  }
  return {
    async pick(wcId: number, kind: 'combine' | 'theme') {
      if (host.blocked(wcId)) return null
      const path = await host.chooseOpen(wcId, kind)
      if (
        !path ||
        host.blocked(wcId, path) ||
        !(kind === 'combine' ? /\.docx$/i : /\.(thmx|docx|dotx)$/i).test(path)
      )
        return null
      const bytes = await read(path)
      if (host.blocked(wcId, path)) return null
      if (kind === 'combine') return { name: basename(path), data: bytes.buffer as ArrayBuffer }
      const xml = await readThemeFileXml(bytes)
      return { name: basename(path), xml }
    },
    async list(wcId: number) {
      if (host.blocked(wcId)) return []
      let names: string[]
      try {
        names = await readdir(host.directory())
      } catch {
        return []
      }
      const entries: Array<{ name: string; xml: string }> = []
      for (const name of names
        .filter((name) => THEME.test(name) && !name.startsWith('.') && !name.startsWith('~$'))
        .sort()
        .slice(0, 200)) {
        try {
          const path = join(host.directory(), name)
          if (host.blocked(wcId, path)) continue
          const xml = await readThemeFileXml(await read(path))
          if (xml && xml.length <= MAX_THEME_XML && themeOfXml(xml) && !host.blocked(wcId, path))
            entries.push({ name, xml })
        } catch {
          /* an unavailable theme does not hide the rest of the library */
        }
      }
      return entries
    },
    async save(wcId: number, defaultName: string, xml: unknown, sourcePath: string | null) {
      if (
        host.blocked(wcId, sourcePath) ||
        typeof xml !== 'string' ||
        xml.length > MAX_THEME_XML ||
        !themeOfXml(xml)
      )
        return { ok: false }
      const stem = basename(defaultName || 'Theme').replace(/\.(?:thmx|docx|dotx)$/i, '')
      const target = await host.chooseSave(wcId, join(host.directory(), `${stem}.thmx`))
      if (
        !target ||
        !THEME.test(target) ||
        host.blocked(wcId, sourcePath) ||
        !host.targetAllowed(wcId, target)
      )
        return { ok: false }
      const bytes = await buildThmx(xml, basename(target).replace(THEME, ''))
      if (host.blocked(wcId, sourcePath) || !host.targetAllowed(wcId, target)) return { ok: false }
      await host.write(target, bytes)
      return { ok: true, path: target }
    },
  }
}
