import { describe, expect, it } from 'vitest'
import { AppProcessTracker, type ProcessRow } from '../../bench/app-processes'
import { hostRunning } from '../ab-sample'

const CHECKOUT = '/work/checkout'
const ELECTRON = `${CHECKOUT}/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron`

function row(pid: number, ppid: number, command: string) {
  return { pid, ppid, rssBytes: 1, command } satisfies ProcessRow
}

const window = row(10, 1, `${ELECTRON} ${CHECKOUT}`)
const renderer = row(11, 10, `${ELECTRON} --type=renderer`)

/** A tracker that follows the launched window over a fixed process table. */
function launched(rows: readonly ProcessRow[]) {
  const tracker = new AppProcessTracker(() => rows)
  tracker.follow(window.pid)
  return tracker
}

describe('whether an A/B sample finds its Session Host running', () => {
  it.each([
    ['an Electron Host', `${ELECTRON} --expose-gc ${CHECKOUT} session-host-internal`],
    ['a Node Host on its boot entry', `${ELECTRON} --expose-gc ${CHECKOUT}/out/main/host-boot.js`],
    ['a Node Host on its bundle', `${ELECTRON} --expose-gc ${CHECKOUT}/out/main/host-main.js`],
  ])('finds %s the launch started', (_shape, command) => {
    expect(hostRunning(launched([window, renderer, row(12, 10, command)]))).toBe(true)
  })

  it('finds none among launched processes that are not a Host', () => {
    expect(hostRunning(launched([window, renderer, row(12, 10, '/bin/zsh -il')]))).toBe(false)
  })
})
