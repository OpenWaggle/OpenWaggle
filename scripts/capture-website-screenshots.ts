import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { type ElectronApplication, expect, type Page } from '@playwright/test'
import { stopElectronQaSessionHost } from './electron-qa-shutdown'
import { launchOpenWaggleElectron } from './playwright-electron-launcher'
import { CAPTURES } from './website-screenshot-captures'
import { MODEL_SCENARIOS } from './website-screenshot-essentials-scenarios'
import { settleEssentials } from './website-screenshot-essentials-setup'
import { addFeatureProjectFiles } from './website-screenshot-feature-fixture'
import { featureSessionSeeder } from './website-screenshot-feature-sessions'
import {
  PROJECT_NAME,
  seedBrowserSession,
  seedMarketingSession,
} from './website-screenshot-fixture'
import { type HiveFixtureVariant, seedHiveExample } from './website-screenshot-hive-fixture'
import {
  capturesReadme,
  publishScreenshots,
  README_SCREENSHOTS,
  type ScreenshotFile,
  selectedScreenshots,
} from './website-screenshot-manifest'
import { type FixtureModelServer, startFixtureModelServer } from './website-screenshot-model-server'
import { writeFixturePiAgent } from './website-screenshot-pi-agent'
import {
  createScreenshotProject,
  SCREENSHOT_WORKTREE_IDS,
  type ScreenshotProject,
} from './website-screenshot-project'
import {
  README_CAPTURES,
  README_DEVICE_SCALE_ARGUMENTS,
  README_SCREENSHOT_DIRECTORY,
} from './website-screenshot-readme'
import { createScheduledTasks, scheduledTaskFixtures } from './website-screenshot-scheduled-tasks'
import { type CaptureContext, recordFailureEvidence, WINDOW_SIZE } from './website-screenshot-ui'
import { MEMORY_SCENARIOS } from './website-screenshot-memory-scenarios'
import { settleMemory } from './website-screenshot-memory-setup'
import { WAGGLE_SCENARIO } from './website-screenshot-waggle-captures'
import { scriptEnv } from './support/env'

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SCREENSHOT_OUTPUT_DIR = path.join(ROOT_DIR, 'website', 'public', 'screenshots')
/** The scratch profile's parent on macOS and Linux: its short paths show in Settings > Worktrees. */
const POSIX_TEMP_DIR = '/tmp'
/** `node` and the script path come before the user's arguments. */
const USER_ARGUMENT_OFFSET = 2

interface ScratchProfile {
  readonly root: string
  readonly userDataDir: string
  readonly homeDir: string
}

/** What a run captures: the website's images, or the README's (`--readme`). */
interface CaptureRun {
  readonly hive: HiveFixtureVariant
  readonly extraArguments: readonly string[]
  readonly outputDir: string
  readonly captures: readonly (readonly [
    ScreenshotFile,
    (context: CaptureContext) => Promise<void>,
  ])[]
}

function captureRun(argv: readonly string[]) {
  if (capturesReadme(argv)) {
    const run: CaptureRun = {
      hive: 'readme',
      extraArguments: README_DEVICE_SCALE_ARGUMENTS,
      outputDir: path.join(ROOT_DIR, README_SCREENSHOT_DIRECTORY),
      captures: README_SCREENSHOTS.map((file) => [file, README_CAPTURES[file]] as const),
    }
    return run
  }
  const run: CaptureRun = {
    hive: 'website',
    extraArguments: [],
    outputDir: SCREENSHOT_OUTPUT_DIR,
    captures: selectedScreenshots(argv).map((file) => [file, CAPTURES[file]] as const),
  }
  return run
}

