import { execFile as execFileCallback } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { Schema } from '@shared/schema'
import { objectFields, unknownField } from '../support/object-fields'

const execFile = promisify(execFileCallback)

const WORKFLOW_PATH = path.join(process.cwd(), '.github/workflows/release.yml')
const VERSION = '1.0.0-beta.56'
const CHECK = 'Verify macOS installers'
const INSTALLERS = [
  `openwaggle-${VERSION}-arm64.dmg`,
  `openwaggle-${VERSION}-x64.dmg`,
  `openwaggle-${VERSION}-arm64.zip`,
  `openwaggle-${VERSION}-x64.zip`,
]

const workflowSchema = Schema.Struct({
  jobs: Schema.Record(
    Schema.String,
    Schema.Struct({
      'runs-on': Schema.String,
      strategy: unknownField,
      steps: Schema.Array(
        Schema.Struct({
          name: Schema.optional(Schema.String),
          uses: Schema.optional(Schema.String),
          run: Schema.optional(Schema.String),
        }),
      ),
    }),
  ),
})

async function readJobs() {
  const workflow = objectFields(workflowSchema, parse(await fs.readFile(WORKFLOW_PATH, 'utf8')))
  if (workflow === undefined) throw new Error('release.yml is malformed.')
  return workflow.jobs
}

async function buildSteps() {
  const build = (await readJobs())['build-macos']
  if (build === undefined) throw new Error('release.yml has no build-macos job.')
  return build.steps
}

// Stands in for `hdiutil`: every call is recorded, and an attach fails as often as the fixture
// says before it prints what the real one prints for a mounted image.
const HDIUTIL_MOCK = String.raw`
hdiutil() {
  echo "$*" >> "$TEST_CALLS"
  [ "$1" = attach ] || return 0
  local failures
  failures=$(cat "$TEST_ATTACH_FAILURES")
  if [ "$failures" -gt 0 ]; then
    echo $((failures - 1)) > "$TEST_ATTACH_FAILURES"
    echo "hdiutil: attach failed - Resource busy" >&2
    return 1
  fi
  printf '/dev/disk4\tGUID_partition_scheme\t\n/dev/disk4s1\tApple_HFS\t%s\n' "$TEST_VOLUME"
}
sleep() { echo "sleep $*" >> "$TEST_CALLS"; }
`

describe('the macOS installer check of a release', () => {
  let directory = ''
  let volume = ''

  beforeEach(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-macos-installers-'))
    // A mounted DMG's volume name has spaces.
    volume = path.join(directory, 'Volumes', `OpenWaggle ${VERSION}-arm64`)
    const binary = path.join(volume, 'OpenWaggle.app/Contents/MacOS/OpenWaggle')
    await fs.mkdir(path.dirname(binary), { recursive: true })
    await fs.writeFile(binary, '', { mode: 0o755 })
    await fs.mkdir(path.join(directory, 'dist'))
    await Promise.all(
      INSTALLERS.map((name) => fs.writeFile(path.join(directory, 'dist', name), '')),
    )
  })

  afterEach(async () => {
    await fs.rm(directory, { recursive: true, force: true })
  })

  async function runCheck(attachFailures = 0) {
    const step = (await buildSteps()).find((candidate) => candidate.name === CHECK)
    if (step?.run === undefined) throw new Error(`build-macos has no "${CHECK}" script.`)
    const calls = path.join(directory, 'calls')
    const failures = path.join(directory, 'attach-failures')
    await Promise.all([fs.writeFile(calls, ''), fs.writeFile(failures, String(attachFailures))])
    const result = await execFile('bash', ['-c', `${HDIUTIL_MOCK}\n${step.run}`], {
      cwd: directory,
      env: {
        PATH: process.env.PATH,
        RELEASE_VERSION: VERSION,
        TEST_CALLS: calls,
        TEST_ATTACH_FAILURES: failures,
        TEST_VOLUME: volume,
      },
    }).then(
      () => 'passed',
      () => 'failed',
    )
    return { result, calls: (await fs.readFile(calls, 'utf8')).trim().split('\n') }
  }

  it('asks GitHub for one macOS runner per release', async () => {
    const macosJobs = Object.entries(await readJobs())
      .filter(([, job]) => JSON.stringify([job['runs-on'], job.strategy]).includes('macos'))
      .map(([name]) => name)

    expect(macosJobs).toEqual(['build-macos'])
  })

  it('runs in the job that builds the installers, before they are uploaded', async () => {
    const steps = await buildSteps()
    const check = steps.findIndex((step) => step.name === CHECK)
    const upload = steps.findIndex((step) => step.uses?.startsWith('actions/upload-artifact@'))

    expect(check).toBeGreaterThan(-1)
    expect(upload).toBeGreaterThan(check)
  })

  it('passes when both DMGs and both ZIPs exist and the arm64 DMG holds the app', async () => {
    const { result, calls } = await runCheck()

    expect(result).toBe('passed')
    expect(calls).toEqual([
      `attach -nobrowse -readonly dist/openwaggle-${VERSION}-arm64.dmg`,
      `detach ${volume} -quiet`,
    ])
  })

  it.each(INSTALLERS)('fails without %s', async (name) => {
    await fs.rm(path.join(directory, 'dist', name))

    expect((await runCheck()).result).toBe('failed')
  })

  it('fails when the DMG holds no app', async () => {
    await fs.rm(path.join(volume, 'OpenWaggle.app'), { recursive: true })

    expect((await runCheck()).result).toBe('failed')
  })

  it('fails when the app has no executable', async () => {
    await fs.chmod(path.join(volume, 'OpenWaggle.app/Contents/MacOS/OpenWaggle'), 0o644)

    expect((await runCheck()).result).toBe('failed')
  })

  it('attaches again when hdiutil fails, so a runner blip costs no rebuild', async () => {
    const { result, calls } = await runCheck(2)

    expect(result).toBe('passed')
    expect(calls.filter((call) => call.startsWith('attach'))).toHaveLength(3)
  })

  it('fails when hdiutil cannot attach the DMG in three attempts', async () => {
    const { result, calls } = await runCheck(3)

    expect(result).toBe('failed')
    expect(calls.filter((call) => call.startsWith('attach'))).toHaveLength(3)
  })
})
