import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { closeAndSaveVideo, launchShell } from './helpers'

/**
 * The shell window remembers its position and size across sessions: a moved
 * and resized window comes back at the same
 * geometry after a restart, and a saved position no display can show — an
 * unplugged monitor — is discarded instead of opening off-screen.
 *
 * The geometry is written to userData/app-settings.json, the file the issue
 * names, so the saved state is asserted there; the restored state is read off
 * the live window in the main process.
 */

const BOUNDS = { x: 100, y: 80, width: 900, height: 600 }
const SAVED_KEY = 'windowBounds'

/** The saved window state on disk; {} while absent so polls keep retrying. */
function savedBounds(userDataDir: string): Record<string, unknown> {
  try {
    const settings = JSON.parse(readFileSync(join(userDataDir, 'app-settings.json'), 'utf8')) as {
      [SAVED_KEY]?: unknown
    }
    const bounds = settings[SAVED_KEY]
    return typeof bounds === 'object' && bounds !== null ? (bounds as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

test.describe('shell: window bounds across sessions', () => {
  test('a moved and resized window reopens at the same geometry', async () => {
    const first = await launchShell({ onboardingSeen: true, videoDir: 'window-bounds' })
    const windows = process.platform === 'win32'
    let expected: { normal: Electron.Rectangle; client: number[]; nudge: number }
    try {
      expected = await first.app.evaluate(({ BrowserWindow }, bounds) => {
        const win = BrowserWindow.getAllWindows()[0]!
        win.setBounds(bounds)
        const [minWidth, minHeight] = win.getMinimumSize()
        const windows = process.platform === 'win32'
        // On fractional-DPI Windows an overlay frame's normal DIP bounds can differ
        // from the resize request. Obtain the exact native result independently.
        const probe = new BrowserWindow({
          ...bounds,
          show: false,
          ...(windows
            ? {
                minWidth,
                minHeight,
                titleBarStyle: 'hidden',
                titleBarOverlay: { height: 40 },
                autoHideMenuBar: true,
              }
            : {}),
        })
        try {
          probe.showInactive()
          if (windows) probe.setBounds(bounds)
          return {
            normal: windows ? probe.getNormalBounds() : bounds,
            client: probe.getContentSize(),
            // macOS can shift a newly constructed window sideways; keep the original
            // native constructor probe for that offset.
            nudge: probe.getBounds().x - bounds.x,
          }
        } finally {
          probe.destroy()
        }
      }, BOUNDS)
      expect(expected.normal.x).toBe(BOUNDS.x)
      expect(expected.normal.y).toBe(BOUNDS.y)
      expect(Math.abs(expected.nudge)).toBeLessThan(200)
      await expect
        .poll(() => savedBounds(first.userDataDir))
        .toMatchObject({
          ...expected.normal,
          maximized: false,
          ...(windows ? { clientSize: expected.client } : {}),
        })
    } finally {
      await closeAndSaveVideo(first, 'window-bounds-close')
    }

    // Repeating the Windows restore catches growth that appears only after closing again.
    for (let i = 0; i < (windows ? 2 : 1); i++) {
      const next = await launchShell({ userDataDir: first.userDataDir, videoDir: 'window-bounds' })
      try {
        const restored = await next.app.evaluate(({ BrowserWindow }) => {
          const win = BrowserWindow.getAllWindows()[0]!
          return {
            normal: win.getNormalBounds(),
            client: win.getContentSize(),
            maximized: win.isMaximized(),
          }
        })
        expect(restored.normal).toEqual({ ...expected.normal, x: BOUNDS.x + expected.nudge })
        expect(restored.maximized).toBe(false)
        if (windows) expect(restored.client).toEqual(expected.client)
      } finally {
        await closeAndSaveVideo(next, 'window-bounds-restore-' + i)
      }
    }
  })

  test('a saved position on a monitor that is gone falls back to the default placement', async () => {
    // a position far off any real display, as if saved on an unplugged monitor
    const launched = await launchShell({
      onboardingSeen: true,
      videoDir: 'window-bounds',
      settings: { [SAVED_KEY]: { x: 9000, y: 9000, width: 900, height: 600, maximized: false } },
    })
    try {
      const opened = await launched.app.evaluate(({ BrowserWindow, screen }) => {
        const win = BrowserWindow.getAllWindows()[0]
        return {
          bounds: { ...win.getNormalBounds() },
          areas: screen.getAllDisplays().map((display) => display.workArea),
        }
      })
      // the lost position was discarded — the window opens on a display
      expect(opened.bounds.x).not.toBe(9000)
      const onSomeDisplay = opened.areas.some(
        (area) =>
          opened.bounds.x < area.x + area.width &&
          opened.bounds.x + opened.bounds.width > area.x &&
          opened.bounds.y < area.y + area.height &&
          opened.bounds.y + opened.bounds.height > area.y,
      )
      expect(onSomeDisplay).toBe(true)
    } finally {
      await closeAndSaveVideo(launched, 'window-bounds-offscreen')
    }
  })
})
