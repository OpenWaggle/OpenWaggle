/**
 * ANSI escape codes (colours, cursor moves, OSC links) as Node's `util.stripVTControlCharacters`
 * matches them, so main code that only strips them needs no Node built-in (ADR 0083). The pattern
 * is Node's own, from chalk/ansi-regex (MIT, Sindre Sorhus).
 */
const VT_CONTROL_SEQUENCE = new RegExp(
  '[\\u001B\\u009B][[\\]()#;?]*' +
    '(?:(?:(?:(?:;[-a-zA-Z\\d\\/\\#&.:=?%@~_]+)*' +
    '|[a-zA-Z\\d]+(?:;[-a-zA-Z\\d\\/\\#&.:=?%@~_]*)*)?' +
    '(?:\\u0007|\\u001B\\u005C|\\u009C))' +
    '|(?:(?:\\d{1,4}(?:;\\d{0,4})*)?' +
    '[\\dA-PR-TZcf-ntqry=><~]))',
  'g',
)

/** `text` without its ANSI escape codes. */
export function stripVTControlCharacters(text: string) {
  return text.replace(VT_CONTROL_SEQUENCE, '')
}
