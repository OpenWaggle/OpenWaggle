/// <reference types="vitest/globals" />
import childProcess from 'node:child_process'
import { EventEmitter } from 'node:events'
import { appendFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { bump, label } from './module-state'
// Vitest runs larger files first when it has no timings: this one must run before the other.
// ................................................................................................
import * as automocked from './automocked'
vi.mock('./module-state', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  label: 'mocked',
}))
vi.mock('./automocked', () => ({ other: 1 }))
vi.mock('./flavour', () => ({ flavour: 'dirty' }))
it('dirties the worker', () => {
  expect(Reflect.get(automocked, 'other')).toBe(1)
  appendFileSync(process.env.PID_LOG!, process.pid + '\n')
  expect(bump()).toBe(1)
  expect(label).toBe('mocked')
  Reflect.set(globalThis, 'leakedGlobal', 1)
  process.env.LEAKED_ENV = '1'
  Reflect.set(childProcess, 'spawn', () => 'patched')
  // The trusted-main escape guard publishes its patch this way; on Node it also replaces the
  // ESM named export, which restoring the module object alone does not put back.
  syncBuiltinESMExports()
  Reflect.set(EventEmitter.prototype, 'on', () => 'patched')
  process.on('beforeExit', () => undefined)
  process.exitCode = 3
  // An import left running, which ends after this file does.
  void import('./consumer')
  vi.useFakeTimers()
})
