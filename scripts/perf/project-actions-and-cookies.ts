/**
 * Project action and browser import hot paths of ADR 0089, timed on Node as the app runs them:
 *
 * - `launch`: a Project action started through the action process runner, from `start` to its
 *   first output (`/bin/echo` in an owned PTY), then waited until it closes.
 * - `capture`: a setup that exports one variable, run through the preparation executor with
 *   environment capture, from the call until it returns the captured environment.
 * - `cookies`: one Chromium profile's cookie store (`--cookies` v10 cookies, Linux key, schema 24)
 *   imported through `readChromiumCookies`: size check, snapshot, decryption.
 *
 *   bun build scripts/perf/project-actions-and-cookies.ts --target=node --format=esm \
 *     --external node-pty --external @napi-rs/keyring --external better-sqlite3 \
 *     --outdir node_modules/.cache/openwaggle/<build>
 *   node node_modules/.cache/openwaggle/<build>/project-actions-and-cookies.js
 *     [--runs 30] [--cookies 5000] [--out <file.json>]
 *
 * The native addons stay external (node-script-bundle.ts writes one file and cannot carry them),
 * so the bundle lives under node_modules to find them. Compare two builds by bundling this script
 * on each and running the bundles in turns on the same machine.
 */
import '../../src/main/install-node-platform-services'
import { createCipheriv, createHash, pbkdf2Sync } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'
import Database from 'better-sqlite3'
import { createActionProcessRunner } from '../../src/main/adapters/project-actions/action-process'
import { createPreparationExecutor } from '../../src/main/adapters/project-actions/preparation-process'
import { readChromiumCookies } from '../../src/main/browser-import/chromium-cookie-reader'
import { quantile } from './lib/perf-stats'

const DEFAULT_RUNS = 30
const DEFAULT_COOKIES = 5_000
const WARM_UP_RUNS = 3
const DECIMAL = 10
const P50 = 0.5
const P95 = 0.95
const ROUNDING = 100
const CHROMIUM_SCHEMA = 24
const CBC_IV = Buffer.alloc(16, 0x20)
const LINUX_KEY = pbkdf2Sync('peanuts', 'saltysalt', 1, 16, 'sha1')
const EXPIRES_UTC = 13_400_000_000_000_000
const COOKIE_HOSTS = 500
const COOKIE_VALUE_PADDING = 40

const { values } = parseArgs({
  options: {
    runs: { type: 'string' },
    cookies: { type: 'string' },
    out: { type: 'string' },
  },
})

function count(value: string | undefined, fallback: number) {
  return value === undefined ? fallback : Number.parseInt(value, DECIMAL)
}

function encryptedCookie(value: string, domain: string) {
  const plaintext = Buffer.concat([
    createHash('sha256').update(domain).digest(),
    Buffer.from(value),
  ])
  const cipher = createCipheriv('aes-128-cbc', LINUX_KEY, CBC_IV)
  return Buffer.concat([Buffer.from('v10'), cipher.update(plaintext), cipher.final()])
}

function makeCookieStore(file: string, cookies: number) {
  const database = new Database(file)
  database.exec(`
    CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    INSERT INTO meta (key, value) VALUES ('version', '${String(CHROMIUM_SCHEMA)}');
    CREATE TABLE cookies (
      host_key TEXT NOT NULL, name TEXT NOT NULL, value TEXT NOT NULL,
      encrypted_value BLOB NOT NULL, path TEXT NOT NULL, expires_utc INTEGER NOT NULL,
      is_secure INTEGER NOT NULL, is_httponly INTEGER NOT NULL, samesite INTEGER NOT NULL,
      top_frame_site_key TEXT NOT NULL
    );
  `)
  const insert = database.prepare(
    `INSERT INTO cookies VALUES (?, ?, '', ?, '/', ${String(EXPIRES_UTC)}, 1, 1, 1, '')`,
  )
  database.exec('BEGIN')
  for (let index = 0; index < cookies; index += 1) {
    const host = `.site-${index % COOKIE_HOSTS}.example`
    insert.run(
      host,
      `cookie_${index}`,
      encryptedCookie(`value-${index}-${'x'.repeat(COOKIE_VALUE_PADDING)}`, host),
    )
  }
  database.exec('COMMIT')
  database.close()
}

async function time(runs: number, operation: () => Promise<number | undefined>) {
  for (let index = 0; index < WARM_UP_RUNS; index += 1) await operation()
  const samples: number[] = []
  for (let index = 0; index < runs; index += 1) {
    const started = performance.now()
    const measured = await operation()
    samples.push(measured ?? performance.now() - started)
  }
  return samples
}

function rounded(value: number | null) {
  return value === null ? null : Math.round(value * ROUNDING) / ROUNDING
}

async function main() {
  const runs = count(values.runs, DEFAULT_RUNS)
  const root = await mkdtemp(path.join(tmpdir(), 'openwaggle-perf-actions-'))
  try {
    const runner = createActionProcessRunner('perf')
    const launch = async () => {
      const started = performance.now()
      let firstOutput: number | undefined
      const child = await runner.start({
        invocation: { type: 'executable', executable: '/bin/echo', args: ['ready'], cwd: root },
        environment: {},
        onOutput: () => {
          firstOutput ??= performance.now() - started
        },
      })
      await child.closed
      await child.stop()
      return firstOutput
    }
    const execute = createPreparationExecutor(runner, path.join(root, 'preparation'), 'perf')
    const workspace = { workspaceId: 'perf', projectPath: root, workspacePath: root }
    const capture = async () => {
      const prepared = await execute({
        workspace,
        invocation: { type: 'command', command: 'export OW_PERF=ready', directory: '.' },
        environment: { SHELL: '/bin/bash' },
        captureEnvironment: true,
        onOutput: () => {},
      })
      if (prepared.exitCode !== 0) throw new Error('The setup failed.')
      return undefined
    }
    const cookieStore = path.join(root, 'Cookies')
    makeCookieStore(cookieStore, count(values.cookies, DEFAULT_COOKIES))
    const cookies = async () => {
      const result = await readChromiumCookies({
        cookieDatabasePath: cookieStore,
        platform: 'linux',
      })
      if (result.cookies.length === 0) throw new Error('No cookie was decrypted.')
      return undefined
    }
    const samples = {
      launch: await time(runs, launch),
      capture: await time(runs, capture),
      cookies: await time(runs, cookies),
    }
    await execute.shutdown()
    for (const [name, list] of Object.entries(samples)) {
      console.log(
        `${name}: p50 ${rounded(quantile(list, P50))} ms, p95 ${rounded(quantile(list, P95))} ms (${list.length} runs)`,
      )
    }
    if (values.out !== undefined) await writeFile(values.out, JSON.stringify(samples))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

await main()
