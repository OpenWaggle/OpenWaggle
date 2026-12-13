// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  PACKAGE_ALIAS_TARGET_ATTRIBUTE,
  packageAliasRedirectTarget,
  redirectPackageAlias,
} from '../package-alias-redirect'

const DESTINATION = '/docs/packages/extension-react/0.1/'

afterEach(() => {
  document.documentElement.removeAttribute(PACKAGE_ALIAS_TARGET_ATTRIBUTE)
})

describe('package alias redirect', () => {
  // #234: a meta refresh dropped the fragment, so the script carries the query and fragment over.
  it.each([
    { search: '', hash: '' },
    { search: '', hash: '#installation' },
    { search: '?from=guide', hash: '' },
    { search: '?from=guide', hash: '#api%20reference' },
  ])('targets the destination path with query and fragment $search$hash', ({ search, hash }) => {
    expect(packageAliasRedirectTarget(DESTINATION, { search, hash })).toBe(
      `${DESTINATION}${search}${hash}`,
    )
  })

  it("replaces the location with the target read from the page's data attribute", () => {
    document.documentElement.setAttribute(PACKAGE_ALIAS_TARGET_ATTRIBUTE, DESTINATION)
    const replace = vi.fn()

    expect(redirectPackageAlias(document, { search: '?a=1', hash: '#b', replace })).toBe(
      `${DESTINATION}?a=1#b`,
    )
    expect(replace).toHaveBeenCalledExactlyOnceWith(`${DESTINATION}?a=1#b`)
  })

  it('leaves the location alone on a page with no destination', () => {
    const replace = vi.fn()

    expect(redirectPackageAlias(document, { search: '', hash: '#x', replace })).toBeNull()
    expect(replace).not.toHaveBeenCalled()
  })
})
