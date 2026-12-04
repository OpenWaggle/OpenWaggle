import { seedSessions } from '../../support/session-fixtures'

/** The seeded Sessions of the prompt rail QA, by how many prompts each holds. */
export const QA_SESSIONS = {
  three: { title: 'Rail QA: three prompts', prompts: 3 },
  eight: { title: 'Rail QA: eight prompts', prompts: 8 },
  sixty: { title: 'Rail QA: sixty prompts', prompts: 60 },
  huge: { title: 'Rail QA: 1500 prompts', prompts: 1500 },
} as const

export type QaSessionName = keyof typeof QA_SESSIONS

const MINUTE_MS = 60_000
const ANSWER_DELAY_MS = 1000
const PROMPTS = [
  'Why does the login form submit twice on Enter?',
  'Add a debounce to the search box and keep the caret position.',
  'Rename user_id to accountId across the API layer.',
  'Write a migration that backfills the created_at column.',
  'The CSV export drops the last row. Find out why.',
  'Make the sidebar remember its width between launches.',
  'Explain how the retry queue decides which job runs next.',
  'Add tests for the empty-cart checkout path.',
] as const
const PARAGRAPH =
  'Each paragraph adds a few lines so scrolling and mounting cost something measurable. '
/** Answers differ in length, so turns differ in height the way real ones do. */
const LEAD_PARAGRAPHS = { base: 2, cycle: 5, step: 3 } as const
const TAIL_PARAGRAPHS = { base: 1, cycle: 3, step: 4 } as const

function paragraphs(turn: number, shape: typeof LEAD_PARAGRAPHS | typeof TAIL_PARAGRAPHS) {
  return PARAGRAPH.repeat(shape.base + (turn % shape.cycle) * shape.step)
}

/** The text of prompt `number` (1-based), which the checks look for on screen. */
export function promptText(number: number) {
  return `${PROMPTS[(number - 1) % PROMPTS.length] ?? ''} (prompt ${String(number)})`
}

function answerText(number: number) {
  const turn = number - 1
  return [
    `## Answer ${String(number)}`,
    `Done with prompt ${String(number)}: the cause was in the handler.`,
    paragraphs(turn, LEAD_PARAGRAPHS),
    '- first finding\n- second finding',
    `\`\`\`ts\nconst turn = ${String(turn)}\n\`\`\``,
    paragraphs(turn, TAIL_PARAGRAPHS),
  ].join('\n\n')
}

function messages(name: QaSessionName, now: number) {
  const { prompts } = QA_SESSIONS[name]
  return Array.from({ length: prompts }, (_, turn) => {
    const askedAt = now - (prompts - turn) * MINUTE_MS
    return [
      {
        id: `rail-qa-${name}-u${String(turn)}`,
        role: 'user',
        createdAt: askedAt,
        parts: [{ type: 'text', text: promptText(turn + 1) }],
      },
      {
        id: `rail-qa-${name}-a${String(turn)}`,
        role: 'assistant',
        createdAt: askedAt + ANSWER_DELAY_MS,
        parts: [{ type: 'text', text: answerText(turn + 1) }],
      },
    ]
  }).flat()
}

export async function seedQaSessions(userDataDir: string, projectPath: string) {
  const now = Date.now()
  const names: readonly QaSessionName[] = ['three', 'eight', 'sixty', 'huge']
  await seedSessions(
    userDataDir,
    names.map((name, index) => ({
      title: QA_SESSIONS[name].title,
      projectPath,
      updatedAt: now - (names.length - index) * ANSWER_DELAY_MS,
      messages: messages(name, now),
    })),
  )
}
