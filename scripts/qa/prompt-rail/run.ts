/**
 * QA of the prompt rail (ADR 0075) in the built app, hidden, on a scratch profile with seeded
 * Sessions of 3, 8, 60 and 1,500 prompts. It drives the rail the way a person does (pointer,
 * wheel, keyboard), measures what it costs in a production build, and writes a report and
 * screenshots. Run `bun run build` first.
 *
 *   bun scripts/qa/prompt-rail/run.ts [--out <dir>] [--cdp]
 */
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import type { ElectronApplication, Page } from '@playwright/test'
import { stopElectronQaSessionHost } from '../../electron-qa-shutdown'
import {
  checkContrast,
  checkFarJump,
  checkHugeSession,
  checkKeyboard,
  checkMarkers,
  checkNarrowWindow,
  checkNearJump,
  checkPreview,
  checkReducedMotion,
  type CheckResult,
  checkScrub,
  checkShortSession,
  checkWheel,
} from './checks'
import { launchQaApp } from './launch'
import { measureRail, type RailMeasurements } from './measure'
import {
  frameIntervalMs,
  type QaContext,
  screenshot,
  setViewport,
  smoothScrollAnimates,
  STEP_TIMEOUT_MS,
  WIDE_WINDOW,
} from './page'
import { QA_SESSIONS, seedQaSessions } from './seed'

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const FIRST_ARGUMENT = 2
const JSON_INDENT = 2
const FRAME_SAMPLE = 10
const SLOW_FRAME_MS = 50
const PROJECT_NAME = 'rail-qa'
const CHECKS = [
  checkShortSession,
  checkMarkers,
  checkContrast,
  checkPreview,
  checkNearJump,
  checkFarJump,
  checkScrub,
  checkKeyboard,
  checkWheel,
  checkHugeSession,
  checkNarrowWindow,
  checkReducedMotion,
] as const

async function launch(profile: string, projectPath: string, overCdp: boolean) {
  console.info('[rail-qa] launching the built app, hidden')
  const launched = await launchQaApp({ rootDir: ROOT_DIR, profile, projectPath, overCdp })
  await launched.page
    .getByRole('button', { name: 'New session' })
    .first()
    .waitFor({ timeout: STEP_TIMEOUT_MS })
  return launched
}

async function seed(page: Page, profile: string, projectPath: string) {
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
  console.info('[rail-qa] seeding sessions')
  await seedQaSessions(path.join(profile, 'user-data'), projectPath)
  await page.reload()
  await page
    .getByRole('navigation', { name: 'Sidebar' })
    .getByRole('button', { name: QA_SESSIONS.huge.title, exact: true })
    .first()
    .waitFor({ timeout: STEP_TIMEOUT_MS })
}

/**
 * The page's frame interval. A hidden window under Xvfb paints about once a second; subscribing
 * to its frames makes the compositor produce them at the usual rate.
 */
async function frames(app: ElectronApplication | null, page: Page) {
  const hidden = await frameIntervalMs(page, FRAME_SAMPLE)
  console.info(`[rail-qa] frame interval ${hidden.toFixed(1)} ms`)
  if (hidden <= SLOW_FRAME_MS || !app) return hidden
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.webContents.beginFrameSubscription(() => undefined)
  })
  return frameIntervalMs(page, FRAME_SAMPLE)
}

async function runChecks(context: QaContext) {
  const results: CheckResult[] = []
  for (const check of CHECKS) {
    try {
      results.push(await check(context))
    } catch (error) {
      await screenshot(context, `failed-${check.name}`).catch(() => undefined)
      results.push({ name: check.name, pass: false, detail: String(error).split('\n')[0] ?? '' })
    }
    const last = results.at(-1)
    console.info(
      `[rail-qa] ${last?.pass ? 'pass' : 'FAIL'} ${last?.name ?? ''}: ${last?.detail ?? ''}`,
    )
  }
  return results
}

interface Report {
  readonly platform: string
  readonly frameMs: number
  readonly reducedMotion: boolean
  readonly smoothScroll: boolean
  readonly viewportOverride: boolean
  readonly checks: readonly CheckResult[]
  readonly rendererErrors: readonly string[]
  readonly measurements: RailMeasurements | null
}

