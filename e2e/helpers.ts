/**
 * Shared launcher for Electron E2E tests.
 *
 * Each test boots the built shell (`apps/shell/out`) against a scratch
 * userData dir (via GENOFFICE_USER_DATA) so runs never touch real settings
 * and never collide with a running install's single-instance lock.
 * Build first: `npm run build:all`.
 */
import {
  _electron as electron,
  type ElectronApplication,
  type Locator,
  type Page,
} from '@playwright/test'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'

export const SHELL_DIR = resolve(__dirname, '../apps/shell')
export const ARTIFACTS_DIR = resolve(__dirname, 'artifacts')

const SHELL_MAIN = join(SHELL_DIR, 'out/main/index.js')

interface LaunchOptions {
  /** An isolated main-process entry for a development build. */
  main?: string
  /** reuse a previous scratch dir to simulate a second launch */
  userDataDir?: string
  /** UI language override (GENOFFICE_LANG); defaults to English for stable assertions */
  lang?: string
  /** pre-seed app-settings.json with onboardingSeen=true to start at the home screen */
  onboardingSeen?: boolean
  /** Keep local saves/search inside this test profile, including after a restart. */
  isolatedFiles?: boolean
  /** extra app-settings.json keys (e.g. defaultSaveDir) written before launch */
  settings?: Record<string, unknown>
  /** subdir of e2e/artifacts to store this launch's video in */
  videoDir: string
  /** absolute document path passed as argv, opened in an editor tab on launch */
  openFile?: string
  /** URL (e.g. a uniwork:// launch token) appended to argv, like an OS protocol handoff */
  openUrl?: string
  /**
   * Home view to land on when onboarding is pre-seeded and nothing is opened
   * from argv. The product starts on the Ask UNI chat; the suite defaults to the
   * Recent files view (hero, quick-create cards, file search).
   */
  homeView?: 'files' | 'chat'
  /** extra environment variables for the launched app */
  env?: Record<string, string>
  /**
   * An installed (packaged) app executable to launch instead of the built shell.
   * A packaged app ignores GENOFFICE_USER_DATA, so on Linux its userData is
   * moved into the scratch dir through XDG_CONFIG_HOME.
   */
  packagedApp?: string
}

export interface LaunchedApp {
  app: ElectronApplication
  child?: ReturnType<ElectronApplication['process']>
  page: Page
  userDataDir: string
}

export async function launchShell(options: LaunchOptions): Promise<LaunchedApp> {
  if (!options.packagedApp && !existsSync(SHELL_MAIN)) {
    throw new Error(`Missing build output at ${SHELL_MAIN} — run \`npm run build:all\` first`)
  }
  const scratchDir = options.userDataDir ?? (await mkdtemp(join(tmpdir(), 'genoffice-e2e-')))
  const userDataDir = options.packagedApp ? join(scratchDir, 'UniWork Office') : scratchDir
  if (options.packagedApp) await mkdir(userDataDir, { recursive: true })
  const settingsPath = join(userDataDir, 'app-settings.json')
  if (options.isolatedFiles)
    await mkdir(join(userDataDir, 'fixture-documents'), { recursive: true })
  if (options.onboardingSeen || options.settings || options.isolatedFiles) {
    const previous =
      options.isolatedFiles && existsSync(settingsPath)
        ? JSON.parse(await readFile(settingsPath, 'utf8'))
        : {}
    await writeFile(
      settingsPath,
      JSON.stringify({
        ...previous,
        ...(options.isolatedFiles
          ? { defaultSaveDir: join(userDataDir, 'fixture-documents') }
          : {}),
        ...(options.onboardingSeen ? { onboardingSeen: true } : {}),
        ...options.settings,
      }),
    )
  }
  const require = createRequire(join(SHELL_DIR, 'package.json'))
  const executablePath = options.packagedApp ?? (require('electron') as unknown as string)
  // ELECTRON_RUN_AS_NODE (set by VS Code/CI hosts) would boot Electron as
  // plain Node with no windows — strip it so the app always starts as an app
  const { ELECTRON_RUN_AS_NODE: _electronRunAsNode, ...hostEnv } = process.env
  // Linux CI runners restrict unprivileged user namespaces (no usable SUID
  // sandbox) and run under xvfb without GPU — without these the window opens
  // but the renderer never loads. The suite drives trusted local builds only.
  // Switches go before the app path so Chromium is guaranteed to consume them
  // and they never leak into the argv the app parses for documents to open.
  // An installed app keeps its sandbox: its package set that up (chrome-sandbox
  // mode, AppArmor profile), and the packaged smoke test is what proves it.
  const noSandbox = process.platform === 'linux' && !options.packagedApp
  const args: string[] = []
  if (noSandbox) args.push('--no-sandbox')
  if (process.platform === 'linux') args.push('--disable-gpu')
  if (!options.packagedApp) args.push(options.main ?? SHELL_DIR)
  if (options.openFile) args.push(options.openFile)
  if (options.openUrl) args.push(options.openUrl)
  const app = await electron.launch({
    executablePath,
    args,
    env: {
      ...hostEnv,
      GENOFFICE_USER_DATA: userDataDir,
      GENOFFICE_NO_SPARE_VIEW: '1',
      GENOFFICE_LANG: options.lang ?? 'en',
      ...(options.env ?? {}),
      ...(options.packagedApp ? { XDG_CONFIG_HOME: scratchDir } : {}),
      ...(noSandbox ? { ELECTRON_DISABLE_SANDBOX: '1' } : {}),
    },
    // Playwright's Electron screencast wedges the page CDP session on Linux,
    // and since Playwright 1.62 on macOS too (page.url() stays empty, no
    // lifecycle events, evaluate hangs, so every spec times out at launch) —
    // Windows runners can also stall at the first page.evaluate while screencasting;
    // UNIWORK_E2E_VIDEO=0 keeps the real UI assertions and skips recording only.
    recordVideo:
      process.platform === 'linux' ||
      process.platform === 'darwin' ||
      process.env.UNIWORK_E2E_VIDEO === '0'
        ? undefined
        : {
            dir: join(ARTIFACTS_DIR, options.videoDir),
            size: { width: 1280, height: 800 },
          },
  })
  // Playwright releases its process mapping on disconnect; retain the child
  // while connected so a crash can still be diagnosed during teardown.
  const child = app.process()
  const page = await app.firstWindow()
  await waitForDocumentReady(app, page)
  if (
    options.onboardingSeen &&
    !options.openFile &&
    !options.openUrl &&
    (options.homeView ?? 'files') === 'files'
  ) {
    await openHomeFiles(page)
  }
  return { app, child, page, userDataDir }
}

