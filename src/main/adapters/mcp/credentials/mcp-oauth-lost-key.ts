import type { McpOAuthEncryption } from './mcp-oauth-state-backend'
import { isKeychainTimeout, keychainAnswer } from './mcp-oauth-keychain'
import { decodeOwnLayer, isMissing, StoreDecryptError } from './mcp-oauth-store-file'
import { readFileText } from '../../platform-file-access'
import { withFileSystem } from '../../../platform/platform-file-errors'

/** Whether the keychain seals and opens a new value right now: it answers, and it has a key. */
async function keychainWorks(encryption: McpOAuthEncryption) {
  const probe = globalThis.crypto.randomUUID()
  try {
    const sealed = await keychainAnswer(encryption, (keychain) =>
      keychain.encryptStringAsync(probe),
    )
    const opened = await keychainAnswer(encryption, (keychain) =>
      keychain.decryptStringAsync(sealed),
    )
    return opened.result === probe
  } catch {
    return false
  }
}

/**
 * Moves this build's sign-in store aside when the key that sealed it is gone, for example after
 * the login keychain was reset or the user data moved to another computer. The store would
 * otherwise read as no sign-ins and refuse every new one, so a sign-in could never be saved again.
 *
 * Only when the keychain works now (a new value seals and opens) and the store still does not
 * decrypt: a keychain that refuses or does not answer leaves the store in place, so a passing
 * failure never loses a sign-in. The store is kept as `<store>.undecryptable-<time>`. True when it
 * was moved. Call it under the store's lock.
 */
export async function setAsideStoreOfLostKey(
  storePath: string,
  encryption: McpOAuthEncryption,
  warn: (message: string, context: Readonly<Record<string, string>>) => void,
) {
  let text: string
  try {
    text = await readFileText(storePath)
  } catch (error) {
    if (isMissing(error)) return false
    throw error
  }
  if (!(await keychainWorks(encryption))) return false
  try {
    await decodeOwnLayer(text, encryption)
    return false
  } catch (error) {
    if (!(error instanceof StoreDecryptError) || isKeychainTimeout(error)) return false
  }
  const asidePath = `${storePath}.undecryptable-${Date.now()}`
  await withFileSystem((fs) => fs.rename(storePath, asidePath))
  warn(
    'OpenWaggle MCP sign-ins were sealed by a key the keychain no longer has; they were moved aside',
    {
      movedTo: asidePath,
    },
  )
  return true
}