async function launchApp(
  profile: ScratchProfile,
  projectPath: string,
  extraArguments: readonly string[],
) {
  console.info('[website-shots] launching the built app, hidden')
  const app = await launchOpenWaggleElectron({
    cwd: projectPath,
    appPath: ROOT_DIR,
    userDataDir: profile.userDataDir,
    homeDir: profile.homeDir,
    hidden: true,
    extraArguments,
    // The Run's own extensions (note tools, the hive tool), which automation otherwise leaves out.
    environment: { OPENWAGGLE_AUTOMATION_FIRST_PARTY_EXTENSIONS: '1' },
  })
  const page = await closingOnFailure(app, async () => {
    const firstWindow = await app.firstWindow()
    // The main window, the first one the app opened: with a Session pop-out open, the first window
    // Electron lists may be the pop-out.
    await app.evaluate(async ({ BrowserWindow }, { width, height }) => {
      BrowserWindow.getAllWindows()
        .filter((window) => !window.webContents.getURL().includes('window=pop-out'))
        .toSorted((first, second) => first.id - second.id)[0]
        ?.setBounds({ width, height })
    }, WINDOW_SIZE)
    await expect(firstWindow.getByRole('button', { name: 'New session' }).first()).toBeVisible()
    const runtime = await firstWindow.evaluate(() => ({
      hasApi: typeof window.api.getSessionDetail === 'function',
      isElectron: navigator.userAgent.includes('Electron'),
    }))
    if (!runtime.hasApi || !runtime.isElectron) {
      throw new Error('Screenshot capture did not reach the Electron app with its preload API.')
    }
    return firstWindow
  })
  return { app, page }
}

async function configureProject(page: Page, projectPath: string) {
  await page.evaluate(
    async ({ nextProjectPath, projectName }) => {
      await window.api.updateSettings({
        projectPath: nextProjectPath,
        recentProjects: [nextProjectPath],
        projectDisplayNames: { [nextProjectPath]: projectName },
      })
    },
    { nextProjectPath: projectPath, projectName: PROJECT_NAME },
  )
}

/**
 * Runs `step` with a launched app and closes the app if the step throws, so `main()`'s `finally`
 * never stops the Session Host while an Electron it does not know about could start another one.
 */
async function closingOnFailure<T>(app: ElectronApplication, step: () => Promise<T>) {
  try {
    return await step()
  } catch (error) {
    await app.close().catch(() => undefined)
    throw error
  }
}

/** Seeds the Host database the first launch created, then restarts so the GUI reads it fresh. */
async function launchSeededApp(
  profile: ScratchProfile,
  project: ScreenshotProject,
  run: CaptureRun,
) {
  const first = await launchApp(profile, project.projectPath, run.extraArguments)
  const hive = await closingOnFailure(first.app, async () => {
    await configureProject(first.page, project.projectPath)
    await seedMarketingSession(profile.userDataDir, project.projectPath)
    await seedBrowserSession(profile.userDataDir, project.projectPath)
    return seedHiveExample(profile.userDataDir, project, run.hive)
  })
  await first.app.close()
  const launched = await launchApp(profile, project.projectPath, run.extraArguments)
  await closingOnFailure(launched.app, async () => {
    await createScheduledTasks(
      launched.page,
      scheduledTaskFixtures({
        queenSessionId: hive.queenSessionId,
        projectPath: project.projectPath,
        now: new Date(),
      }),
    )
    await launched.page.reload()
    await expect(launched.page.getByRole('button', { name: 'New session' }).first()).toBeVisible()
  })
  const seedFeatureSessionsOnce = featureSessionSeeder({
    userDataDir: profile.userDataDir,
    project,
    homeDir: profile.homeDir,
  })
  return { ...launched, seedFeatureSessionsOnce }
}

function observeRendererErrors(page: Page) {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  return errors
}

/**
 * The scratch profile's parent. Its path shows in Settings > Worktrees and the Hive, so it uses
 * the plain system temporary directory rather than an agent's long per-Session scratch path.
 */
function scratchBase() {
  return process.platform === 'win32' ? os.tmpdir() : POSIX_TEMP_DIR
}

async function evidenceDirectory() {
  const base = scriptEnv().OPENWAGGLE_EVIDENCE_DIR
  if (base) {
    const directory = path.join(base, `website-screenshots-${Date.now()}`)
    await fs.mkdir(directory, { recursive: true })
    return directory
  }
  return fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-website-shots-evidence-'))
}

