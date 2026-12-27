import { describe, expect, it } from 'vitest'
import { methodsDeclaredOff } from '../../../../services/source-control/__tests__/driver-method-flags.test-support'
import { capabilityGaps } from '../../../../services/source-control/change-request-service-registry'
import { sourceDriver } from './source-replies'

/*
 * The service registers the TanStack Source driver behind a proxy with every method, so nothing
 * turns off a flag whose method is missing: a person would meet the proxy's refusal at click time
 * instead of a hidden control. This keeps the declared flags true to the driver's methods.
 */

describe('TanStack Source capabilities', () => {
  it('declares exactly the methods it implements', () => {
    const { driver } = sourceDriver([])

    expect(capabilityGaps(driver)).toEqual([])
    expect(methodsDeclaredOff(driver)).toEqual([])
  })
})
