import { safeDecodeUnknown } from '@shared/schema'
import { describe, expect, it } from 'vitest'
import {
  linkedChangeRequestIdentitySchema,
  linkedChangeRequestTargetSchema,
  MAX_CHANGE_REQUEST_URL_LENGTH,
} from '../linked-change-request'

/* A request a window names is bounded on the way in; a stored link still reads (#743). */

const URL = 'https://github.com/acme/app/pull/7'

function addressOf(length: number) {
  return `${URL}?${'x'.repeat(length - URL.length - 1)}`
}

const IDENTITY = {
  provider: 'github',
  host: 'github.com',
  owner: 'acme',
  repository: 'app',
  number: 7,
  url: URL,
}

const decoded = (value: unknown) => safeDecodeUnknown(linkedChangeRequestTargetSchema, value)

describe('the request a window names', () => {
  // linked-change-request.ts took a url of any length.
  it('takes an address of up to 2,048 characters, by URL or by identity, and no longer', () => {
    const longest = addressOf(MAX_CHANGE_REQUEST_URL_LENGTH)
    const tooLong = addressOf(MAX_CHANGE_REQUEST_URL_LENGTH + 1)

    expect(decoded({ url: longest }).success).toBe(true)
    expect(decoded({ url: tooLong }).success).toBe(false)
    expect(decoded({ ...IDENTITY, url: tooLong }).success).toBe(false)
  })

  it('keeps only the address of an identity, so its other fields never reach the Host', () => {
    const named = decoded({ ...IDENTITY, owner: 'o'.repeat(MAX_CHANGE_REQUEST_URL_LENGTH * 2) })

    expect(named).toEqual({ success: true, data: { url: URL } })
  })

  it('still reads a stored link whose address is longer, which was saved before the bound', () => {
    const stored = { ...IDENTITY, url: addressOf(MAX_CHANGE_REQUEST_URL_LENGTH * 2) }

    expect(safeDecodeUnknown(linkedChangeRequestIdentitySchema, stored).success).toBe(true)
  })
})
