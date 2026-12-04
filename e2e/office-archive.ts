import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import JSZip from 'jszip'

export async function archiveText(path: string, name: string): Promise<string> {
  const zip = await JSZip.loadAsync(await readFile(path))
  const entry = zip.file(name)
  if (!entry) throw new Error(`Missing archive entry: ${name}`)
  return entry.async('string')
}

export function sheetXml(path: string): Promise<string> {
  return archiveText(path, 'xl/worksheets/sheet1.xml')
}

export async function archiveListing(path: string): Promise<string> {
  return Object.keys((await JSZip.loadAsync(await readFile(path))).files).join('\n')
}

export async function addArchiveText(path: string, name: string, text: string): Promise<void> {
  const zip = await JSZip.loadAsync(await readFile(path))
  zip.file(name, text)
  await writeFile(path, await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }))
}

export async function zipFixture(directory: string, out: string): Promise<void> {
  const zip = new JSZip()
  async function visit(parent: string): Promise<void> {
    for (const entry of await readdir(join(directory, parent), { withFileTypes: true })) {
      const name = parent ? `${parent}/${entry.name}` : entry.name
      if (entry.isDirectory()) {
        zip.folder(name)
        await visit(name)
      } else if (entry.isFile()) zip.file(name, await readFile(join(directory, name)))
    }
  }
  await visit('')
  await writeFile(out, await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }))
}
