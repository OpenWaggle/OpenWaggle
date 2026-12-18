/**
 * A vault page cut into passages for search (#622 decision 24): a long page ranks and shows by the
 * part that matched, not as one block. Passages follow the page's headings and paragraphs, a few
 * paragraphs each, so a passage reads on its own and fits what the meaning model takes in.
 */

/** About a paragraph or three; well under the 512 tokens multilingual-e5-small reads. */
const PASSAGE_TARGET_CHARACTERS = 700
const PASSAGE_MAX_CHARACTERS = 1200
const HEADING_PATTERN = /^#{1,6}\s/
/** A cut at a sentence end counts when it keeps at least half a passage. */
const SENTENCE_CUT_MIN = PASSAGE_TARGET_CHARACTERS / 2

function splitLong(block: string) {
  if (block.length <= PASSAGE_MAX_CHARACTERS) return [block]
  const pieces: string[] = []
  let rest = block
  while (rest.length > PASSAGE_MAX_CHARACTERS) {
    const head = rest.slice(0, PASSAGE_MAX_CHARACTERS)
    const sentence = Math.max(head.lastIndexOf('. '), head.lastIndexOf('\n'))
    const space = head.lastIndexOf(' ')
    const at =
      sentence > SENTENCE_CUT_MIN ? sentence + 1 : space > 0 ? space : PASSAGE_MAX_CHARACTERS
    pieces.push(rest.slice(0, at).trim())
    rest = rest.slice(at).trim()
  }
  if (rest) pieces.push(rest)
  return pieces
}

/** Paragraphs, a heading starting a new one. */
function blocksOf(body: string) {
  const blocks: string[] = []
  let current: string[] = []
  for (const line of body.replace(/\r\n/g, '\n').split('\n')) {
    const startsBlock = line.trim() === '' || HEADING_PATTERN.test(line)
    if (startsBlock && current.length > 0) {
      blocks.push(current.join('\n').trim())
      current = []
    }
    if (line.trim() !== '') current.push(line)
  }
  if (current.length > 0) blocks.push(current.join('\n').trim())
  return blocks.flatMap(splitLong)
}

/** The page's text as passages, in order; one empty passage for a page with no text. */
export function pagePassages(body: string) {
  const passages: string[] = []
  let current = ''
  for (const block of blocksOf(body)) {
    const startsSection = HEADING_PATTERN.test(block)
    const tooLong = current.length + block.length > PASSAGE_TARGET_CHARACTERS
    if (current && (startsSection || tooLong)) {
      passages.push(current)
      current = ''
    }
    current = current ? `${current}\n\n${block}` : block
  }
  if (current || passages.length === 0) passages.push(current)
  return passages
}
