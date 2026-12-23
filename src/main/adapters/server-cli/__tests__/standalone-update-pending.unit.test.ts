import { chmodSync, existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { runStandaloneUpdateCli } from '../standalone-update-cli'
import { PENDING_UPDATE_FILE_NAME } from '../standalone-update-pending'
import { setUp } from './standalone-update-cli.test-support'
import { installHostVersion, removeTemporaryDirectories } from './standalone-update.test-support'

afterEach(removeTemporaryDirectories)

/** What an update killed with SIGKILL after it moved current to 1.1.0 leaves behind. */
async function interruptedAt(hostRoot: string, current: '1.0.0' | '1.1.0') {
  await installHostVersion(hostRoot, '1.1.0')
  await fs.rm(path.join(hostRoot, 'current'))
  await fs.symlink(current, path.join(hostRoot, 'current'))
  await fs.writeFile(
    path.join(hostRoot, PENDING_UPDATE_FILE_NAME),
    JSON.stringify({ from: '1.0.0', fromVersion: '1.0.0', to: '1.1.0' }),
  )
}

describe('openwaggle update after an interrupted update (ADR 0095)', () => {
  it('keeps the marker while the new Host starts and removes it once that Host answers', async () => {
    const { dependencies, hostRoot, hold } = await setUp()

    expect(await runStandaloneUpdateCli(['--yes'], dependencies)).toBe(0)

    expect(hold.markedAtStart).toEqual([true])
    expect(existsSync(path.join(hostRoot, PENDING_UPDATE_FILE_NAME))).toBe(false)
  })

  it('removes the marker once a failed update has moved back', async () => {
    const { dependencies, hostRoot, hold } = await setUp({ broken: ['1.1.0'] })

    expect(await runStandaloneUpdateCli(['--yes'], dependencies)).toBe(1)

    expect(hold.markedAtStart).toEqual([true, true])
    expect(existsSync(path.join(hostRoot, PENDING_UPDATE_FILE_NAME))).toBe(false)
  })

  it('refuses a --check until the next update moves back', async () => {
    const { dependencies, output, hostRoot, current } = await setUp()
    await interruptedAt(hostRoot, '1.1.0')

    expect(await runStandaloneUpdateCli(['--check'], dependencies)).toBe(6)

    expect(output.stderr).toContain('An earlier openwaggle update to 1.1.0 stopped before')
    expect(output.stderr).toContain('Run openwaggle update to move back to 1.0.0')
    expect(await current()).toBe('1.1.0')
    expect(existsSync(path.join(hostRoot, PENDING_UPDATE_FILE_NAME))).toBe(true)
  })

  it('moves current back to the version the interrupted update came from', async () => {
    const { dependencies, output, hostRoot, host, current, versions } = await setUp()
    await interruptedAt(hostRoot, '1.1.0')
    host.running = '1.1.0'

    expect(await runStandaloneUpdateCli(['--yes'], dependencies)).toBe(1)

    expect(dependencies.stopHost).toHaveBeenCalledWith({ ifIdle: true })
    expect(await current()).toBe('1.0.0')
    expect(host.running).toBe('1.0.0')
    expect(await versions()).toEqual(['1.0.0'])
    expect(existsSync(path.join(hostRoot, PENDING_UPDATE_FILE_NAME))).toBe(false)
    expect(output.stderr).toContain(
      'so OpenWaggle moved back to 1.0.0, whose Session Host is running again. Run openwaggle update again to retry.',
    )
  })

  it('tidies up and updates when the interrupted update had already moved back', async () => {
    const { dependencies, hostRoot, current } = await setUp()
    await interruptedAt(hostRoot, '1.0.0')

    expect(await runStandaloneUpdateCli(['--yes'], dependencies)).toBe(0)

    expect(await current()).toBe('1.1.0')
    expect(existsSync(path.join(hostRoot, PENDING_UPDATE_FILE_NAME))).toBe(false)
  })

  it('never moves back from a newer version installed after the interrupted update', async () => {
    const { dependencies, output, hostRoot, current, versions } = await setUp()
    await interruptedAt(hostRoot, '1.1.0')
    // install.sh --server, from before it cleared the marker, then installed 1.2.0.
    await installHostVersion(hostRoot, '1.2.0')

    expect(await runStandaloneUpdateCli(['--check'], dependencies)).toBe(0)
    expect(await runStandaloneUpdateCli(['--yes'], dependencies)).toBe(0)

    expect(dependencies.stopHost).not.toHaveBeenCalled()
    expect(await current()).toBe('1.2.0')
    expect(await versions()).toEqual(['1.0.0', '1.2.0'])
    expect(existsSync(path.join(hostRoot, PENDING_UPDATE_FILE_NAME))).toBe(false)
    expect(output.stdout).toContain('OpenWaggle is up to date on the stable channel.')
  })

  it('removes a marker it cannot read without touching anything it names', async () => {
    const { dependencies, output, hostRoot, current } = await setUp()
    const outside = path.join(hostRoot, '..', 'keep')
    await fs.mkdir(outside)
    await fs.writeFile(
      path.join(hostRoot, PENDING_UPDATE_FILE_NAME),
      JSON.stringify({ from: '1.0.0', fromVersion: '1.0.0', to: '../keep' }),
    )

    expect(await runStandaloneUpdateCli(['--check'], dependencies)).toBe(0)
    expect(existsSync(path.join(hostRoot, PENDING_UPDATE_FILE_NAME))).toBe(true)

    expect(await runStandaloneUpdateCli(['--yes'], dependencies)).toBe(0)

    expect(output.stderr).toContain(`Removed ${PENDING_UPDATE_FILE_NAME}`)
    expect(existsSync(outside)).toBe(true)
    expect(await current()).toBe('1.1.0')
  })

  it('treats a marker that records the new Host answered as finished, and keeps that version', async () => {
    const { dependencies, hostRoot, current, versions } = await setUp()
    await interruptedAt(hostRoot, '1.1.0')
    await fs.writeFile(
      path.join(hostRoot, PENDING_UPDATE_FILE_NAME),
      JSON.stringify({ from: '1.0.0', fromVersion: '1.0.0', to: '1.1.0', answered: true }),
    )

    expect(await runStandaloneUpdateCli(['--check'], dependencies)).toBe(0)
    expect(await runStandaloneUpdateCli(['--yes'], dependencies)).toBe(0)

    expect(dependencies.stopHost).not.toHaveBeenCalled()
    expect(await current()).toBe('1.1.0')
    expect(await versions()).toEqual(['1.0.0', '1.1.0'])
    expect(existsSync(path.join(hostRoot, PENDING_UPDATE_FILE_NAME))).toBe(false)
  })

  it('warns, and still succeeds, when the marker cannot be removed after the new Host answered', async () => {
    let locked = ''
    const { dependencies, output, hostRoot, current } = await setUp({
      onRunning: (version, root) => {
        if (version !== '1.1.0' || locked) return
        locked = root
        chmodSync(root, 0o555)
      },
    })

    const exitCode = await runStandaloneUpdateCli(['--yes'], dependencies)
    chmodSync(locked, 0o755)

    expect(exitCode).toBe(0)
    expect(await current()).toBe('1.1.0')
    expect(output.stderr).toContain(
      `Could not record that 1.1.0 answered in ${PENDING_UPDATE_FILE_NAME} or remove it from ${hostRoot}`,
    )
  })
})
