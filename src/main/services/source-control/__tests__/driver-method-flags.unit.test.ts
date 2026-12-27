import type { ChangeRequestCapabilities } from '@shared/types/change-request-driver'
import { NO_CHANGE_REQUEST_CAPABILITIES } from '@shared/types/change-request-driver'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'
import type { ChangeRequestDriver } from '../../../ports/change-request-driver'
import { effectiveCapabilities } from '../change-request-service-registry'
import { METHOD_FLAGS } from './driver-method-flags.test-support'

/*
 * The service's own table (FLAG_METHODS, change-request-service-registry.ts) is read here through
 * what it does: a driver with every capability on that lacks one method loses the capabilities
 * the registry pairs with that method. The test table must name one of them for the same method.
 */

/** Every capability on: each flag true, each list with one entry. */
function everyCapability() {
  const capabilities: {
    -readonly [K in keyof ChangeRequestCapabilities]: ChangeRequestCapabilities[K]
  } = {
    ...NO_CHANGE_REQUEST_CAPABILITIES,
    listStates: ['open'],
    hostListFilters: ['checks'],
    actions: ['merge', 'update-branch'],
    mergeMethods: ['squash'],
    updateBranchMethods: ['merge'],
    reviewVerdicts: ['approve'],
  }
  for (const [key, value] of Object.entries(capabilities)) {
    if (typeof value === 'boolean') Reflect.set(capabilities, key, true)
  }
  return capabilities
}

function driverWith(capabilities: ChangeRequestCapabilities, without?: string) {
  const methods = Object.keys(METHOD_FLAGS)
    .filter((method) => method !== without)
    .map((method) => [method, vi.fn()])
  return fromPartial<ChangeRequestDriver>({
    id: 'github',
    capabilities,
    ...Object.fromEntries(methods),
  })
}

/** The capabilities whose value changes between two capability sets. */
function changed(before: ChangeRequestCapabilities, after: ChangeRequestCapabilities) {
  return Object.keys(before).filter(
    (key) => JSON.stringify(Reflect.get(before, key)) !== JSON.stringify(Reflect.get(after, key)),
  )
}

/** The capabilities a test-table row reads: turning one off turns the row off. */
function readByRow(on: (driver: ChangeRequestDriver) => boolean) {
  const all = everyCapability()
  return Object.keys(all).filter((key) => {
    const value: unknown = Reflect.get(all, key)
    const off = { ...all }
    Reflect.set(off, key, typeof value === 'boolean' ? false : [])
    return !on(driverWith(off))
  })
}

describe('the method-flag test table against the service registry', () => {
  // driver-method-flags.test-support.ts: a row naming the wrong flag, or a method the registry
  // pairs with no flag, passed both gap tests.
  it.each(Object.entries(METHOD_FLAGS))(
    'names for %s a capability the registry turns off without it',
    (method, on) => {
      const all = everyCapability()
      const full = effectiveCapabilities(driverWith(all))
      const registry = changed(full, effectiveCapabilities(driverWith(all, method)))
      const row = readByRow(on)

      expect(row).toHaveLength(1)
      expect(registry).toEqual(expect.arrayContaining(row))
    },
  )
})
