/**
 * Reads every Agent definition (`*.md`) in the directory this process was started in, after
 * checking that directory is the one the parent bound (agent-definition-bound-catalog-reader.ts),
 * and prints them as JSON. A file that is a link, too large, or changed while it is read ends the
 * read. The main build emits it as `AGENT_DEFINITION_CATALOG_READER_FILE_NAME`
 * (scripts/vite/main-worker-entries.ts); the parent starts it by path with its job as data.
 */
import fs from 'node:fs'
import path from 'node:path'
import { readChildScriptJob } from '../../child-script-job.ts'
import {
  isAgentDefinitionCatalogReaderJob,
  MAX_DEFINITION_BYTES,
  MAX_DEFINITION_FILES,
} from '../../agents/agent-definition-catalog-reader-job.ts'

const UNBOUND_DIRECTORY_EXIT_CODE = 73
const TOO_MANY_FILES_EXIT_CODE = 74
const UNSAFE_FILE_EXIT_CODE = 75

const job = readChildScriptJob(isAgentDefinitionCatalogReaderJob)

function sameEntry(left: fs.Stats, right: fs.Stats) {
  return left.dev === right.dev && left.ino === right.ino
}

/** Whether the canonical file sits directly in the canonical directory. */
function confined(canonical: string, canonicalDirectory: string) {
  const relative = path.relative(canonicalDirectory, canonical)
  return (
    !relative.startsWith('..') &&
    !path.isAbsolute(relative) &&
    path.dirname(canonical) === canonicalDirectory
  )
}

function readDefinition(name: string, canonicalDirectory: string) {
  const lexical = path.resolve(name)
  const visible = fs.lstatSync(lexical)
  if (visible.isSymbolicLink() || !visible.isFile()) process.exit(UNSAFE_FILE_EXIT_CODE)
  const handle = fs.openSync(name, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0))
  try {
    const stats = fs.fstatSync(handle)
    const current = fs.statSync(lexical)
    if (
      !stats.isFile() ||
      stats.size > MAX_DEFINITION_BYTES ||
      !sameEntry(stats, visible) ||
      !sameEntry(stats, current) ||
      !confined(fs.realpathSync(lexical), canonicalDirectory)
    ) {
      process.exit(UNSAFE_FILE_EXIT_CODE)
    }
    return { name, markdown: fs.readFileSync(handle, 'utf8') }
  } finally {
    fs.closeSync(handle)
  }
}

const directory = fs.statSync('.')
if (`${directory.dev}:${directory.ino}` !== job.expectedIdentity) {
  process.exit(UNBOUND_DIRECTORY_EXIT_CODE)
}
const canonicalDirectory = fs.realpathSync('.')
const entries = fs
  .readdirSync('.', { withFileTypes: true })
  .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.md'))
  .sort((left, right) => left.name.localeCompare(right.name))
if (entries.length > MAX_DEFINITION_FILES) process.exit(TOO_MANY_FILES_EXIT_CODE)
process.stdout.write(
  JSON.stringify(entries.map((entry) => readDefinition(entry.name, canonicalDirectory))),
)
