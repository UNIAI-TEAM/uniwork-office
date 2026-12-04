import {
  accessSync,
  constants,
  existsSync,
  lstatSync,
  mkdirSync,
  readlinkSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  CLI_COMMAND,
  defaultCandidateDirs,
  inspectCliLink,
  installCliLink,
  isOurLauncher,
  pathHint,
} from '../src/install'
import { tempDir } from './helpers'

vi.mock('node:fs', async (load) => {
  const fs = await load<typeof import('node:fs')>()
  return { ...fs, accessSync: vi.fn(fs.accessSync) }
})

async function denyDirectoryWrites(dir: string) {
  const fs = await vi.importActual<typeof import('node:fs')>('node:fs')
  return vi.mocked(accessSync).mockImplementation((path, mode) => {
    if (path === dir && mode === constants.W_OK) {
      throw Object.assign(new Error('permission denied'), { code: 'EACCES' })
    }
    return fs.accessSync(path, mode)
  })
}

describe('installCliLink', () => {
  it('links into the first writable directory and is idempotent', () => {
    const dir = tempDir()
    const bin = join(dir, 'bin')
    mkdirSync(bin)
    const launcher = join(dir, 'app', 'genoffice')
    mkdirSync(join(dir, 'app'))
    writeFileSync(launcher, '#!/bin/sh\n')
    expect(inspectCliLink({ launcher, platform: 'linux', candidateDirs: [bin] }).status).toBe(
      'missing',
    )
    const first = installCliLink({ launcher, platform: 'linux', candidateDirs: [bin] })
    expect(first).toEqual({ status: 'linked', location: join(bin, CLI_COMMAND) })
    expect(readlinkSync(join(bin, CLI_COMMAND))).toBe(launcher)
    const again = installCliLink({ launcher, platform: 'linux', candidateDirs: [bin] })
    expect(again.status).toBe('present')
    expect(inspectCliLink({ launcher, platform: 'linux', candidateDirs: [bin] })).toEqual({
      status: 'present',
      location: join(bin, CLI_COMMAND),
    })
  })

  it('replaces our stale symlink but never a real file or a foreign symlink, and reports unwritable dirs with a manual command', async () => {
    const dir = tempDir()
    const bin = join(dir, 'bin')
    mkdirSync(bin)
    const launcher = join(dir, 'new-app', 'cli', 'genoffice')
    mkdirSync(join(dir, 'new-app', 'cli'), { recursive: true })
    writeFileSync(launcher, '')
    symlinkSync(join(dir, 'old-app', 'cli', 'genoffice'), join(bin, CLI_COMMAND))
    expect(inspectCliLink({ launcher, platform: 'linux', candidateDirs: [bin] }).status).toBe(
      'missing',
    )
    expect(installCliLink({ launcher, platform: 'linux', candidateDirs: [bin] }).status).toBe(
      'linked',
    )
    expect(readlinkSync(join(bin, CLI_COMMAND))).toBe(launcher)

    const npm = join(dir, 'npm-bin')
    mkdirSync(npm)
    const npmTarget = join(dir, 'lib', 'node_modules', 'genoffice', 'bin', 'genoffice.js')
    mkdirSync(join(npmTarget, '..'), { recursive: true })
    writeFileSync(npmTarget, '')
    symlinkSync(npmTarget, join(npm, CLI_COMMAND))
    expect(installCliLink({ launcher, platform: 'linux', candidateDirs: [npm] }).status).toBe(
      'occupied',
    )
    expect(readlinkSync(join(npm, CLI_COMMAND))).toBe(npmTarget)
    expect(inspectCliLink({ launcher, platform: 'linux', candidateDirs: [npm] }).status).toBe(
      'occupied',
    )
    const spare = join(dir, 'spare-bin')
    mkdirSync(spare)
    expect(inspectCliLink({ launcher, platform: 'linux', candidateDirs: [npm, spare] })).toEqual({
      status: 'missing',
      location: join(spare, CLI_COMMAND),
      manual: expect.any(String),
    })
    expect(installCliLink({ launcher, platform: 'linux', candidateDirs: [npm, spare] })).toEqual({
      status: 'linked',
      location: join(spare, CLI_COMMAND),
    })

    const taken = join(dir, 'taken')
    mkdirSync(taken)
    writeFileSync(join(taken, CLI_COMMAND), 'someone else')
    const occupied = installCliLink({ launcher, platform: 'linux', candidateDirs: [taken] })
    expect(occupied.status).toBe('occupied')
    expect(occupied.manual).toContain('sudo')
    expect(occupied.manual).toContain('ln -sf')
    expect(lstatSync(join(taken, CLI_COMMAND)).isSymbolicLink()).toBe(false)
    expect(inspectCliLink({ launcher, platform: 'linux', candidateDirs: [taken] }).status).toBe(
      'occupied',
    )

    const locked = join(dir, 'locked')
    mkdirSync(locked)
    const access = await denyDirectoryWrites(locked)
    try {
      const r = installCliLink({ launcher, platform: 'linux', candidateDirs: [locked] })
      const seen = inspectCliLink({ launcher, platform: 'linux', candidateDirs: [locked] })
      expect(r.status).toBe('unwritable')
      expect(r.manual).toContain(launcher)
      expect(seen.status).toBe('unwritable')
    } finally {
      access.mockReset()
    }
  })

  it('owns only launchers shipped with the app, not any path ending in /cli/genoffice (genoffice#895)', () => {
    const dir = tempDir()
    const launcher = join(dir, 'GenOffice.app', 'Contents', 'Resources', 'cli', 'genoffice')
    mkdirSync(join(launcher, '..'), { recursive: true })
    writeFileSync(launcher, '#!/bin/sh\n')
    writeFileSync(join(launcher, '..', 'genoffice.cjs'), '')

    const vendor = join(dir, 'opt', 'vendor', 'cli', 'genoffice')
    mkdirSync(join(vendor, '..'), { recursive: true })
    writeFileSync(vendor, '#!/bin/sh\necho vendor\n')
    expect(isOurLauncher(vendor, launcher)).toBe(false)
    const bin = join(dir, 'bin')
    mkdirSync(bin)
    symlinkSync(vendor, join(bin, CLI_COMMAND))
    expect(installCliLink({ launcher, platform: 'linux', candidateDirs: [bin] })).toEqual({
      status: 'occupied',
      location: join(bin, CLI_COMMAND),
      manual: expect.any(String),
    })
    expect(readlinkSync(join(bin, CLI_COMMAND))).toBe(vendor)
    expect(inspectCliLink({ launcher, platform: 'linux', candidateDirs: [bin] }).status).toBe(
      'occupied',
    )

    const dead = join(dir, 'dead-bin')
    mkdirSync(dead)
    symlinkSync(join(dir, 'gone', 'cli', 'genoffice'), join(dead, CLI_COMMAND))
    expect(installCliLink({ launcher, platform: 'linux', candidateDirs: [dead] }).status).toBe(
      'linked',
    )
    expect(readlinkSync(join(dead, CLI_COMMAND))).toBe(launcher)

    const older = join(dir, 'opt', 'GenOffice', 'resources', 'cli', 'genoffice')
    mkdirSync(join(older, '..'), { recursive: true })
    writeFileSync(older, '#!/bin/sh\n')
    writeFileSync(join(older, '..', 'genoffice.cjs'), '')
    expect(isOurLauncher(older, launcher)).toBe(true)
    const upgraded = join(dir, 'upgraded-bin')
    mkdirSync(upgraded)
    symlinkSync(older, join(upgraded, CLI_COMMAND))
    expect(installCliLink({ launcher, platform: 'linux', candidateDirs: [upgraded] }).status).toBe(
      'linked',
    )
    expect(readlinkSync(join(upgraded, CLI_COMMAND))).toBe(launcher)

    const alias = join(dir, 'Applications')
    symlinkSync(join(dir, 'GenOffice.app'), alias, 'dir')
    const viaAlias = join(alias, 'Contents', 'Resources', 'cli', 'genoffice')
    expect(isOurLauncher(viaAlias, launcher)).toBe(true)
    const relative = join(dir, 'relative-bin')
    mkdirSync(relative)
    symlinkSync(join('..', 'opt', 'vendor', 'cli', 'genoffice'), join(relative, CLI_COMMAND))
    expect(installCliLink({ launcher, platform: 'linux', candidateDirs: [relative] }).status).toBe(
      'occupied',
    )
  })

  it('reports a missing /usr/local/bin as unwritable instead of skipping it', () => {
    const dir = tempDir()
    const launcher = join(dir, 'genoffice')
    writeFileSync(launcher, '')
    const absent = join(dir, 'no-such-bin')
    const r = installCliLink({ launcher, platform: 'linux', candidateDirs: [absent] })
    expect(r.status).toBe('unwritable')
    expect(r.location).toBe(join(absent, CLI_COMMAND))
    expect(r.manual).toContain('mkdir -p /usr/local/bin')
    expect(defaultCandidateDirs('darwin', {}, () => false)[0]).toBe('/usr/local/bin')

    // inspect agrees with install: a later writable candidate counts
    const brew = join(dir, 'brew-bin')
    mkdirSync(brew)
    expect(inspectCliLink({ launcher, platform: 'darwin', candidateDirs: [absent, brew] })).toEqual(
      {
        status: 'missing',
        location: join(brew, CLI_COMMAND),
        manual: expect.stringContaining('ln -sf'),
      },
    )
    expect(inspectCliLink({ launcher, platform: 'darwin', candidateDirs: [absent] }).status).toBe(
      'unwritable',
    )
  })

  it('leaves configured and detected Homebrew bins to their package manager', () => {
    const home = tempDir()
    const local = join(home, '.local', 'bin')
    expect(
      defaultCandidateDirs('darwin', { HOME: home, HOMEBREW_PREFIX: '/usr/local/' }, () => false),
    ).toEqual([local])
    expect(
      defaultCandidateDirs(
        'darwin',
        { HOME: home },
        (p) => p === join('/usr/local', 'bin', 'brew'),
      ),
    ).toEqual([local])
    const prefix = join(home, 'brew')
    expect(
      defaultCandidateDirs(
        'linux',
        { HOME: home, XDG_BIN_HOME: join(prefix, 'bin'), HOMEBREW_PREFIX: prefix },
        () => false,
      ),
    ).toEqual(['/usr/local/bin', local])
  })

  it('falls back to $XDG_BIN_HOME, then ~/.local/bin, when the system dirs refuse (genoffice#1019)', () => {
    const home = tempDir()
    expect(defaultCandidateDirs('linux', { HOME: home })).toEqual([
      '/usr/local/bin',
      join(home, '.local', 'bin'),
    ])
    expect(defaultCandidateDirs('darwin', { HOME: home, XDG_BIN_HOME: join(home, 'bin') })).toEqual(
      ['/usr/local/bin', join(home, 'bin'), join(home, '.local', 'bin')],
    )
    expect(defaultCandidateDirs('linux', { HOME: home, XDG_BIN_HOME: 'relative/bin' })).toEqual([
      '/usr/local/bin',
      join(home, '.local', 'bin'),
    ])
  })

  it.skipIf(process.platform === 'win32')(
    'installs into the user bin when a POSIX shared directory is unwritable',
    async () => {
      const home = tempDir()
      const launcher = join(home, 'app', 'genoffice')
      mkdirSync(join(home, 'app'))
      writeFileSync(launcher, '#!/bin/sh\n')
      const locked = join(home, 'locked')
      mkdirSync(locked)
      const access = await denyDirectoryWrites(locked)
      const userBin = join(home, '.local', 'bin')
      const env = { HOME: home, PATH: '/usr/bin:/bin' }
      const dirs = [locked, userBin]
      try {
        expect(inspectCliLink({ launcher, platform: 'linux', candidateDirs: dirs, env })).toEqual({
          status: 'missing',
          location: join(userBin, CLI_COMMAND),
          manual: expect.stringContaining('sudo'),
          pathHint: 'export PATH="$HOME/.local/bin:$PATH"',
        })
        expect(existsSync(userBin)).toBe(false)
        expect(installCliLink({ launcher, platform: 'linux', candidateDirs: dirs, env })).toEqual({
          status: 'linked',
          location: join(userBin, CLI_COMMAND),
          pathHint: 'export PATH="$HOME/.local/bin:$PATH"',
        })
        expect(readlinkSync(join(userBin, CLI_COMMAND))).toBe(launcher)
        const onPath = { ...env, PATH: `${userBin}/:${env.PATH}` }
        expect(
          installCliLink({ launcher, platform: 'linux', candidateDirs: dirs, env: onPath }),
        ).toEqual({ status: 'present', location: join(userBin, CLI_COMMAND) })
        // an explicit non-user dir never gets created or a PATH hint
        const absent = join(home, 'no-such-bin')
        expect(
          installCliLink({ launcher, platform: 'linux', candidateDirs: [absent], env }),
        ).toEqual({
          status: 'unwritable',
          location: join(absent, CLI_COMMAND),
          manual: expect.any(String),
        })
        expect(existsSync(absent)).toBe(false)
      } finally {
        access.mockReset()
      }
    },
  )

  it('writes the PATH hint only for directories the shell does not already search', () => {
    expect(pathHint('/home/u/.local/bin', { HOME: '/home/u', PATH: '/usr/bin' })).toBe(
      'export PATH="$HOME/.local/bin:$PATH"',
    )
    expect(pathHint('/opt/bin', { HOME: '/home/u', PATH: '/usr/bin:/opt/bin' })).toBeUndefined()
    expect(pathHint('/opt/bin', { HOME: '/home/u', PATH: '/opt/bin/' })).toBeUndefined()
    expect(pathHint('/opt/bin', { HOME: '/home/u', PATH: '' })).toBe('export PATH="/opt/bin:$PATH"')
  })

  it('edits the user PATH on Windows without expanding existing entries', () => {
    const scripts: string[] = []
    const run = (script: string) => {
      scripts.push(script)
      return { ok: true, stdout: scripts.length === 1 ? 'linked\n' : 'present\n' }
    }
    const launcher =
      "C:\\Users\\O'Brien\\AppData\\Local\\Programs\\GenOffice\\resources\\genoffice\\genoffice.cmd"
    const dir = "C:\\Users\\O'Brien\\AppData\\Local\\Programs\\GenOffice\\resources\\genoffice"
    const first = installCliLink({ launcher, platform: 'win32', runPowerShell: run })
    expect(first).toEqual({ status: 'linked', location: dir })
    expect(scripts[0]).toContain("$dir = 'C:\\Users\\O''Brien\\AppData")
    expect(scripts[0]).toContain("'DoNotExpandEnvironmentNames'")
    expect(scripts[0]).toContain('RegistryValueKind]::ExpandString')
    expect(scripts[0]).toContain('SendMessageTimeout')
    expect(scripts[0]).not.toContain('SetEnvironmentVariable')
    expect(installCliLink({ launcher, platform: 'win32', runPowerShell: run }).status).toBe(
      'present',
    )
    const failed = installCliLink({
      launcher,
      platform: 'win32',
      runPowerShell: () => ({ ok: false, stdout: '' }),
    })
    expect(failed.status).toBe('unwritable')
    expect(failed.manual).toContain('SetEnvironmentVariable')
  })

  it('inspects the Windows PATH read-only', () => {
    const scripts: string[] = []
    const launcher = 'C:\\GenOffice\\resources\\genoffice\\genoffice.cmd'
    const present = inspectCliLink({
      launcher,
      platform: 'win32',
      runPowerShell: (s) => (scripts.push(s), { ok: true, stdout: 'present\n' }),
    })
    expect(present.status).toBe('present')
    expect(present.location).toBe('C:\\GenOffice\\resources\\genoffice')
    expect(scripts[0]).not.toContain('SetValue')
    const missing = inspectCliLink({
      launcher,
      platform: 'win32',
      runPowerShell: () => ({ ok: true, stdout: 'missing\n' }),
    })
    expect(missing.status).toBe('missing')
    expect(missing.manual).toContain('SetEnvironmentVariable')
  })
})
