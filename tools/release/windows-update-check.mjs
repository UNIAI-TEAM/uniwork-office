#!/usr/bin/env node
// Proves on a clean Windows machine that people can keep updating: installs the
// build of a release run the way they get it (as an update of an older version)
// and lets it update itself to a newer one. Run by the windows_update job of
// .github/workflows/release-installers.yml; see "Update check on Windows" in
// tools/release/README.md.
//
//   node tools/release/windows-update-check.mjs --channel beta \
//     --build <dir: the installer and <channel>.yml of this run> \
//     --newer <dir: the same for a higher version> [--from 1.0.0-beta.14]
//
// The apps are not changed in any way: they ask the addresses built into them.
// A copy of the feed on this machine answers for those hosts (hosts file, a
// certificate made here and trusted by this machine only). So a wrong address,
// channel, file name or hash in the build fails here, before anything is
// published. At the end the address built into the app is asked for real.
//
// It installs an app, trusts a certificate and edits the hosts file, so it
// refuses to run anywhere but on a GitHub Actions runner.
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  appendFileSync,
  createReadStream,
  createWriteStream,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { createServer } from 'node:https'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const DOWNLOADS = '/downloads/office/'
const REPOSITORY = '/UNIAI-TEAM/uniwork-office'
const HOSTS = ['uniworkos.com', 'github.com']
const PORT = 9333

/** The version a feed file offers. */
export function offeredVersion(yml) {
  const version = /^version:\s*['"]?([^'"\s]+)/m.exec(yml)?.[1]
  if (!version) throw new Error('the feed file names no version')
  return version
}

/**
 * What the stand-in for a host answers: { file } or { body }, null for "not found".
 * uniworkos.com has the layout of the download server (apt-repo.sh), github.com the
 * releases of this repository, which the apps up to 1.0.0-beta.14 read.
 */
export function answer(host, path, { channel, version, files }) {
  const file = (name) => (files.includes(name) ? { file: name } : null)
  if (host === 'uniworkos.com') {
    const feed = `${DOWNLOADS}update/${channel}/`
    return path.startsWith(feed) ? file(path.slice(feed.length)) : null
  }
  if (host === 'github.com') {
    if (path === `${REPOSITORY}/releases.atom`) {
      const link = `https://github.com${REPOSITORY}/releases/tag/v${version}`
      return {
        body: `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="en-US">
  <title>Release notes</title>
  <entry>
    <updated>2026-01-01T00:00:00Z</updated>
    <link rel="alternate" type="text/html" href="${link}"/>
    <title>v${version}</title>
    <content type="html">Update check</content>
  </entry>
</feed>`,
      }
    }
    const download = `${REPOSITORY}/releases/download/v${version}/`
    return path.startsWith(download) ? file(path.slice(download.length)) : null
  }
  return null
}

function log(...args) {
  console.log(new Date().toISOString().slice(11, 19), ...args)
}

function powershell(command) {
  return execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', command], {
    encoding: 'utf8',
  }).trim()
}

async function until(what, seconds, probe) {
  const end = Date.now() + seconds * 1000
  for (;;) {
    const value = await probe()
    if (value) return value
    if (Date.now() > end) throw new Error(`gave up after ${seconds} s: ${what}`)
    await sleep(1000)
  }
}

/** One directory with an installer and its <channel>.yml. */
function readOffer(dir, channel) {
  const files = readdirSync(dir)
  return {
    dir,
    channel,
    files,
    version: offeredVersion(readFileSync(join(dir, `${channel}.yml`), 'utf8')),
  }
}

// --- the stand-in for the two hosts ------------------------------------------

const requests = []
let offer = null

function makeCertificates(work) {
  const openssl = (...args) => execFileSync('openssl', args, { cwd: work, stdio: 'pipe' })
  writeFileSync(
    join(work, 'openssl.cnf'),
    '[req]\ndistinguished_name=dn\n[dn]\n[ca]\nbasicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,cRLSign\n' +
      `[leaf]\nbasicConstraints=CA:FALSE\nextendedKeyUsage=serverAuth\nsubjectAltName=${HOSTS.map((host) => `DNS:${host}`).join(',')}\n`,
  )
  const key = ['-newkey', 'rsa:2048', '-nodes', '-config', 'openssl.cnf', '-sha256']
  openssl(
    ...['req', '-x509', ...key, '-days', '2', '-extensions', 'ca'],
    ...['-subj', '/CN=Office update check', '-keyout', 'ca.key', '-out', 'ca.crt'],
  )
  openssl('req', '-new', ...key, '-subj', '/CN=uniworkos.com', '-keyout', 'k.pem', '-out', 'c.csr')
  openssl(
    ...['x509', '-req', '-in', 'c.csr', '-CA', 'ca.crt', '-CAkey', 'ca.key', '-CAcreateserial'],
    ...['-days', '2', '-sha256', '-extfile', 'openssl.cnf', '-extensions', 'leaf', '-out', 'c.pem'],
  )
  execFileSync('certutil', ['-addstore', '-f', 'Root', join(work, 'ca.crt')], { stdio: 'pipe' })
  return { key: readFileSync(join(work, 'k.pem')), cert: readFileSync(join(work, 'c.pem')) }
}

