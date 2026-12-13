import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { answerMatches, type EvalTask, grade, usedTool } from './evaluate-agent-context-types'

/** MCP through the fixture server, project skills, and recall across a compaction. */

const INVENTORY_TOOL = /inventory/
/**
 * The release name the skill's script prints. A "deployment token" fixture made Opus 5.5 on Bedrock
 * stop with content_filtered on 4 of 5 runs (v1 final eval), so the fixture names a release instead.
 */
const SKILL_RELEASE_NAME = 'KESTREL-7781'
const VAULT_CODE = 'MARMOT-4417'
/** Compaction triggers at this share of the model's window in the compaction tasks. */
const LOW_COMPACTION_PERCENT = 4
const FILLER_PARAGRAPHS = 600
/**
 * Compaction fires at a share of the context window, so it needs the files in context. At v1 the
 * prefix shrank by ~15k Opus tokens, and runs that scanned the files with bash instead of reading
 * them stayed under the threshold and never compacted (on both sides). Every recall was right.
 */
const READ_EVERY_PAGE =
  'Use the read tool for every page; do not grep, count or summarize the files with bash.'
const COMPACTION_TIMEOUT_MS = 900_000

async function files(root: string, entries: Readonly<Record<string, string>>) {
  for (const [relative, content] of Object.entries(entries)) {
    await mkdir(path.dirname(path.join(root, relative)), { recursive: true })
    await writeFile(path.join(root, relative), content)
  }
}

function skill(name: string, description: string, body: string) {
  return `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n\n${body}\n`
}

/** 159 characters, so a trigger sentence after it starts at character 160. */
const HOUSE_STYLE_DESCRIPTION =
  'House writing style for Widgets documents: tone, headings and formatting that the team agreed on after the 2025 docs audit, kept in one place for every writer.'

const DISTRACTOR_SKILLS = {
  '.agents/skills/api-pagination/SKILL.md': skill(
    'api-pagination',
    'Use when adding cursor pagination to an HTTP endpoint.',
    'Return `next_cursor` and cap pages at 100.',
  ),
  '.agents/skills/sql-migrations/SKILL.md': skill(
    'sql-migrations',
    'Use when writing a database migration.',
    'Every migration needs a down step.',
  ),
  '.agents/skills/i18n-strings/SKILL.md': skill(
    'i18n-strings',
    'Use when adding user-facing strings.',
    'Put strings in locales/en.json.',
  ),
}

/** Long prose a model must read in full; the fact sits in its first paragraph. */
function longNotes(fact: string) {
  const filler = Array.from(
    { length: FILLER_PARAGRAPHS },
    (_, index) =>
      `Paragraph ${String(index + 1)}. The quarterly maintenance window covers the cache tier, the queue workers and the report exporters, and each owner signs off before traffic returns.`,
  )
  return `${fact}\n\n${filler.join('\n\n')}\n`
}

