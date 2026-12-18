import { app } from 'electron'

/**
 * Whether `electron` is Electron's API in this process. Run by Node, the `electron` package exports
 * only the path of the Electron binary, so `app` is missing; a test that mocks `electron` gets its
 * mock. A mock without `app` throws when it is read, and counts as present.
 */
export function electronApiPresent() {
  try {
    return typeof app === 'object' && app !== null
  } catch {
    return true
  }
}