async function startServer(work) {
  const server = createServer(makeCertificates(work), (request, response) => {
    const host = String(request.headers.host).split(':')[0]
    const path = decodeURIComponent(new URL(request.url, 'https://x').pathname)
    const found = offer && answer(host, path, offer)
    requests.push(`${host}${path}`)
    log(`  asked: ${host}${path} -> ${found ? 200 : 404}`)
    if (!found) return void response.writeHead(404).end()
    if (found.body) return void response.end(found.body)
    const file = join(offer.dir, found.file)
    const size = statSync(file).size
    // the app resumes a broken download with a range
    const start = Number(/^bytes=(\d+)-$/.exec(request.headers.range ?? '')?.[1] ?? 0)
    response.writeHead(start ? 206 : 200, {
      'content-length': size - start,
      ...(start ? { 'content-range': `bytes ${start}-${size - 1}/${size}` } : {}),
    })
    createReadStream(file, { start }).pipe(response)
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(443, '127.0.0.1', resolve)
  })
  return server
}

const hostsFile = join(process.env.SystemRoot ?? 'C:/Windows', 'System32/drivers/etc/hosts')

function redirectHosts() {
  appendFileSync(hostsFile, `\r\n${HOSTS.map((host) => `127.0.0.1 ${host}`).join('\r\n')}\r\n`)
  execFileSync('ipconfig', ['/flushdns'], { stdio: 'pipe' })
}

// --- the installed app ---------------------------------------------------------

const home = join(process.env.LOCALAPPDATA ?? '', 'Programs', 'UniWork Office')
const exe = join(home, 'UniWork Office.exe')

function installedVersion() {
  const name = powershell(
    "(Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*' | Where-Object DisplayName -like 'UniWork Office*').DisplayName",
  )
  return name.replace(/^UniWork Office\s*/, '')
}

/** The processes started from the installed app's folder. */
function runningIds() {
  return powershell(
    `Get-Process | Where-Object { $_.Path -eq '${exe}' } | ForEach-Object { $_.Id }`,
  )
    .split(/\s+/)
    .filter(Boolean)
}

async function stopApp() {
  await until('the app stops', 60, () => {
    const ids = runningIds()
    if (ids.length === 0) return true
    powershell(`Stop-Process -Force -ErrorAction SilentlyContinue -Id ${ids.join(',')}; exit 0`)
    return false
  })
}

/** Runs an expression in the app's update window; undefined while there is none. */
async function inUpdateWindow(expression) {
  let pages
  try {
    pages = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
  } catch {
    return undefined
  }
  const page = pages.find((entry) => entry.type === 'page' && entry.url.includes('update.html'))
  if (!page) return undefined
  const socket = new WebSocket(page.webSocketDebuggerUrl)
  try {
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('the update window does not answer')), 10_000)
      socket.onerror = () => reject(new Error('the update window went away'))
      socket.onmessage = (event) => {
        clearTimeout(timer)
        resolve(JSON.parse(event.data).result?.result?.value)
      }
      socket.onopen = () =>
        socket.send(
          JSON.stringify({
            id: 1,
            method: 'Runtime.evaluate',
            params: { expression, awaitPromise: true, returnByValue: true },
          }),
        )
    })
  } finally {
    socket.close()
  }
}

const updateState = () => inUpdateWindow('window.aiOfficeUpdate.getState()').catch(() => undefined)

/** Starts the installed app, takes the update it offers and waits for the new version. */
async function updateTo(next) {
  const before = installedVersion()
  offer = next
  requests.length = 0
  log(`${before}: started, ${next.version} is on offer`)
  const app = spawn(exe, [`--remote-debugging-port=${PORT}`], { stdio: 'inherit' })
  app.unref()
  const found = await until(`${before} offers an update`, 180, updateState)
  log(`${before}: offers ${found.version}`)
  if (found.version !== next.version || found.currentVersion !== before) {
    throw new Error(`the window says ${found.currentVersion} -> ${found.version}`)
  }
  await inUpdateWindow("document.getElementById('action').click()")
  await until(`${before} downloads ${next.version}`, 300, async () => {
    const state = await updateState()
    if (state?.phase === 'error' || state?.phase === 'manual') {
      throw new Error(`the download of ${next.version} failed in ${before}`)
    }
    return state?.phase === 'downloaded'
  })
  log(`${before}: downloaded, installing`)
  await inUpdateWindow("document.getElementById('action').click()").catch(() => undefined)
  await until(`${next.version} is installed`, 420, () => installedVersion() === next.version)
  await until(`${next.version} starts by itself`, 180, () => runningIds().length > 0)
  const asked = [...requests]
  await stopApp()
  log(`${next.version}: installed over ${before} and started by itself`)
  return asked
}

