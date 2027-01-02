/** A drawing grid set while the document is read-only is not written into the file. */
import JSZip from 'jszip'
import { expect, it } from 'vitest'
import { hashProtectionPassword, parseDocx, saveDocx } from '@genoffice/docx-engine'
import { buildDocx } from '../../../packages/docx-engine/tests/helpers/build-docx'
import { t } from '../src/renderer/i18n/locale'
import { mountAppOn, until } from './helpers/mount-app'

async function locked(): Promise<Uint8Array> {
  const parsed = await parseDocx(
    await buildDocx({ bodyXml: '<w:p><w:r><w:t>Terms</w:t></w:r></w:p>' }),
  )
  return saveDocx(
    parsed,
    parsed.blocks.map((b) => ({ kind: 'original' as const, docxIndex: b.docxIndex! })),
    { writeProtection: await hashProtectionPassword('m0dify', 1000) },
  )
}

const button = (label: string) =>
  [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === label)

it('keeps a password-to-modify document clean', async () => {
  let menu!: (command: string) => void
  const written: unknown[][] = []
  const save = async (...args: unknown[]) => {
    written.push(args)
    return { ok: false }
  }
  const app = await mountAppOn(await locked(), {
    onMenuCommand: (run: typeof menu) => {
      menu = run
      return () => {}
    },
    saveDocx: save,
    saveDocxAs: save,
  })
  try {
    await until(() => button(t('appOpenReadOnly')))
    button(t('appOpenReadOnly'))!.click()
    await until(() => !app.editor.isEditable && !button(t('appOpenReadOnly')))
    button(t('ribbonTabView'))!.click()
    await until(() => button(t('ribbonDocGridDrawing')))
    if (!button(t('ribbonDocGridDrawing'))!.disabled) {
      button(t('ribbonDocGridDrawing'))!.click()
      await until(() => document.querySelector('input[name="hSpacing"]'))
      const input = document.querySelector('input[name="hSpacing"]') as HTMLInputElement
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '30')
      input.dispatchEvent(new Event('input', { bubbles: true }))
      input.form!.requestSubmit()
      await until(() => !document.querySelector('input[name="hSpacing"]'))
    }
    await new Promise((resolve) => setTimeout(resolve, 50))
    menu('save')
    await new Promise((resolve) => setTimeout(resolve, 500))
    for (const args of written)
      for (const arg of args)
        if (ArrayBuffer.isView(arg) || arg instanceof ArrayBuffer) {
          const zip = await JSZip.loadAsync(arg as Uint8Array)
          const settings = (await zip.file('word/settings.xml')?.async('string')) ?? ''
          expect(settings).not.toContain('drawingGridHorizontalSpacing')
        }
    expect(document.querySelector('style[data-drawing-grid]')).toBeNull()
  } finally {
    app.close()
  }
}, 60_000)
