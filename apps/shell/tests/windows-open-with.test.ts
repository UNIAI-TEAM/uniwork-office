import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const script = readFileSync(resolve(import.meta.dirname, '../build/installer.nsh'), 'utf8')
const executable = 'UniWork Office.exe'
const installDir = String.raw`C:\Program Files\UniWork Office`
const classes = String.raw`Software\Classes`
const candidates = [
  ['txt', 'UniWorkOffice.TextDocument', 'Text Document'],
  ['json', 'UniWorkOffice.JSONDocument', 'JSON Document'],
]

function macro(name: string) {
  const found = script.match(
    new RegExp(`^!macro ${name}\\b([^\\r\\n]*)\\r?\\n([\\s\\S]*?)^!macroend`, 'm'),
  )
  if (!found) throw new Error(`Missing NSIS macro ${name}`)
  return { parameters: found[1].trim().split(/\s+/), body: found[2] }
}

// This bounded interpreter evaluates the actual registry statements and their
// ownership guard in memory. It never invokes NSIS, reg.exe or the host registry.
// Unknown instructions fail the test so a new side effect cannot go unchecked.
type Registry = Map<string, string | null>
const valueKey = (hive: string, path: string, name = '') => `${hive}\\${path}\0${name}`
const openCommand = (directory: string) => `"${directory}\\${executable}" "%1"`

function runMacro(
  name: string,
  args: string[],
  registry: Registry,
  hive: string,
  directory = installDir,
) {
  const { parameters, body } = macro(name)
  const defines = Object.fromEntries(parameters.map((key, i) => [key, args[i]]))
  defines.APP_EXECUTABLE_FILENAME = executable
  const variables: Record<string, string> = { INSTDIR: directory }
  let enabled = true
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith(';')) continue
    const tokens = line.match(/"[^"]*"|'[^']*'|\S+/g)!.map((token) =>
      token
        .replace(/^(?:"(.*)"|'(.*)')$/, (_, double, single) => double ?? single)
        .replace(/\$\{(\w+)\}/g, (original, key) => defines[key] ?? original)
        .replace(/\$(INSTDIR|0)\b/g, (_, key) => variables[key] ?? ''),
    )
    const [op, ...parts] = tokens
    if (op === '${If}') {
      expect(parts[1]).toBe('==')
      enabled = parts[0].toLowerCase() === parts[2].toLowerCase()
    } else if (op === '${EndIf}') {
      enabled = true
    } else if (enabled) {
      if (op === 'ReadRegStr') {
        expect(parts[1]).toBe('SHELL_CONTEXT')
        expect(line).toMatch(/^ReadRegStr \$0 /)
        variables['0'] = registry.get(valueKey(hive, parts[2], parts[3])) ?? ''
      } else {
        expect(parts[0], `${op} must respect the install scope`).toBe('SHELL_CONTEXT')
        const key = valueKey(hive, parts[1], parts[2])
        if (op === 'WriteRegStr') registry.set(key, parts[3])
        else if (op === 'WriteRegNone') registry.set(key, null)
        else if (op === 'DeleteRegValue') registry.delete(key)
        else if (op === 'DeleteRegKey') {
          for (const entry of registry.keys()) {
            if (
              entry.startsWith(`${hive}\\${parts[1]}\0`) ||
              entry.startsWith(`${hive}\\${parts[1]}\\`)
            ) {
              registry.delete(entry)
            }
          }
        } else throw new Error(`Unsupported NSIS statement: ${line}`)
      }
    }
  }
}

function register(registry: Registry, hive: string, directory = installDir) {
  for (const entry of candidates)
    runMacro('UniWorkRegisterOpenWith', entry, registry, hive, directory)
}

function unregister(registry: Registry, hive: string, directory = installDir) {
  for (const entry of candidates)
    runMacro('UniWorkUnregisterOpenWith', entry.slice(0, 2), registry, hive, directory)
}

