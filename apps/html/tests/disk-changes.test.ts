import { describe, expect, it, vi } from 'vitest'
import { createHtmlDiskChanges, type DiskNotice } from '../src/renderer/disk-changes'

function fixture() {
  const state = {
    path: '/page.html',
    enabled: true,
    dirty: false,
    saving: false,
    revision: 0,
    notice: null as DiskNotice,
  }
  const read = vi.fn(async () => '<p>External edit</p>')
  const acknowledge = vi.fn()
  const reload = vi.fn()
  const error = vi.fn()
  const disk = createHtmlDiskChanges({
    path: () => state.path,
    enabled: () => state.enabled,
    dirty: () => state.dirty,
    saving: () => state.saving,
    revision: () => state.revision,
    read,
    acknowledge,
    reload,
    error,
    notice: (notice) => {
      state.notice = notice
    },
  })
  disk.loaded('<p>Original</p>')
  return { state, disk, read, acknowledge, reload, error }
}

describe('HTML external local-file choices', () => {
  it('reloads a clean file and acknowledges only after installing its contents', async () => {
    const f = fixture()
    await f.disk.changed(f.state.path)
    expect(f.reload).toHaveBeenCalledWith('<p>External edit</p>')
    expect(f.reload.mock.invocationCallOrder[0]).toBeLessThan(
      f.acknowledge.mock.invocationCallOrder[0]!,
    )
    expect(f.state.notice).toBeNull()
  })
  it('keeps a dirty draft, refuses autosave, and does not acknowledge an undecided conflict', async () => {
    const f = fixture()
    f.state.dirty = true
    await f.disk.changed(f.state.path)
    expect(f.state.notice).toBe('changed')
    expect(f.reload).not.toHaveBeenCalled()
    expect(f.acknowledge).not.toHaveBeenCalled()
    expect(f.disk.canSave('save')).toBe(false)
    expect(f.state.notice).toBe('conflict')
    expect(f.disk.canSave('saveAs')).toBe(true)
    // A cancelled Save As never calls loaded, so it cannot dismiss the choice.
    expect(f.disk.canSave('save')).toBe(false)
  })
  it('lets the reader keep their draft and revokes that choice on a subsequent disk edit', async () => {
    const f = fixture()
    f.state.dirty = true
    await f.disk.changed(f.state.path)
    expect(f.disk.keepMine()).toBe(true)
    expect(f.disk.overwrite).toBe(true)
    expect(f.disk.canSave('save')).toBe(true)
    f.read.mockResolvedValue('<p>Another external edit</p>')
    await f.disk.changed(f.state.path)
    expect(f.disk.overwrite).toBe(false)
    expect(f.disk.canSave('save')).toBe(false)
  })
  it('reload discards the draft only after a successful explicit read', async () => {
    const f = fixture()
    f.state.dirty = true
    await f.disk.changed(f.state.path)
    f.read.mockRejectedValueOnce(new Error('File temporarily unavailable'))
    await f.disk.reload()
    expect(f.state.notice).toBe('changed')
    expect(f.acknowledge).not.toHaveBeenCalled()
    expect(f.reload).not.toHaveBeenCalled()
    await f.disk.reload()
    expect(f.reload).toHaveBeenCalledOnce()
    expect(f.state.notice).toBeNull()
  })
  it('checks dirtiness again after an asynchronous read', async () => {
    const f = fixture()
    let finish!: (text: string) => void
    f.read.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve
      }),
    )
    const pending = f.disk.changed(f.state.path)
    f.state.dirty = true
    finish('<p>External edit</p>')
    await pending
    expect(f.reload).not.toHaveBeenCalled()
    expect(f.state.notice).toBe('changed')
  })
  it('ignores stale reads after a rename, save or release', async () => {
    for (const action of ['rename', 'save', 'release']) {
      const f = fixture()
      let finish!: (text: string) => void
      f.read.mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve
        }),
      )
      const pending = f.disk.changed(f.state.path)
      if (action === 'rename') f.state.path = '/renamed.html'
      else if (action === 'save') f.disk.loaded('<p>Saved</p>')
      else f.disk.cancelRead()
      finish('<p>Stale</p>')
      await pending
      expect(f.reload).not.toHaveBeenCalled()
      expect(f.acknowledge).not.toHaveBeenCalled()
    }
  })
  it('keeps edits typed while an explicitly requested reload is still reading', async () => {
    const f = fixture()
    let finish!: (text: string) => void
    f.read.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve
      }),
    )
    const pending = f.disk.reload()
    f.state.revision++
    finish('<p>External edit</p>')
    await pending
    expect(f.reload).not.toHaveBeenCalled()
    expect(f.state.notice).toBe('changed')
    expect(f.acknowledge).not.toHaveBeenCalled()
  })
  it('does not watch managed copies or replace contents while saving', async () => {
    const f = fixture()
    f.state.enabled = false
    await f.disk.changed(f.state.path)
    expect(f.read).not.toHaveBeenCalled()
    f.state.enabled = true
    f.state.saving = true
    await f.disk.changed(f.state.path)
    expect(f.state.notice).toBe('changed')
    expect(f.disk.keepMine()).toBe(false)
    await f.disk.reload()
    expect(f.reload).not.toHaveBeenCalled()
  })
  it('ignores own writes and clears the explicit overwrite after a successful save', async () => {
    const f = fixture()
    f.disk.loaded('<p>External edit</p>')
    await f.disk.changed(f.state.path)
    expect(f.reload).not.toHaveBeenCalled()
    expect(f.state.notice).toBeNull()
    f.disk.conflict()
    expect(f.disk.keepMine()).toBe(true)
    f.disk.loaded('<p>Saved</p>')
    expect(f.disk.overwrite).toBe(false)
  })
})
