const BASE64_CHARACTERS_PER_GROUP = 4

/**
 * Whether a string is the canonical, padded base64 that `Buffer` writes. It decodes and encodes
 * again, in linear time: a regular expression that repeats a group per four characters, such as
 * `^(?:[A-Za-z0-9+/]{4})*…$`, overflows V8's regular expression stack ("Maximum call stack size
 * exceeded") at about 3 MiB of input on Electron's Node, though not on Bun.
 */
export function isCanonicalBase64(value: string) {
  if (value.length % BASE64_CHARACTERS_PER_GROUP !== 0) return false
  return Buffer.from(value, 'base64').toString('base64') === value
}
