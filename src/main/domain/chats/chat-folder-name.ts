/** How many words of the first message name a Chat folder. */
const NAME_WORD_COUNT = 6
/** The longest the words part of a Chat folder name may be. */
const NAME_WORDS_MAX_LENGTH = 40
/** How many characters of the Session id end a Chat folder name. */
const SHORT_ID_LENGTH = 8
/** The words part when the first message has no letter or digit a file name can carry. */
const UNNAMED_CHAT_WORDS = 'chat'
const MONTH_OFFSET = 1
const DATE_PART_WIDTH = 2

function localDate(date: Date) {
  const month = String(date.getMonth() + MONTH_OFFSET).padStart(DATE_PART_WIDTH, '0')
  const day = String(date.getDate()).padStart(DATE_PART_WIDTH, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

/** The first words of a message in lowercase ASCII, joined by hyphens. */
function messageWords(message: string) {
  const words = message
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .replace(/['’]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 0)
    .slice(0, NAME_WORD_COUNT)
  let name = ''
  for (const word of words) {
    const next = name ? `${name}-${word}` : word
    if (next.length > NAME_WORDS_MAX_LENGTH) {
      return name || word.slice(0, NAME_WORDS_MAX_LENGTH)
    }
    name = next
  }
  return name || UNNAMED_CHAT_WORDS
}

function shortId(sessionId: string) {
  return sessionId.replace(/-/g, '').slice(0, SHORT_ID_LENGTH).toLowerCase()
}

/**
 * The name of a Chat's folder (ADR 0076): the local date it was started, the first words of its
 * first message and the start of its Session id, so two Chats started the same day with the same
 * words never share a folder. The name is chosen once and never changes.
 */
export function chatFolderName(input: {
  readonly createdAt: Date
  readonly firstMessage: string
  readonly sessionId: string
}) {
  return `${localDate(input.createdAt)}-${messageWords(input.firstMessage)}-${shortId(input.sessionId)}`
}

/**
 * Whether `name` ends as the name of `sessionId`'s Chat folder does. Only the start of the id ends
 * it, so the folder of another Session whose id starts the same way matches too.
 */
export function endsLikeChatFolderOf(name: string, sessionId: string) {
  return name.endsWith(`-${shortId(sessionId)}`)
}