/**
 * Switches Home from the Ask UNI chat to the active area's files view:
 * `.home-hero` on the device area, or `.dh-home .dh-title` on the signed-in UniWork area.
 */
export async function openHomeFiles(page: Page): Promise<void> {
  const settledAccount = page.locator(
    '.account-btn:not([data-state="loading"]):not([data-state="signing-in"])',
  )
  const uniworkRoot = page.locator(
    '.dh-subnav, .home:has(.account-btn:not([data-state="loading"]):not([data-state="signing-in"]) .account-avatar.logged-in)',
  )
  const deviceRoot = page.locator(
    '.home:has(.account-btn:not([data-state="loading"]):not([data-state="signing-in"]):not(:has(.account-avatar.logged-in))) .home-area-panel .nav-item[data-nav="recent"], .home:has(.account-btn:not([data-state="loading"]):not([data-state="signing-in"]):not(:has(.account-avatar.logged-in))) .home-hero',
  )
  await settledAccount.waitFor({ timeout: 30_000 })
  const branch = await Promise.race([
    uniworkRoot
      .first()
      .waitFor({ state: 'visible', timeout: 30_000 })
      .then(() => 'uniwork' as const),
    deviceRoot
      .first()
      .waitFor({ state: 'visible', timeout: 30_000 })
      .then(() => 'device' as const),
  ])
  if (branch === 'uniwork') {
    const uwTab = page.locator('#home-area-tab-uniwork')
    if ((await uwTab.getAttribute('aria-selected')) === 'false') {
      await uwTab.click()
    }
    await page.locator('.dh-subnav .nav-item[data-nav="recent"]').click({ timeout: 30_000 })
    await page.locator('.dh-home .dh-title').waitFor({ timeout: 15_000 })
    return
  }
  await page.locator('.home-area-panel .nav-item[data-nav="recent"]').click({ timeout: 30_000 })
  await page.locator('.home-hero').waitFor({ timeout: 15_000 })
}

/**
 * The local Home lists (Recent, a folder's contents, search hits) are the shared DocList table:
 * one `.dh-doc-row` per file or sub-folder, the name a `.dh-doc-open` button, its row menu the
 * portalled `.uw-row-menu-list` whose items carry `data-folder-action`.
 */
export const HOME_ROWS = '.dh-doc-table .dh-doc-row'

/** the name button of a Home list row whose name contains `text` */
export function homeRowName(page: Page, text: string): Locator {
  return page.locator(`${HOME_ROWS} .dh-doc-open`, { hasText: text })
}

