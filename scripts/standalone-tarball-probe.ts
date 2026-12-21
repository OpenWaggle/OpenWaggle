/**
 * Isolated environment builder and bundled-Node runtime probe for `scripts/standalone-tarball-smoke.ts`.
 * Dependency-free on purpose so the release verifier can run it with plain Node or Bun.
 */
import { execFile as execFileCallback } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'

const execFile = promisify(execFileCallback)

const PROBE_TIMEOUT_MS = 60_000
const PROBE_MAX_BUFFER_BYTES = 16 * 1024 * 1024
const EXECUTABLE_BIT_MASK = 0o111

/** Minimal POSIX utilities exposed on the smoke's PATH (never `node`, `electron`, or `bun`). */
const ALLOWED_PATH_TOOLS = [
  'sh',
  'readlink',
  'dirname',
  'basename',
  'pwd',
  'env',
  'true',
  'false',
  'git',
] as const

const SYSTEM_BIN_DIRS = ['/usr/bin', '/bin'] as const

export interface StandaloneMetadata {
  readonly kind: string
  readonly version: string
  readonly platform: string
  readonly arch: string
  readonly nodeVersion: string
  readonly supportTier: string
}

async function isExecutableFile(filePath: string) {
  return fs
    .stat(filePath)
    .then((stat) => stat.isFile() && (stat.mode & EXECUTABLE_BIT_MASK) !== 0)
    .catch(() => false)
}

/**
 * Builds a minimal PATH directory containing only POSIX tools and no `node`, `nodejs`,
 * `electron`, or `bun`, proving the extracted tarball runs completely standalone.
 */
export async function createIsolatedSmokePath(binDirectory: string) {
  await fs.mkdir(binDirectory, { recursive: true })
  for (const tool of ALLOWED_PATH_TOOLS) {
    for (const systemDir of SYSTEM_BIN_DIRS) {
      const candidate = path.join(systemDir, tool)
      if (!(await isExecutableFile(candidate))) continue
      await fs.symlink(candidate, path.join(binDirectory, tool))
      break
    }
  }
  return binDirectory
}

/**
 * No `OPENWAGGLE_USER_DATA_DIR`: the Host resolves its default state root under the isolated
 * `XDG_CONFIG_HOME`, which is how the smoke reads the Build channel the bundle baked.
 */
export async function createIsolatedSmokeEnvironment(workDirectory: string) {
  const binDirectory = path.join(workDirectory, 'isolated-bin')
  const homeDirectory = path.join(workDirectory, 'home')
  const tmpDirectory = path.join(workDirectory, 'tmp')
  const hostTmpDirectory = path.join(workDirectory, 'host-tmp')
  await Promise.all([
    fs.mkdir(homeDirectory, { recursive: true }),
    fs.mkdir(tmpDirectory, { recursive: true }),
    fs.mkdir(hostTmpDirectory, { recursive: true }),
  ])
  const isolatedPath = await createIsolatedSmokePath(binDirectory)
  const env: NodeJS.ProcessEnv = {
    PATH: isolatedPath,
    HOME: homeDirectory,
    TMPDIR: tmpDirectory,
    XDG_CONFIG_HOME: path.join(homeDirectory, '.config'),
    XDG_DATA_HOME: path.join(homeDirectory, '.local', 'share'),
    XDG_STATE_HOME: path.join(homeDirectory, '.local', 'state'),
    XDG_CACHE_HOME: path.join(homeDirectory, '.cache'),
    OPENWAGGLE_HOST_TMPDIR: hostTmpDirectory,
  }
  return env
}

export async function assertNoHostNodeOrElectronOnPath(env: NodeJS.ProcessEnv) {
  for (const forbidden of ['node', 'nodejs', 'electron', 'bun']) {
    const found = await execFile('/bin/sh', ['-c', `command -v ${forbidden}`], { env })
      .then((result) => result.stdout.trim())
      .catch(() => '')
    if (found.length > 0) {
      throw new Error(`Isolated smoke PATH unexpectedly exposes ${forbidden} at ${found}.`)
    }
  }
}

function readRequiredStringField(fields: ReadonlyMap<string, unknown>, key: string) {
  const value = fields.get(key)
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`app/standalone.json is missing string field ${key}.`)
  }
  return value
}

export async function readStandaloneMetadata(rootDirectory: string) {
  const raw = await fs.readFile(path.join(rootDirectory, 'app', 'standalone.json'), 'utf8')
  const parsed: unknown = JSON.parse(raw)
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('app/standalone.json must be a JSON object.')
  }
  const fields = new Map<string, unknown>(Object.entries(parsed))
  const kind = readRequiredStringField(fields, 'kind')
  if (kind !== 'standalone-host') {
    throw new Error(`Unexpected standalone.json kind: ${kind}.`)
  }
  return {
    kind,
    version: readRequiredStringField(fields, 'version'),
    platform: readRequiredStringField(fields, 'platform'),
    arch: readRequiredStringField(fields, 'arch'),
    nodeVersion: readRequiredStringField(fields, 'nodeVersion'),
    supportTier: readRequiredStringField(fields, 'supportTier'),
  } satisfies StandaloneMetadata
}

