/// <reference types="vitest/globals" />
import childProcess, { spawn as namedSpawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { appendFileSync } from 'node:fs'
import { bump, label } from './module-state'
import { flush } from './automocked'
vi.mock('./automocked')
vi.mock('./flavour', () => ({ flavour: 'clean' }))
it('starts from what a fresh worker gives', async () => {
  await new Promise((resolve) => setTimeout(resolve, 200))
  const { seen } = await import('./consumer')
  appendFileSync(process.env.PID_LOG!, process.pid + '\n')
  expect({
    count: bump(),
    label,
    global: Reflect.get(globalThis, 'leakedGlobal'),
    env: process.env.LEAKED_ENV,
    spawn: String(childProcess.spawn).includes('patched'),
    namedSpawn: String(namedSpawn).includes('patched'),
    on: String(EventEmitter.prototype.on).includes('patched'),
    listeners: process.listeners('beforeExit').length,
    fakeTimers: vi.isFakeTimers(),
    exitCode: process.exitCode ?? 0,
    automocked: vi.isMockFunction(flush),
    seen,
  }).toEqual({
    count: 1,
    label: 'real',
    global: undefined,
    env: undefined,
    spawn: false,
    namedSpawn: false,
    on: false,
    listeners: 0,
    fakeTimers: false,
    exitCode: 0,
    automocked: true,
    seen: 'clean',
  })
  process.exitCode = 0
})