/** Installs a published version the way a person does, but without the questions. */
async function installPublished(version, channel, work) {
  const name = `UniWork-Office_${version}_unsigned_win32_x64-setup.exe`
  const base = `https://uniworkos.com${DOWNLOADS}${channel}/${version}/`
  const sums = await (await fetch(`${base}SHA256SUMS`)).text()
  const expected = sums.split('\n').find((line) => line.endsWith(`  ${name}`))
  if (!expected)
    throw new Error(
      `${base} does not have ${name}; name a version it still keeps (UPDATE_CHECK_FROM_BETA in the workflow)`,
    )
  const file = join(work, name)
  const response = await fetch(base + name)
  if (!response.ok) throw new Error(`${base}${name} answers ${response.status}`)
  await pipeline(Readable.fromWeb(response.body), createWriteStream(file))
  const hash = createHash('sha256')
  await pipeline(createReadStream(file), hash)
  if (hash.digest('hex') !== expected.split(' ')[0]) throw new Error(`${name} has another hash`)
  await install(file)
}

async function install(file) {
  log(`installing ${basename(file)}`)
  execFileSync(file, ['/S', '/currentuser'], { stdio: 'inherit' })
  await until('the installer ends', 300, () => existsSync(exe) && installedVersion() !== '')
  log(`installed: ${installedVersion()}`)
}

async function main() {
  const { values } = parseArgs({
    options: {
      channel: { type: 'string' },
      build: { type: 'string' },
      newer: { type: 'string' },
      from: { type: 'string', default: '' },
    },
  })
  if (process.platform !== 'win32' || process.env.GITHUB_ACTIONS !== 'true') {
    throw new Error('runs on a GitHub Actions Windows runner only: it changes the machine')
  }
  if (existsSync(home)) throw new Error('UniWork Office is already installed here')
  const build = readOffer(values.build, values.channel)
  const newer = readOffer(values.newer, values.channel)
  // the version to start from cannot update to itself (that release built again)
  if (values.from === build.version) values.from = ''
  const work = mkdtempSync(join(tmpdir(), 'office-update-'))

  if (values.from) await installPublished(values.from, values.channel, work)
  else
    await install(
      join(
        build.dir,
        build.files.find((name) => name.endsWith('.exe')),
      ),
    )

  // what the app of this run asks, checked for real once the hosts are back
  const hosts = readFileSync(hostsFile)
  const server = await startServer(work)
  try {
    redirectHosts()
    if (values.from) await updateTo(build)
    const asked = await updateTo(newer)
    const feed = `uniworkos.com${DOWNLOADS}update/${values.channel}/`
    if (!asked.includes(`${feed}${values.channel}.yml`)) {
      throw new Error(`${build.version} did not ask ${feed}`)
    }
    const other = asked.filter(
      (url) =>
        url.startsWith(`github.com${REPOSITORY}`) || (/\.yml$/.test(url) && !url.startsWith(feed)),
    )
    if (other.length > 0) throw new Error(`${build.version} also asked ${other.join(', ')}`)
  } finally {
    writeFileSync(hostsFile, hosts)
    execFileSync('ipconfig', ['/flushdns'], { stdio: 'pipe' })
    server.close()
    server.closeAllConnections()
  }

  const yml = readFileSync(join(home, 'resources', 'app-update.yml'), 'utf8')
  const url = `${/^url:\s*(\S+)/m.exec(yml)?.[1]}/${/^channel:\s*(\S+)/m.exec(yml)?.[1]}.yml`
  const real = await fetch(url, { cache: 'no-store' })
  if (!real.ok) throw new Error(`the address built into the app, ${url}, answers ${real.status}`)
  log(`${url} answers for real and offers ${offeredVersion(await real.text())}`)
  const steps = [values.from, build.version, newer.version].filter(Boolean).join(' -> ')
  log(`done: ${steps}`)
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `Updated on Windows: ${steps}\n`)
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().then(
    () => process.exit(0),
    (error) => {
      console.log(`::error::${error.message}`)
      process.exit(1)
    },
  )
}