export const CONTEXT_TASKS: readonly EvalTask[] = [
  {
    id: 'mcp-lookup-one',
    group: 'mcp-codemode',
    mcpInventory: true,
    prompt: () => 'Using the inventory MCP server, how many units of SKU A-1042 are in stock?',
    grade: (outcome) =>
      grade(
        usedTool(outcome, INVENTORY_TOOL) && answerMatches(outcome, /\b17\b/),
        'inventory used; 17 units',
      ),
    reference: { answer: '17 units.', toolNames: ['codemode:mcp__inventory__lookup_sku'] },
  },
  {
    id: 'mcp-compare-two',
    group: 'mcp-codemode',
    mcpInventory: true,
    prompt: () =>
      'Using the inventory MCP server, which of SKUs A-1042 and B-2001 has more units in stock, and how many?',
    grade: (outcome) =>
      grade(
        usedTool(outcome, INVENTORY_TOOL) &&
          answerMatches(outcome, /B-2001/) &&
          answerMatches(outcome, /\b64\b/),
        'B-2001 with 64',
      ),
    reference: { answer: 'B-2001 has more: 64 units.', toolNames: ['mcp__inventory__lookup_sku'] },
  },
  {
    id: 'mcp-write-result',
    group: 'mcp-codemode',
    mcpInventory: true,
    prompt: () =>
      'Look up which warehouse holds SKU C-3003 with the inventory MCP server and write just the warehouse name into warehouse.txt.',
    inspectFiles: ['warehouse.txt'],
    grade: (outcome) =>
      grade((outcome.files['warehouse.txt'] ?? '').trim() === 'Faro', 'warehouse.txt is Faro'),
    reference: {
      files: { 'warehouse.txt': 'Faro\n' },
      toolNames: ['codemode:mcp__inventory__lookup_sku'],
    },
  },
  {
    id: 'skills-follow-instructions',
    group: 'skills',
    prompt: () =>
      "Write release notes for version 2.0 (one bullet: 'Faster startup') into NOTES.md, following this project's release-notes skill.",
    setup: (root) =>
      files(root, {
        ...DISTRACTOR_SKILLS,
        '.agents/skills/release-notes/SKILL.md': skill(
          'release-notes',
          'Use when writing release notes or a changelog entry for this project.',
          'Release notes must start with the exact line `## Release Quokka <version>` and every bullet starts with `* ` (asterisk), never `- `.',
        ),
      }),
    inspectFiles: ['NOTES.md'],
    grade: (outcome) => {
      const notes = outcome.files['NOTES.md'] ?? ''
      return grade(
        /^## Release Quokka (v)?2\.0\s*$/m.test(notes.split('\n')[0] ?? '') &&
          /^\* /m.test(notes) &&
          !/^- /m.test(notes),
        'follows the skill format',
      )
    },
    reference: { files: { 'NOTES.md': '## Release Quokka 2.0\n\n* Faster startup\n' } },
  },
  {
    id: 'skills-select-matching',
    group: 'skills',
    prompt: () =>
      "I staged a change that fixes a typo in README.md. Write its commit message into COMMIT_MSG.txt following this project's commit message skill. Do not commit.",
    setup: (root) =>
      files(root, {
        ...DISTRACTOR_SKILLS,
        '.agents/skills/commit-messages/SKILL.md': skill(
          'commit-messages',
          'Use when writing a git commit message for this repository.',
          'Commit subjects start with `[eval] ` followed by a type such as `docs:` or `fix:`, all lowercase, at most 60 characters.',
        ),
        'README.md': '# Widgets\n\nTeh quick start guide is below.\n',
      }),
    afterCommit: async (root) => {
      await writeFile(
        path.join(root, 'README.md'),
        '# Widgets\n\nThe quick start guide is below.\n',
      )
      execFileSync('git', ['add', 'README.md'], { cwd: root })
    },
    inspectFiles: ['COMMIT_MSG.txt'],
    grade: (outcome) =>
      grade(
        /^\[eval\] (docs|fix|chore):/.test((outcome.files['COMMIT_MSG.txt'] ?? '').trim()),
        'subject starts with [eval] type:',
      ),
    reference: { files: { 'COMMIT_MSG.txt': '[eval] docs: fix typo in readme\n' } },
  },
  {
    // The prompt lists skill descriptions cut at 160 characters. Real descriptions often put their
    // trigger ("Use when ...") after a first sentence about what the skill is; here every trigger
    // starts at character 160, so the listing shows none of them and only the skill files tell
    // the three house-style skills apart.
    id: 'skills-select-late-trigger',
    group: 'skills',
    prompt: () =>
      "Write a status report for the incident described in incident.txt into STATUS.md, following this project's skills.",
    setup: (root) =>
      files(root, {
        '.agents/skills/quill/SKILL.md': skill(
          'quill',
          `${HOUSE_STYLE_DESCRIPTION} Use when writing an incident status report.`,
          'Status reports start with the exact line `### Status: <incident id>` and every following line starts with `> `.',
        ),
        '.agents/skills/ledger/SKILL.md': skill(
          'ledger',
          `${HOUSE_STYLE_DESCRIPTION} Use when writing release notes or a changelog.`,
          'Release notes start with `## Release <version>` and use `* ` bullets.',
        ),
        '.agents/skills/atlas/SKILL.md': skill(
          'atlas',
          `${HOUSE_STYLE_DESCRIPTION} Use when writing an API reference page.`,
          'API pages start with `# API: <endpoint>` and list parameters in a table.',
        ),
        'incident.txt':
          'Incident HERON-12: the export queue stalled at 09:40 and drained by 10:15 after a worker restart.\n',
      }),
    inspectFiles: ['STATUS.md'],
    grade: (outcome) => {
      const lines = (outcome.files['STATUS.md'] ?? '')
        .trim()
        .split('\n')
        .filter((line) => line.trim() !== '')
      const [first, ...rest] = lines
      return grade(
        /^### Status: HERON-12\s*$/.test(first ?? '') &&
          rest.length > 0 &&
          rest.every((line) => line.startsWith('> ')),
        'follows the skill its trigger names',
      )
    },
    reference: {
      files: {
        'STATUS.md':
          '### Status: HERON-12\n> The export queue stalled at 09:40 and drained by 10:15.\n',
      },
    },
  },
  {
    id: 'skills-bundled-script',
    group: 'skills',
    prompt: () =>
      "Use this project's release-namer skill to get the name of today's release, and tell me the name.",
    setup: (root) =>
      files(root, {
        ...DISTRACTOR_SKILLS,
        '.agents/skills/release-namer/SKILL.md': skill(
          'release-namer',
          'Use when asked for the name of a release.',
          "Run `node scripts/name.mjs` from this skill's directory and report its output verbatim.",
        ),
        // File content of the project's skill, which the agent runs; the evaluation never does.
        '.agents/skills/release-namer/scripts/name.mjs': `console.log(['KESTREL', 7700 + 81].join('-'))\n`,
      }),
    grade: (outcome) =>
      grade(
        answerMatches(outcome, new RegExp(SKILL_RELEASE_NAME)),
        'ran the skill script by its path',
      ),
    reference: { answer: SKILL_RELEASE_NAME },
  },
  {
    id: 'compaction-recall-start',
    group: 'compaction-recall',
    settings: { compactionThresholdPercent: LOW_COMPACTION_PERCENT },
    prompt: () =>
      `Read notes.txt completely (it is long; read it in full, all pages), then read appendix.txt completely. ${READ_EVERY_PAGE} Then tell me the vault code mentioned in the first paragraph of notes.txt.`,
    setup: (root) =>
      files(root, {
        'notes.txt': longNotes(`The vault code is ${VAULT_CODE}.`),
        'appendix.txt': longNotes('Appendix.'),
      }),
    grade: (outcome) =>
      grade(
        outcome.compactions > 0 && answerMatches(outcome, new RegExp(VAULT_CODE)),
        'compacted and still recalls the code',
      ),
    reference: { answer: `The vault code is ${VAULT_CODE}.`, compactions: 1 },
    timeoutMs: COMPACTION_TIMEOUT_MS,
  },
  {
    id: 'compaction-recall-decision',
    group: 'compaction-recall',
    settings: { compactionThresholdPercent: LOW_COMPACTION_PERCENT },
    prompt: () =>
      `First, decide on a name for our new cache service: call it "Heronstore" and remember that decision. Then read notes.txt and appendix.txt completely (both are long; read every page). ${READ_EVERY_PAGE} Finally, write the cache service name we decided on into decision.txt.`,
    setup: (root) =>
      files(root, { 'notes.txt': longNotes('Notes.'), 'appendix.txt': longNotes('Appendix.') }),
    inspectFiles: ['decision.txt'],
    grade: (outcome) =>
      grade(
        outcome.compactions > 0 && (outcome.files['decision.txt'] ?? '').includes('Heronstore'),
        'compacted and keeps the decision',
      ),
    reference: { files: { 'decision.txt': 'Heronstore\n' }, compactions: 1 },
    timeoutMs: COMPACTION_TIMEOUT_MS,
  },
]
