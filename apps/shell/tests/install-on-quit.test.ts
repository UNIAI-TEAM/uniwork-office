import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { createInstallOnQuit } from '../src/main/install-on-quit'

// The real installer cannot be run here: what is held is the order around it.
describe('installing an update', () => {
  const rig = () => {
    const order: string[] = []
    const gate = createInstallOnQuit(() => order.push('quit asked'))
    const install = vi.fn(() => void order.push('installer'))
    return { gate, install, order }
  }

  it('asks for the quit first and hands the installer over only once everything closed', () => {
    const { gate, install, order } = rig()
    gate.request(install)
    expect(order).toEqual(['quit asked'])
    order.push('every question answered, locks released')
    gate.take()!()
    expect(order).toEqual(['quit asked', 'every question answered, locks released', 'installer'])
    expect(gate.take()).toBeNull()
  })

  it('is called off by one "stay"', () => {
    const { gate, install } = rig()
    gate.request(install)
    gate.callOff()
    expect(gate.take()).toBeNull()
    expect(install).not.toHaveBeenCalled()
  })

  // index.ts cannot be loaded in a test: what it wires is read from its source
  it('is wired to the quit the close guards answer, after the locks', () => {
    const index = readFileSync(new URL('../src/main/index.ts', import.meta.url), 'utf8')
    const willQuit = index.slice(index.indexOf("app.on('will-quit'"))
    expect(willQuit.indexOf('releaseAllEditLocks')).toBeGreaterThan(-1)
    expect(willQuit.indexOf('installOnQuit.take()')).toBeGreaterThan(
      willQuit.indexOf('releaseAllEditLocks'),
    )
    expect(index).toMatch(/function clearQuitInFlight\(\)[^}]*installOnQuit\.callOff\(\)/)
    expect(index).toMatch(/autoUpdateCheckEnabled,\s+installOnQuit\.request,/)
  })
})