function existingChoices(hive: string): Registry {
  return new Map(
    candidates.flatMap(([ext, , description]) => [
      [valueKey(hive, `${classes}\\.${ext}`), `Existing.${ext}`],
      [valueKey(hive, `${classes}\\.${ext}\\OpenWithProgids`, `OtherEditor.${ext}`), null],
      [
        valueKey(
          'HKCU',
          `Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\.${ext}\\UserChoice`,
          'ProgId',
        ),
        `Chosen.${ext}`,
      ],
      [valueKey(hive, `${classes}\\${description}`), 'An existing handler'],
    ]),
  )
}

describe('Windows TXT/JSON Open With registrations', () => {
  it('wires only TXT/JSON candidates into install and uninstall, followed by a shell refresh', () => {
    for (const [hook, action] of [
      ['customInstall', 'Register'],
      ['customUnInstall', 'Unregister'],
    ]) {
      const { body } = macro(hook)
      const calls = body
        .split(/\r?\n/)
        .filter((line) => line.includes(`!insertmacro UniWork${action}OpenWith`))
      expect(calls).toHaveLength(2)
      for (const [ext, progId, description] of candidates) {
        const call = `!insertmacro UniWork${action}OpenWith "${ext}" "${progId}"${action === 'Register' ? ` "${description}"` : ''}`
        expect(body).toContain(call)
        expect(body.indexOf(call)).toBeLessThan(body.indexOf('!insertmacro UPDATEFILEASSOC'))
      }
    }
  })

  it.each(['HKCU', 'HKLM'])(
    'adds launchable candidates in %s without changing defaults or existing choices',
    (hive) => {
      const before = existingChoices(hive)
      const registry = new Map(before)
      register(registry, hive)
      for (const [key, value] of before) expect(registry.get(key), key).toBe(value)
      for (const [ext, progId, description] of candidates) {
        expect(
          registry.get(valueKey(hive, `${classes}\\.${ext}\\OpenWithProgids`, progId)),
        ).toBeNull()
        expect(registry.get(valueKey(hive, `${classes}\\${progId}`))).toBe(description)
        expect(registry.get(valueKey(hive, `${classes}\\${progId}\\DefaultIcon`))).toBe(
          `"${installDir}\\resources\\${ext}.ico"`,
        )
        expect(registry.get(valueKey(hive, `${classes}\\${progId}\\shell\\open\\command`))).toBe(
          openCommand(installDir),
        )
      }
      // Every additional value belongs to one of our two ProgIDs or its candidate.
      for (const key of registry.keys()) {
        if (!before.has(key))
          expect(
            candidates.some(
              ([ext, progId]) =>
                key.startsWith(`${hive}\\${classes}\\${progId}\0`) ||
                key.startsWith(`${hive}\\${classes}\\${progId}\\`) ||
                key === valueKey(hive, `${classes}\\.${ext}\\OpenWithProgids`, progId),
            ),
            key,
          ).toBe(true)
      }
      unregister(registry, hive)
      expect(registry).toEqual(before)
    },
  )

  it('does not remove a newer install when uninstalling the previous location', () => {
    const registry = existingChoices('HKCU')
    register(registry, 'HKCU')
    register(registry, 'HKCU', String.raw`D:\Apps\UniWork Office`)
    const newer = new Map(registry)
    unregister(registry, 'HKCU')
    expect(registry).toEqual(newer)
  })

  it('leaves another install scope and a user-selected UniWork default untouched', () => {
    const registry = existingChoices('HKLM')
    register(registry, 'HKLM')
    const machine = new Map(registry)
    register(registry, 'HKCU', String.raw`C:\Users\Example\UniWork Office`)
    for (const [ext, progId] of candidates) {
      const key = valueKey(
        'HKCU',
        `Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\.${ext}\\UserChoice`,
        'ProgId',
      )
      registry.set(key, progId)
      machine.set(key, progId)
    }
    unregister(registry, 'HKCU', String.raw`C:\Users\Example\UniWork Office`)
    expect(registry).toEqual(machine)
  })

  it('makes uninstall a no-op when no owned command is present', () => {
    const registry = existingChoices('HKCU')
    const before = new Map(registry)
    unregister(registry, 'HKCU')
    expect(registry).toEqual(before)
  })
})
