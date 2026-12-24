import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * `save-keeps-caret-marks.test.ts` covers the helper. These assertions pin the
 * wiring inside saveOnce(), because that is where the defect actually lived:
 * with the restore call removed the whole helper suite still passes, yet the
 * autosave still eats the user's font.
 */

const SRC = join(__dirname, '../src/renderer')
const fileActions = (): string => readFileSync(join(SRC, 'file-actions.ts'), 'utf8')

describe('saveOnce caret-mark wiring', () => {
  it('snapshots the caret marks live, right before the doc is replaced', () => {
    const src = fileActions()
    const rewrite = src.indexOf('if (!unchanged) {', src.indexOf('async function saveOnce('))
    const snapshot = src.indexOf('caretMarksSnapshot(editor)', rewrite)
    const setContent = src.indexOf('rebaseSavedContent(editor.state, savedDoc)', rewrite)
    expect(snapshot).toBeGreaterThan(rewrite)
    // taken after the save awaited, so a font picked during the save is the
    // one that comes back — and before the replacement that would drop it
    expect(snapshot).toBeLessThan(setContent)
  })

  it('restores the marks after the rebase, inside the rewrite branch only', () => {
    const src = fileActions()
    const rewrite = src.indexOf('if (!unchanged) {')
    const setContent = src.indexOf('rebaseSavedContent(editor.state, savedDoc)', rewrite)
    const restore = src.indexOf('restoreMarksAfterDocRewrite(editor, caretMarks)', rewrite)
    expect(rewrite).toBeGreaterThan(-1)
    expect(setContent).toBeGreaterThan(rewrite)
    // after the replacement, and before the branch closes — the equal-doc path
    // must stay untouched so undo history, caret and scroll keep surviving
    expect(restore).toBeGreaterThan(setContent)
    const branchEnd = src.indexOf('ctx.setDocCss(', restore)
    expect(restore).toBeLessThan(branchEnd)
  })

  it('keeps annotation marks out of the snapshot', () => {
    // FORMAT_MARKS is the filter; without it a restored comment mark would
    // extend the comment onto whatever the user types next
    const src = fileActions()
    expect(src).toContain('FORMAT_MARKS')
    expect(src).toContain('serializeMarks')
  })
})