async function runCaptures(context: CaptureContext, captures: CaptureRun['captures']) {
  for (const [screenshot, capture] of captures) {
    try {
      await capture(context)
    } catch (error) {
      await recordFailureEvidence(context, screenshot.replace(/\.png$/, ''))
      throw error
    }
  }
}

async function main() {
  const run = captureRun(process.argv.slice(USER_ARGUMENT_OFFSET))
  const screenshots = run.captures.map(([file]) => file)
  const root = await fs.realpath(await fs.mkdtemp(path.join(scratchBase(), 'openwaggle-shots-')))
  const profile = {
    root,
    userDataDir: path.join(root, 'user-data'),
    homeDir: path.join(root, 'home'),
  }
  // Captures land here first and replace the website's images only when every one succeeded.
  const stagingDir = path.join(root, 'screenshots')
  await fs.mkdir(stagingDir)
  const evidenceDir = await evidenceDirectory()
  console.info('[website-shots] scratch profile', root)
  console.info('[website-shots] evidence', evidenceDir)
  let app: ElectronApplication | null = null
  let page: Page | null = null
  // The one scripted model behind every real Run; Pi reaches it through the scratch agent
  // directory's auth.json and models.json, written before the first launch.
  let model: FixtureModelServer | null = null
  try {
    model = await startFixtureModelServer([
      ...MODEL_SCENARIOS,
      WAGGLE_SCENARIO,
      ...MEMORY_SCENARIOS,
    ])
    await writeFixturePiAgent({ ...profile, model })
    const project = await createScreenshotProject({
      rootDir: ROOT_DIR,
      projectPath: path.join(root, PROJECT_NAME),
      homeDir: profile.homeDir,
      worktreeIds: SCREENSHOT_WORKTREE_IDS,
    })
    await addFeatureProjectFiles(project, profile.homeDir)
    const launched = await launchSeededApp(profile, project, run)
    app = launched.app
    page = launched.page
    const rendererErrors = observeRendererErrors(launched.page)
    await runCaptures(
      {
        app,
        page: launched.page,
        outputDir: stagingDir,
        evidenceDir,
        homeDir: profile.homeDir,
        userDataDir: profile.userDataDir,
        model,
        seedFeatureSessionsOnce: launched.seedFeatureSessionsOnce,
      },
      run.captures,
    )
    if (rendererErrors.length > 0) {
      throw new Error(`Screenshot capture saw renderer errors: ${rendererErrors.join(' | ')}`)
    }
    await publishScreenshots({ stagingDir, outputDir: run.outputDir, screenshots })
    console.info('[website-shots] screenshot capture complete')
  } finally {
    if (page) {
      await settleMemory(page).catch((error: unknown) => {
        console.warn('[website-shots] could not settle the Memory Chats', error)
      })
      await settleEssentials(page).catch((error: unknown) => {
        console.warn('[website-shots] could not settle the essentials Sessions', error)
      })
    }
    await app?.close().catch(() => undefined)
    // Ends any Run still streaming from it before the Host is asked to drain.
    await model?.close()
    await releaseScratchProfile(profile)
  }
}

/**
 * The Session Host is detached from the GUI and would keep the profile's SQLite files open, so it
 * is stopped first. A Host that did not stop keeps its profile: deleting files a live Host holds
 * open is worse than leaving a scratch directory behind.
 */
async function releaseScratchProfile(profile: ScratchProfile) {
  try {
    await stopElectronQaSessionHost(profile.userDataDir)
  } catch (error) {
    console.error(`[website-shots] Session Host shutdown failed; kept ${profile.root}`, error)
    process.exitCode = 1
    return
  }
  await fs.rm(profile.root, { recursive: true, force: true })
}

void main().catch((error: unknown) => {
  const message = error instanceof Error ? (error.stack ?? error.message) : String(error)
  console.error(message)
  process.exitCode = 1
})
