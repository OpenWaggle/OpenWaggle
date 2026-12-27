/** The most characters OpenWaggle shows of a refusal's reason. */
export const MEMORY_REFUSAL_REASON_MAX_LENGTH = 300

/**
 * How OpenWaggle recognises a refusal. An extension bundles its own copy of the SDK, so its error is
 * no instance of the Host's class; the code is what both copies share.
 */
export const MEMORY_REFUSAL_CODE = 'openwaggle-memory-refused'

/** What is read of a reason before it is cleaned, so a huge one costs nothing. */
const REASON_READ_LENGTH = 4000
/** Control characters and line and paragraph separators, which would break the one line. */
const BREAKS = /[\p{Cc}\p{Zl}\p{Zp}]+/gu
/** Characters nobody sees: zero-width ones, tags, and the marks that reorder text on screen. */
const INVISIBLE = /[\p{Default_Ignorable_Code_Point}\p{Cf}]+/gu

/** A reason as OpenWaggle reads it: one line, without control or invisible characters. */
export function plainRefusalReason(reason: string) {
  return reason
    .slice(0, REASON_READ_LENGTH)
    .replace(BREAKS, ' ')
    .replace(INVISIBLE, '')
    .replace(/\s+/gu, ' ')
    .trim()
}

/**
 * The reason of a refusal a provider declared with `MemoryProviderRefusedError`, from any copy of
 * the SDK, or undefined for every other thrown value. Never throws, whatever it is given.
 */
export function memoryRefusalReason(error: unknown) {
  if (typeof error !== 'object' || error === null) return undefined
  try {
    const reason: unknown = Reflect.get(error, 'reason')
    return Reflect.get(error, 'code') === MEMORY_REFUSAL_CODE && typeof reason === 'string'
      ? reason
      : undefined
  } catch {
    return undefined
  }
}
