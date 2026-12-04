import path from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { connectRenderer } from '../../bench/app-proof'
import {
  createScratchProfile,
  freePort,
  startElectronApp,
  stopElectronApp,
} from '../../bench/electron-installed-app'
import { unpackagedApp } from '../../perf-gate/ab-run'
import { launchOpenWaggleElectron } from '../../playwright-electron-launcher'

/** The built app, hidden, on a scratch profile: `<profile>/user-data` and `<profile>/home`. */
export interface LaunchedApp {
  /** The Electron main process, where the launch gives a handle on it. */
  readonly app: ElectronApplication | null
  readonly page: Page
  readonly close: () => Promise<void>
}

const LAUNCH_TIMEOUT_MS = 120_000

/**
 * Playwright's Electron launch gives a handle on the main process, to size the window and ask for
 * its frames. On Windows the app is started the way the Electron bench and the Performance Gate
 * start it there: spawned with a DevTools port and attached to over CDP.
 */
export async function launchQaApp(input: {
  readonly rootDir: string
  readonly profile: string
  readonly projectPath: string
  /** Attach over CDP on any platform, to try the Windows path elsewhere. */
  readonly overCdp: boolean
}) {
  const userDataDir = path.join(input.profile, 'user-data')
  const homeDir = path.join(input.profile, 'home')
  if (process.platform !== 'win32' && !input.overCdp) {
    const app = await launchOpenWaggleElectron({
      cwd: input.projectPath,
      appPath: input.rootDir,
      userDataDir,
      homeDir,
      hidden: true,
    })
    const launched: LaunchedApp = {
      app,
      page: await app.firstWindow(),
      close: () => app.close(),
    }
    return launched
  }
  const started = startElectronApp({
    app: unpackagedApp(input.rootDir),
    // It creates the home directory: without one Windows cannot resolve the app's data paths.
    profile: createScratchProfile(input.profile),
    cdpPort: await freePort(),
  })
  try {
    const { browser, page } = await connectRenderer(started.cdpPort, LAUNCH_TIMEOUT_MS)
    const launched: LaunchedApp = {
      app: null,
      page,
      close: async () => {
        await browser.close().catch(() => undefined)
        await stopElectronApp(started)
      },
    }
    return launched
  } catch (error) {
    console.error(started.logLines.join('\n'))
    await stopElectronApp(started)
    throw error
  }
}