function markdown(report: Report) {
  const { measurements } = report
  return [
    `### Prompt rail QA on ${report.platform}`,
    '',
    `Production build, hidden window. Frame interval ${report.frameMs.toFixed(1)} ms, system reduced motion ${String(report.reducedMotion)}, Chromium animates a smooth scroll ${String(report.smoothScroll)}, layout by device-metrics override ${String(report.viewportOverride)}.`,
    '',
    '| Check | Result | Detail |',
    '| --- | --- | --- |',
    ...report.checks.map(
      (check) => `| ${check.name} | ${check.pass ? 'Pass' : 'FAIL'} | ${check.detail} |`,
    ),
    `| No renderer errors | ${report.rendererErrors.length === 0 ? 'Pass' : 'FAIL'} | ${report.rendererErrors.join(' / ') || 'none'} |`,
    '',
    ...(measurements
      ? [
          '| Measurement (1,500 prompts) | Result |',
          '| --- | --- |',
          `| Rail script time over ${String(measurements.scroll.frames)} scrolled frames | ${String(measurements.scroll.railMs)} ms of ${String(measurements.scroll.scriptMs)} ms script |`,
          `| Frame interval while scrolling | p50 ${String(measurements.scroll.frameP50Ms)} ms, p95 ${String(measurements.scroll.frameP95Ms)} ms |`,
          `| Rail script time per pointer move (${String(measurements.pointer.moves)} moves) | ${String(measurements.pointer.railMsPerMove)} ms |`,
        ]
      : ['Measurements failed.']),
    '',
  ].join('\n')
}

async function qa(outputDir: string, profile: string, overCdp: boolean) {
  const projectPath = path.join(profile, PROJECT_NAME)
  await fs.mkdir(projectPath, { recursive: true })
  await fs.writeFile(path.join(projectPath, 'README.md'), '# rail-qa\n', 'utf8')
  const { app, page, close } = await launch(profile, projectPath, overCdp)
  try {
    const rendererErrors: string[] = []
    page.on('pageerror', (error) => rendererErrors.push(error.message))
    page.on('console', (message) => {
      if (message.type() === 'error') rendererErrors.push(message.text())
    })
    await seed(page, profile, projectPath)
    const base = { app, page, cdp: await page.context().newCDPSession(page), outputDir }
    const sizing: QaContext = {
      ...base,
      viewportOverride: false,
      frameMs: 0,
      reducedMotion: false,
      smoothScroll: true,
    }
    await setViewport(sizing, WIDE_WINDOW)
    const reducedMotion = await page.evaluate(
      () => window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    )
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    const context: QaContext = {
      ...base,
      viewportOverride: sizing.viewportOverride,
      frameMs: await frames(app, page),
      reducedMotion,
      smoothScroll: await smoothScrollAnimates(page),
    }
    const checks = await runChecks(context)
    const measurements = await measureRail(context).catch((error: unknown) => {
      console.error('[rail-qa] measurements failed', error)
      return null
    })
    const report: Report = {
      platform: `${process.platform}-${process.arch}`,
      frameMs: context.frameMs,
      reducedMotion: context.reducedMotion,
      smoothScroll: context.smoothScroll,
      viewportOverride: context.viewportOverride,
      checks,
      rendererErrors,
      measurements,
    }
    return report
  } finally {
    await close().catch(() => undefined)
  }
}

async function main() {
  const { values } = parseArgs({
    args: process.argv.slice(FIRST_ARGUMENT),
    options: { out: { type: 'string' }, cdp: { type: 'boolean', default: false } },
  })
  const outputDir = path.resolve(values.out ?? path.join(ROOT_DIR, 'out', 'prompt-rail-qa'))
  await fs.mkdir(outputDir, { recursive: true })
  const profile = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ow-rail-qa-')))
  try {
    const report = await qa(outputDir, profile, values.cdp)
    await fs.writeFile(
      path.join(outputDir, 'report.json'),
      JSON.stringify(report, null, JSON_INDENT),
    )
    await fs.writeFile(path.join(outputDir, 'report.md'), markdown(report))
    console.info(markdown(report))
    const failed = report.checks.some((check) => !check.pass) || report.rendererErrors.length > 0
    if (failed || report.measurements === null) process.exitCode = 1
  } finally {
    await stopElectronQaSessionHost(path.join(profile, 'user-data')).catch((error: unknown) => {
      console.error('[rail-qa] Session Host shutdown failed', error)
    })
    await fs.rm(profile, { recursive: true, force: true }).catch(() => undefined)
  }
}

void main().catch((error: unknown) => {
  console.error('[rail-qa] failed:', error instanceof Error ? error.message : String(error))
  if (error instanceof Error && error.stack) console.error(error.stack)
  process.exitCode = 1
})
