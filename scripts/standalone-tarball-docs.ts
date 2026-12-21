/**
 * Checks an installed docs bundle (`openwaggle-docs/`) the way the Host reads it: `index.json`
 * holds schema version 1 and a non-empty `topics` list (src/shared/schemas/docs.ts, written by
 * scripts/installed-docs-generator.ts), and each topic's `bundlePath` names a file inside the
 * bundle. Dependency-free, because the tarball smoke runs it on a bare Node; the builder runs it too,
 * after it decodes the index with the app's own schema (scripts/standalone-host-docs.ts).
 */
import fs from 'node:fs/promises'
import path from 'node:path'

const INSTALLED_DOCS_SCHEMA_VERSION = 1
const MAX_NAMED_PROBLEMS = 5

function field(target: unknown, key: string) {
  if (typeof target !== 'object' || target === null) return undefined
  const value: unknown = Reflect.get(target, key)
  return value
}

async function isFile(filePath: string) {
  return fs.stat(filePath).then(
    (stats) => stats.isFile(),
    () => false,
  )
}

async function topicProblem(bundleDirectory: string, topic: unknown, index: number) {
  const bundlePath = field(topic, 'bundlePath')
  if (typeof bundlePath !== 'string' || bundlePath.length === 0) {
    return `topics[${String(index)}] has no bundlePath`
  }
  const resolved = path.resolve(bundleDirectory, bundlePath)
  if (!resolved.startsWith(`${path.resolve(bundleDirectory)}${path.sep}`)) {
    return `topics[${String(index)}].bundlePath ${bundlePath} leaves the bundle`
  }
  if (!(await isFile(resolved))) return `topics[${String(index)}] file ${bundlePath} is missing`
  return undefined
}

/**
 * What is wrong with the docs bundle in `bundleDirectory`, or an empty list when the Host can
 * load it: a missing or unparsable index, another schema version, no topics, or a topic whose
 * file is missing.
 */
export async function installedDocsProblems(bundleDirectory: string) {
  const indexPath = path.join(bundleDirectory, 'index.json')
  const raw = await fs.readFile(indexPath, 'utf8').catch(() => undefined)
  if (raw === undefined) return [`${indexPath} is missing`]
  let manifest: unknown
  try {
    manifest = JSON.parse(raw)
  } catch {
    return [`${indexPath} is not JSON`]
  }
  const schemaVersion = field(manifest, 'schemaVersion')
  if (schemaVersion !== INSTALLED_DOCS_SCHEMA_VERSION) {
    return [`index.json has schemaVersion ${String(schemaVersion)}, expected 1`]
  }
  const topics = field(manifest, 'topics')
  if (!Array.isArray(topics) || topics.length === 0) {
    return ['index.json lists no topics']
  }
  const problems: string[] = []
  for (const [index, topic] of topics.entries()) {
    const problem = await topicProblem(bundleDirectory, topic, index)
    if (problem !== undefined) problems.push(problem)
  }
  return problems
}

export async function assertInstalledDocsBundle(bundleDirectory: string) {
  const problems = await installedDocsProblems(bundleDirectory)
  if (problems.length === 0) return
  const named = problems.slice(0, MAX_NAMED_PROBLEMS).join('; ')
  const more =
    problems.length > MAX_NAMED_PROBLEMS
      ? ` (and ${String(problems.length - MAX_NAMED_PROBLEMS)} more)`
      : ''
  throw new Error(`The installed docs in ${bundleDirectory} cannot load: ${named}${more}.`)
}