/** the Home list row (file or sub-folder) whose name contains `text` */
export function homeRow(page: Page, text: string): Locator {
  // `has` matches inside the row, so it takes the name selector relative to it
  return page.locator(HOME_ROWS, { has: page.locator('.dh-doc-open', { hasText: text }) })
}

/** one item of the open row menu, by its action id (open, move, rename, delete, ...) */
export function rowMenuAction(page: Page, id: string): Locator {
  return page.locator(`.uw-row-menu-list [data-folder-action="${id}"]`)
}

/**
 * Simulates the OS handing a protocol URL to an already-running app on
 * Windows/Linux: a second process started with the URL in argv hits the
 * single-instance lock, forwards its argv to the running instance and exits.
 * Resolves with the second process's exit code.
 */
export async function handoffUrlToRunningApp(
  userDataDir: string,
  url: string,
  env: Record<string, string> = {},
): Promise<number | null> {
  const require = createRequire(join(SHELL_DIR, 'package.json'))
  const executablePath = require('electron') as unknown as string
  const { ELECTRON_RUN_AS_NODE: _electronRunAsNode, ...hostEnv } = process.env
  const args: string[] = []
  if (process.platform === 'linux') args.push('--no-sandbox', '--disable-gpu')
  args.push(SHELL_DIR, url)
  const child = spawn(executablePath, args, {
    env: {
      ...hostEnv,
      GENOFFICE_USER_DATA: userDataDir,
      GENOFFICE_NO_SPARE_VIEW: '1',
      ...env,
      ...(process.platform === 'linux' ? { ELECTRON_DISABLE_SANDBOX: '1' } : {}),
    },
    stdio: 'ignore',
  })
  return new Promise((resolveExit, reject) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      reject(new Error('second instance did not exit after the single-instance handoff'))
    }, 30_000)
    child.once('error', (err) => {
      clearTimeout(timer)
      reject(err)
    })
    child.once('exit', (code) => {
      clearTimeout(timer)
      resolveExit(code)
    })
  })
}

/**
 * Playwright can attach to the Electron window mid-navigation and miss the
 * load lifecycle events entirely (Linux timing) — waitForLoadState then hangs
 * on a page that is actually loaded. Polling through evaluate uses the live
 * CDP session instead of the missed events.
 */
async function waitForDocumentReady(
  app: ElectronApplication,
  page: Page,
  timeoutMs = 30_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    // the pre-navigation about:blank document also reports readyState complete
    const ready = await page
      .evaluate(() =>
        document.readyState !== 'loading' && window.location.href !== 'about:blank'
          ? document.readyState
          : null,
      )
      .catch(() => null)
    if (ready) return
    await new Promise((r) => setTimeout(r, 100))
  }
  // process list tells renderer-spawn failures apart from slow loads
  const diag = await app
    .evaluate(({ app: electronApp, BrowserWindow }) => ({
      processes: electronApp.getAppMetrics().map((m) => m.type),
      contents: BrowserWindow.getAllWindows().map((w) => w.webContents.getURL()),
    }))
    .catch((e) => String(e))
  throw new Error(`Shell window never loaded (url: ${page.url()}, diag: ${JSON.stringify(diag)})`)
}

/**
 * Every prompt of the closing app is answered with Don't Save. The main process can collect the
 * promise of an evaluate before Playwright has read it; setting the answer again does no harm.
 */
async function answerDontSave(app: ElectronApplication): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await app.evaluate(({ dialog }) => {
        dialog.showMessageBox = (async () => ({
          response: 1,
          checkboxChecked: false,
        })) as typeof dialog.showMessageBox
      })
      return
    } catch (error) {
      if (attempt === 3 || !String(error).includes('promise was garbage collected')) throw error
    }
  }
}

/**
 * Close the app and return the recorded video path for the given page.
 *
 * Open editor tabs trigger a native Save/Don't Save/Cancel dialog on close,
 * which would block app.close() forever — stub the dialog to answer
 * "Don't Save" (button index 1) so shutdown stays unattended. If close still
 * hangs, force-kill the process after 20s and wait for close to finish.
 */
