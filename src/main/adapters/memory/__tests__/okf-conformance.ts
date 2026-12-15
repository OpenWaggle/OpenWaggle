/**
 * The OKF 0.3 conformance rules (§11.1) Comb's folders must pass, after the rule list of the
 * specification repository's validator (`skills/okf-generate/scripts/validate.py`): every
 * frontmatter block parses as a YAML mapping without duplicate keys (E002, E007), the root
 * `index.md` has frontmatter with a quoted `okf_version` (W125, W117), `log.md` has no
 * frontmatter (E006), its `##` headings are YYYY-MM-DD (E005), newest first (W118). Hidden files
 * and folders are not part of the bundle (§3.2).
 */
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { isMap, parseDocument } from 'yaml'

const DATE_HEADING = /^\d{4}-\d{2}-\d{2}$/

function frontmatterOf(text: string) {
  if (!text.startsWith('---\n')) return null
  const end = text.indexOf('\n---', 3)
  return end === -1 ? null : text.slice(4, end + 1)
}

function checkFrontmatter(name: string, yaml: string, findings: string[]) {
  const document = parseDocument(yaml)
  for (const error of document.errors) findings.push(`${name}: E002/E007 ${error.message}`)
  if (document.errors.length === 0 && !isMap(document.contents)) {
    findings.push(`${name}: E002 frontmatter is not a mapping`)
  }
  return document
}

function checkIndex(text: string, findings: string[]) {
  const yaml = frontmatterOf(text)
  if (yaml === null) {
    findings.push('index.md: W125 no frontmatter')
    return
  }
  const version: unknown = checkFrontmatter('index.md', yaml, findings).get('okf_version')
  if (typeof version !== 'string') findings.push('index.md: W117 okf_version is not a string')
}

function checkLog(text: string, findings: string[]) {
  if (text.startsWith('---\n')) findings.push('log.md: E006 log.md has frontmatter')
  const dates = text
    .split('\n')
    .filter((line) => line.startsWith('## '))
    .map((line) => line.slice('## '.length).trim())
  for (const date of dates) {
    if (!DATE_HEADING.test(date)) findings.push(`log.md: E005 heading ${date}`)
  }
  for (const [index, date] of dates.entries()) {
    const newer = dates[index - 1]
    if (newer !== undefined && date > newer) findings.push(`log.md: W118 ${date} follows ${newer}`)
  }
}

function checkFile(relative: string, text: string, findings: string[]) {
  if (relative === 'index.md') return checkIndex(text, findings)
  if (path.basename(relative) === 'log.md') return checkLog(text, findings)
  const yaml = frontmatterOf(text)
  if (yaml !== null) checkFrontmatter(relative, yaml, findings)
}

/** The findings for the bundle at `root`; empty when it conforms. */
export async function okfFindings(root: string) {
  const findings: string[] = []
  const entries = await readdir(root, { withFileTypes: true, recursive: true })
  for (const entry of entries) {
    const file = path.join(entry.parentPath, entry.name)
    const relative = path.relative(root, file)
    if (!entry.isFile() || !entry.name.endsWith('.md')) continue
    if (relative.split(path.sep).some((part) => part.startsWith('.'))) continue
    checkFile(relative, await readFile(file, 'utf8'), findings)
  }
  return findings
}
