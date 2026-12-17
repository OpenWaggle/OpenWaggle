/**
 * Text edits of an `mcp.json` that keep the file as its owner wrote it. `.mcp.json` and
 * `.pi/mcp.json` are often committed, so a change touches only the keys it changes: other content,
 * unknown fields, key order, indentation, line endings, compact one-line files, and the file mode
 * all stay as they were. In a multi-line file, an entry written on one line is spread over lines
 * when a key is added to it, in the file's indentation.
 */
import { applyEdits, type FormattingOptions, type JSONPath, modify } from 'jsonc-parser'
import { isJsonRecord } from '../../../domain/mcp/config/mcp-server-config'
import { platformPath } from '../../../platform/platform-services'
import {
  entryKindSync,
  pathExistsSync,
  readTextFileSync,
  writeFileAtomicallySync,
} from '../../pi-sync-hooks/synchronous-files'
import { writtenMcpServers } from '../mcp-config-server-maps'
import { duplicateMcpConfigKeys, duplicateMcpKeyMessage } from './mcp-duplicate-servers'

type JsonRecord = Record<string, unknown>

/**
 * `danglingMcpFileLinkOf` (mcp-file-links.ts) for Pi's synchronous `/mcp` edit: why a path that
 * does not resolve is not simply missing.
 */
function danglingMcpFileLink(filePath: string) {
  const path = platformPath()
  for (let current = filePath; ; current = path.dirname(current)) {
    const kind = entryKindSync(current)
    if (kind !== 'none') {
      if (kind !== 'symbolic-link' || pathExistsSync(current)) return undefined
      return current === filePath
        ? 'links to a missing file'
        : `${current} links to a missing folder`
    }
    if (path.dirname(current) === current) return undefined
  }
}

const DEFAULT_INDENT = '  '
const NEW_FILE_MODE = 0o600

/** The file's `mcpServers`, undefined when it has none. */
function parseFile(filePath: string, text: string | undefined) {
  const parsed: unknown = !text?.trim() ? {} : JSON.parse(text)
  const servers = writtenMcpServers(parsed)
  if (!isJsonRecord(parsed) || (servers !== undefined && !isJsonRecord(servers))) {
    throw new Error(`${filePath}: expected an object with an "mcpServers" object`)
  }
  return servers
}

/** Inserted values follow the file's layout; a one-line file gets one-line values. */
function formattingOf(text: string) {
  if (!text.trim().includes('\n')) return undefined
  const indent = /^([ \t]+)\S/m.exec(text)?.[1] ?? DEFAULT_INDENT
  const options: FormattingOptions | undefined = {
    insertSpaces: !indent.includes('\t'),
    tabSize: indent.includes('\t') ? 1 : indent.length,
    eol: text.includes('\r\n') ? '\r\n' : '\n',
  }
  return options
}

function same(left: unknown, right: unknown) {
  return JSON.stringify(left) === JSON.stringify(right)
}

/** The smallest set of (path, value) changes from `before` to `after`; undefined removes a key. */
function serverChanges(before: JsonRecord, after: JsonRecord) {
  const changes: { readonly path: JSONPath; readonly value: unknown }[] = []
  for (const name of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const old = before[name]
    const next = after[name]
    if (same(old, next)) continue
    if (!isJsonRecord(old) || !isJsonRecord(next)) {
      changes.push({ path: ['mcpServers', name], value: next })
      continue
    }
    for (const key of new Set([...Object.keys(old), ...Object.keys(next)])) {
      if (!same(old[key], next[key])) {
        changes.push({ path: ['mcpServers', name, key], value: next[key] })
      }
    }
  }
  return changes
}

function editedText(text: string, before: JsonRecord | undefined, after: JsonRecord) {
  if (!text.trim()) return `${JSON.stringify({ mcpServers: after }, null, DEFAULT_INDENT)}\n`
  const formattingOptions = formattingOf(text)
  const changes = before ? serverChanges(before, after) : [{ path: ['mcpServers'], value: after }]
  return changes.reduce(
    (current, change) =>
      applyEdits(
        current,
        modify(current, change.path, change.value, formattingOptions ? { formattingOptions } : {}),
      ),
    text,
  )
}

/**
 * Reads an `mcp.json` (empty when missing), lets `edit` change a copy of its `mcpServers`, and,
 * when `edit` returns true, writes back only what changed.
 */
export function editMcpServers(filePath: string, edit: (servers: JsonRecord) => boolean) {
  const exists = pathExistsSync(filePath)
  // A link into a dotfiles checkout that is not mounted: writing would create its folders and a
  // fresh file in place of the real one.
  const dangling = exists ? undefined : danglingMcpFileLink(filePath)
  if (dangling) {
    throw new Error(`${filePath}: ${dangling}; restore it before changing this file here`)
  }
  const text = exists ? readTextFileSync(filePath) : undefined
  const [duplicate] = text ? duplicateMcpConfigKeys(text) : []
  if (duplicate !== undefined) throw new Error(duplicateMcpKeyMessage(filePath, duplicate))
  const before = parseFile(filePath, text)
  const servers: JsonRecord = before ? structuredClone(before) : {}
  if (!edit(servers)) return false
  // Through a link into a dotfiles checkout, the file it points to is replaced, keeping its mode.
  writeFileAtomicallySync(filePath, editedText(text ?? '', before, servers), {
    newFileMode: NEW_FILE_MODE,
  })
  return true
}