export async function verifyTarballResources(rootDirectory: string) {
  const docsIndexRaw = await fs.readFile(
    path.join(rootDirectory, 'openwaggle-docs', 'index.json'),
    'utf8',
  )
  const docsIndex: unknown = JSON.parse(docsIndexRaw)
  if (
    typeof docsIndex !== 'object' ||
    docsIndex === null ||
    !('pages' in docsIndex) ||
    !Array.isArray(docsIndex.pages) ||
    docsIndex.pages.length === 0
  ) {
    throw new Error('openwaggle-docs/index.json is missing a non-empty pages array.')
  }
  const notices = await fs.readFile(path.join(rootDirectory, 'THIRD_PARTY_NOTICES.md'), 'utf8')
  if (notices.trim().length === 0) {
    throw new Error('THIRD_PARTY_NOTICES.md is empty.')
  }
}

const TARBALL_RUNTIME_PROBE_SCRIPT = `
const { createRequire } = require('node:module');
const path = require('node:path');
const fs = require('node:fs');

async function main() {
  const rootDir = process.argv[1];
  const expectedNodeVersion = process.argv[2];
  if (process.versions.node !== expectedNodeVersion) {
    throw new Error('Expected bundled Node ' + expectedNodeVersion + ', got ' + process.versions.node);
  }
  if (typeof globalThis.gc !== 'function') {
    throw new Error('Expected --expose-gc to expose globalThis.gc.');
  }
  const appRequire = createRequire(path.join(rootDir, 'app', 'package.json'));

  const Database = appRequire('better-sqlite3');
  const db = new Database(':memory:');
  const row = db.prepare('SELECT 1 + 1 AS sum').get();
  db.close();
  if (!row || row.sum !== 2) throw new Error('better-sqlite3 query returned unexpected result.');

  const pty = appRequire('node-pty');
  const ptyOutput = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('node-pty probe timed out.')), 15000);
    let output = '';
    const proc = pty.spawn('/bin/sh', ['-c', 'printf host-pty-ok'], {
      cols: 80,
      rows: 24,
      cwd: rootDir,
      env: process.env,
    });
    proc.onData((chunk) => { output += chunk; });
    proc.onExit(({ exitCode }) => {
      clearTimeout(timer);
      if (exitCode !== 0) reject(new Error('node-pty exited with code ' + String(exitCode)));
      else resolve(output);
    });
  });
  if (!String(ptyOutput).includes('host-pty-ok')) {
    throw new Error('node-pty probe output missing marker: ' + JSON.stringify(ptyOutput));
  }

  const sharp = appRequire('sharp');
  const png = await sharp({
    create: { width: 1, height: 1, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 1 } },
  }).png().toBuffer();
  const meta = await sharp(png).metadata();
  if (meta.format !== 'png') throw new Error('sharp metadata format was ' + String(meta.format));

  const ort = appRequire('onnxruntime-node');
  if (!ort || typeof ort.InferenceSession !== 'function') {
    throw new Error('onnxruntime-node did not export InferenceSession.');
  }

  const jitiModulePath = path.join(rootDir, 'app', 'out', 'main', 'jiti-module.js');
  if (!fs.existsSync(jitiModulePath)) {
    throw new Error('Missing lazy module ' + jitiModulePath);
  }
  appRequire(jitiModulePath);

  console.log(JSON.stringify({
    nodeVersion: process.versions.node,
    checked: ['better-sqlite3', 'node-pty', 'sharp', 'onnxruntime-node', 'jiti-module', 'expose-gc'],
  }));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack || error.message : String(error));
  process.exit(1);
});
`

export async function runBundledNodeRuntimeProbe(input: {
  readonly rootDirectory: string
  readonly expectedNodeVersion: string
  readonly env: NodeJS.ProcessEnv
}) {
  const bundledNode = path.join(input.rootDirectory, 'node', 'bin', 'node')
  const { stdout } = await execFile(
    bundledNode,
    [
      '--expose-gc',
      '-e',
      TARBALL_RUNTIME_PROBE_SCRIPT,
      input.rootDirectory,
      input.expectedNodeVersion,
    ],
    {
      env: input.env,
      timeout: PROBE_TIMEOUT_MS,
      maxBuffer: PROBE_MAX_BUFFER_BYTES,
    },
  )
  return stdout.trim()
}