export async function closeAndSaveVideo(
  launched: LaunchedApp,
  name: string,
  requireGraceful = false,
): Promise<string | undefined> {
  const video = launched.page.video()
  const child = launched.child ?? launched.app.process()
  if (child.exitCode !== null || child.signalCode !== null) {
    throw new Error(
      `Electron exited before teardown (code=${child.exitCode}, signal=${child.signalCode})`,
    )
  }
  let forced = false
  const killTimer = setTimeout(() => {
    // SIGTERM can enter Electron's graceful quit path and leave it alive.
    // child.killed only means a signal was sent, not that the process exited.
    if (child.exitCode === null && child.signalCode === null) forced = child.kill('SIGKILL')
  }, 20_000)
  // Playwright counts the app as closed only once every process holding its stdio pipes is gone.
  // On Linux, after a PDF export sent in parts, Electron quits with code 0 while another process
  // of its group keeps the pipes open, and Playwright then waits until worker teardown times out.
  // Once Electron has exited, the group gets five seconds and is then killed, as Playwright's own
  // kill does, so the app counts as closed. The SIGKILL fallback above covers a live process only.
  const exited = new Promise<void>((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) resolve()
    else child.once('exit', () => resolve())
  })
  const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
  const close = async () => {
    const closed = launched.app.close().then(() => true)
    const settled = await Promise.race([closed, exited.then(() => pause(5_000)).then(() => false)])
    if (settled) return
    if (process.platform !== 'win32' && child.pid) {
      try {
        process.kill(-child.pid, 'SIGKILL')
      } catch {
        // the group is already gone
      }
    }
    await Promise.race([closed, pause(5_000)])
  }
  try {
    try {
      await answerDontSave(launched.app)
    } finally {
      await close()
    }
    // A closed protocol connection is not the OS exit status.
    if (child.exitCode === null && child.signalCode === null) await once(child, 'exit')
    if (forced && requireGraceful) throw new Error('Electron did not shut down within 20 seconds')
    // A launcher may use SIGTERM for the requested graceful shutdown (POSIX).
    if (
      !forced &&
      ((child.exitCode !== null && child.exitCode !== 0) ||
        (child.signalCode !== null && child.signalCode !== 'SIGTERM'))
    ) {
      throw new Error(
        `Electron crashed during teardown (code=${child.exitCode}, signal=${child.signalCode})`,
      )
    }
  } finally {
    clearTimeout(killTimer)
  }
  if (!video) return undefined
  const target = join(ARTIFACTS_DIR, 'videos', `${name}.webm`)
  try {
    await video.saveAs(target)
    return target
  } catch {
    return undefined
  }
}

/** Keep the operation's original failure even when its Electron process also failed. */
export async function withShellCleanup(
  launched: LaunchedApp,
  name: string,
  run: () => Promise<void>,
): Promise<void> {
  try {
    await run()
  } catch (primary) {
    try {
      await closeAndSaveVideo(launched, name, true)
    } catch (shutdown) {
      throw new AggregateError(
        [primary, shutdown],
        `${String(primary)}; teardown: ${String(shutdown)}`,
        { cause: shutdown },
      )
    }
    throw primary
  }
  await closeAndSaveVideo(launched, name, true)
}

export function screenshotPath(name: string): string {
  return join(ARTIFACTS_DIR, 'screenshots', `${name}.png`)
}

/** Select a local fixture through the native picker, just as a user grants the shell a file. */
export async function openFixtureFromPicker(
  { app, page }: LaunchedApp,
  file: string,
): Promise<void> {
  await app.evaluate(({ dialog }, path) => {
    const original = dialog.showOpenDialog
    dialog.showOpenDialog = async () => {
      dialog.showOpenDialog = original
      return { canceled: false, filePaths: [path] }
    }
  }, file)
  await page.evaluate(() => window.aiOffice.browse())
}

/**
 * Wait for a page whose URL contains `urlPart` (e.g. an editor WebContentsView).
 * Checks windows that already exist before listening, so it never races the
 * view being created between launch and the first waitForEvent call.
 */
export async function waitForPageWithUrl(
  app: ElectronApplication,
  urlPart: string,
  timeoutMs = 30_000,
): Promise<Page> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    for (const candidate of app.windows()) {
      if (candidate.url().includes(urlPart)) return candidate
      // page.url() stays empty when attach raced navigation; ask the document
      const href = await candidate.evaluate(() => window.location.href).catch(() => '')
      if (href.includes(urlPart)) return candidate
    }
    const remaining = deadline - Date.now()
    if (remaining <= 0) throw new Error(`No window with URL containing "${urlPart}"`)
    await app.waitForEvent('window', { timeout: Math.min(remaining, 1_000) }).catch(() => {})
  }
}

/**
 * A narrow window folds Sheets ribbon groups into one button (Excel's ribbon
 * scaling): open the control's group first when it is folded away. A command
 * run from the popup closes it, so call this before every click. A role locator
 * needs `includeHidden`, or a folded control is not found at all.
 */
export async function revealRibbonControl(page: Page, control: Locator): Promise<Locator> {
  // The groups fold in the frame after a tab switch. Asked before that, a
  // control that is about to be folded away still counts as visible.
  await control.waitFor({ state: 'attached' })
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  )
  if (await control.isVisible()) return control
  await page.locator('.ribbon-group', { has: control }).locator('.ribbon-group-fold').click()
  return control
}
