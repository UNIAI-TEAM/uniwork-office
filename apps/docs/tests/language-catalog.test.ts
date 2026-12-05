import { expect, it } from 'vitest'
import { buildLanguageTable } from '@genoffice/i18n'
import { readStrings } from '../src/renderer/i18n/dictionary'
import { setModuleLang, t } from '../src/renderer/i18n/locale'

it('shares loaded rows with the ordinary writable catalog when a caller requests it', async () => {
  const first = readStrings('vi')
  expect(readStrings('vi')).toBe(first)
  const { strings } = await import('../src/renderer/i18n/strings')
  expect(Object.keys(strings)).toEqual(Object.keys(buildLanguageTable((lang) => lang)))
  expect(strings.vi).toBe(first)
  setModuleLang('vi')
  try {
    strings.vi = { ...first, appReady: '' }
    expect(t('appReady')).toBe('')
    expect(readStrings('vi')).toBe(strings.vi)
  } finally {
    strings.vi = first
    setModuleLang('zh')
  }
})
