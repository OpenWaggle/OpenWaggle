import type { VisualizationCheckFinding } from '@shared/types/inline-visualization-check'
import { parseInlineVisualizationReference } from '@shared/utils/inline-visualization'
import { isLocalNetworkHostname } from '@shared/utils/local-network-address'

/**
 * The rules of a Visualization check that need no browser (ADR 0111). They run first and also
 * stand alone when the Host's headless browser is not ready, so each one names what is wrong and
 * the fix in words the producing agent can act on.
 */

export const VISUALIZATION_FILENAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*\.html$/
const WARN_SOURCE_BYTES = 1024 * 1024
const FAIL_SOURCE_BYTES = 5 * 1024 * 1024
const VIEWPORT_HEIGHT_UNIT = /(?<![\w.-])(?:\d+\.?\d*|\.\d+)(?:vh|dvh|svh|lvh|vb|vmax)(?![\w-])/giu
const DOCUMENT_TAGS = [
  { pattern: /<!doctype\b/iu, label: '<!doctype html>' },
  { pattern: /<html[\s>]/iu, label: '<html>' },
  { pattern: /<body[\s>]/iu, label: '<body>' },
] as const
const SCRIPT_OR_STYLE_BLOCK = /<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/giu
const ESCAPED_QUOTE_IN_TAG = /<[a-z][^<>]*\\"/iu
const ESCAPED_NEWLINE_BETWEEN_TAGS = /(?:>\s*\\n\s*<|>\s*\\n|\\n\s*<)/u
const URL_TEXT = String.raw`https?:\/\/[^\s"'<>)\\]+`
const RESOURCE_URL_PATTERNS = [
  new RegExp(String.raw`\bsrc\s*=\s*["']?(?<url>${URL_TEXT})`, 'giu'),
  new RegExp(String.raw`<link\b[^>]*\bhref\s*=\s*["']?(?<url>${URL_TEXT})`, 'giu'),
  new RegExp(String.raw`url\(\s*["']?(?<url>${URL_TEXT})`, 'giu'),
  new RegExp(String.raw`@import\s+(?:url\(\s*)?["']?(?<url>${URL_TEXT})`, 'giu'),
  new RegExp(
    String.raw`\b(?:fetch|import|open)\(\s*(?:["'\x60]|[^,"']*,\s*["'\x60])(?<url>${URL_TEXT})`,
    'giu',
  ),
  new RegExp(String.raw`\bfrom\s+["'](?<url>${URL_TEXT})`, 'giu'),
] as const
const NON_ROOT_TAGS = new Set(['script', 'style', 'link', 'meta', 'template', 'title', 'base'])

function lineOf(text: string, index: number) {
  return text.slice(0, index).split('\n').length
}

/** The text with each script and style block blanked, so offsets and lines stay the same. */
function markupOnly(contents: string) {
  return contents.replaceAll(SCRIPT_OR_STYLE_BLOCK, (block) => block.replaceAll(/[^\n]/gu, ' '))
}

function filenameOf(sourcePath: string) {
  return sourcePath.split(/[\\/]/u).at(-1) ?? sourcePath
}

export function filenameFinding(sourcePath: string) {
  const filename = filenameOf(sourcePath)
  if (VISUALIZATION_FILENAME_PATTERN.test(filename)) return null
  return {
    severity: 'failure',
    code: 'invalid-filename',
    message: `"${filename}" cannot be shown: a visualization file name is lowercase letters and digits in words joined by single hyphens, ending in .html (for example latency-map.html). No spaces, capitals, underscores or dots besides the extension. Rename the file and use the new path.`,
  } satisfies VisualizationCheckFinding
}

function sizeFinding(sizeBytes: number) {
  if (sizeBytes > FAIL_SOURCE_BYTES) {
    return {
      severity: 'failure',
      code: 'source-too-large',
      message: `The source is ${megabytes(sizeBytes)} MB, over the 5 MB limit, so it cannot be shown. Move embedded data or images to https URLs, or split the visualization.`,
    } satisfies VisualizationCheckFinding
  }
  if (sizeBytes > WARN_SOURCE_BYTES) {
    return {
      severity: 'warning',
      code: 'source-large',
      message: `The source is ${megabytes(sizeBytes)} MB. Over 1 MB it is slow to load and costs context when read again; load large data or images from an https URL instead of embedding them.`,
    } satisfies VisualizationCheckFinding
  }
  return null
}

function megabytes(bytes: number) {
  return (bytes / WARN_SOURCE_BYTES).toFixed(1)
}

function viewportUnitFinding(contents: string) {
  VIEWPORT_HEIGHT_UNIT.lastIndex = 0
  const first = VIEWPORT_HEIGHT_UNIT.exec(contents)
  if (first === null) return null
  VIEWPORT_HEIGHT_UNIT.lastIndex = 0
  const uses = contents.match(VIEWPORT_HEIGHT_UNIT)?.length ?? 1
  return {
    severity: 'failure',
    code: 'viewport-height-unit',
    line: lineOf(contents, first.index),
    message: `"${first[0]}" (${String(uses)} use${uses === 1 ? '' : 's'}) sizes the page from the viewport height. The frame is as tall as its content, so the page chases its own height. Use a fixed px height, an aspect-ratio, or let the content set the height (min-height in px is fine).`,
  } satisfies VisualizationCheckFinding
}

function fullDocumentFinding(contents: string) {
  const present = DOCUMENT_TAGS.filter(({ pattern }) => pattern.test(markupOnly(contents)))
  if (present.length === 0) return null
  return {
    severity: 'warning',
    code: 'full-document',
    message: `The file is a full document (${present.map(({ label }) => label).join(', ')}). A visualization is a fragment: the host wraps it in its own document, drops these tags, and loses any class or style on <html> and <body>. Write only the content: one root element with an id, then its <style> and <script>.`,
  } satisfies VisualizationCheckFinding
}

function escapedLiteralsFinding(contents: string) {
  const markup = markupOnly(contents)
  const quote = ESCAPED_QUOTE_IN_TAG.exec(markup)
  const newline = ESCAPED_NEWLINE_BETWEEN_TAGS.exec(markup)
  const found = quote ?? newline
  if (found === null) return null
  return {
    severity: 'failure',
    code: 'escaped-literals',
    line: lineOf(markup, found.index),
    message: `The markup holds escaped literals (${quote === null ? 'a literal \\n between tags' : 'a \\" inside a tag'}), which means the file was written as an escaped string. The browser reads them as text and the markup breaks. Write real quotes and real line breaks.`,
  } satisfies VisualizationCheckFinding
}

function hostnameOf(url: string) {
  try {
    return new URL(url)
  } catch {
    return null
  }
}

function resourceUrls(contents: string) {
  const urls: { readonly url: string; readonly index: number }[] = []
  for (const pattern of RESOURCE_URL_PATTERNS) {
    for (const match of contents.matchAll(pattern)) {
      const url = match.groups?.url
      if (url !== undefined) urls.push({ url, index: match.index })
    }
  }
  return urls.toSorted((left, right) => left.index - right.index)
}

function urlFinding(entry: { readonly url: string; readonly index: number }, contents: string) {
  const parsed = hostnameOf(entry.url)
  if (parsed === null) return null
  const host = parsed.hostname.replace(/^\[|\]$/gu, '')
  const line = lineOf(contents, entry.index)
  if (isLocalNetworkHostname(host)) {
    return {
      severity: 'failure',
      code: 'local-address-url',
      line,
      message: `${entry.url} points at this computer or its local network, which a visualization may not reach. Use a public https URL, or embed the data in the file.`,
    } satisfies VisualizationCheckFinding
  }
  if (parsed.protocol === 'http:') {
    return {
      severity: 'failure',
      code: 'insecure-resource-url',
      line,
      message: `${entry.url} is plain http, which the frame refuses to load or fetch. Use the https URL of the same resource.`,
    } satisfies VisualizationCheckFinding
  }
  return null
}

function resourceUrlFindings(contents: string) {
  const seen = new Set<string>()
  const findings: VisualizationCheckFinding[] = []
  for (const entry of resourceUrls(contents)) {
    if (seen.has(entry.url)) continue
    seen.add(entry.url)
    const finding = urlFinding(entry, contents)
    if (finding !== null) findings.push(finding)
  }
  return findings
}

function rootWithoutIdFinding(contents: string) {
  const markup = markupOnly(contents).replaceAll(/<!--[\s\S]*?-->/gu, (comment) =>
    comment.replaceAll(/[^\n]/gu, ' '),
  )
  for (const match of markup.matchAll(/<(?<tag>[a-z][\w-]*)\b(?<attributes>[^>]*)>/giu)) {
    const tag = match.groups?.tag?.toLowerCase() ?? ''
    if (NON_ROOT_TAGS.has(tag)) continue
    if (/\bid\s*=/iu.test(match.groups?.attributes ?? '')) return null
    return {
      severity: 'warning',
      code: 'root-without-id',
      line: lineOf(markup, match.index),
      message: `The root element <${tag}> has no id. Give it one (for example id="latency-map") and scope the CSS and script to it, so the styles and queries cannot collide with the host's.`,
    } satisfies VisualizationCheckFinding
  }
  return null
}

export interface VisualizationStaticCheckInput {
  readonly sourcePath: string
  readonly contents: string
  readonly sizeBytes: number
}

/** Every static finding for a source that was read. */
export function staticVisualizationFindings(input: VisualizationStaticCheckInput) {
  const { contents } = input
  return [
    filenameFinding(input.sourcePath),
    sizeFinding(input.sizeBytes),
    viewportUnitFinding(contents),
    fullDocumentFinding(contents),
    escapedLiteralsFinding(contents),
    ...resourceUrlFindings(contents),
    rootWithoutIdFinding(contents),
  ].filter((finding): finding is VisualizationCheckFinding => finding !== null)
}

interface VisualizationReferenceLine {
  /** The line to put in the reply; absent when the path cannot be a reference. */
  readonly line?: string
  readonly finding?: VisualizationCheckFinding
}

const TITLE_DROPPED = {
  severity: 'warning',
  code: 'invalid-title',
  message:
    'The title is empty or over 250 characters, so the reference line leaves it out. Pass a short title if the card should have one.',
} satisfies VisualizationCheckFinding

const PATH_REFUSED = {
  severity: 'failure',
  code: 'invalid-reference',
  message:
    'The path cannot be a visualization reference: it must be an absolute path, up to 32,768 characters, without a NUL. Use the absolute path of the file.',
} satisfies VisualizationCheckFinding

function referencePayload(input: {
  readonly sourcePath: string
  readonly title?: string
  readonly mode?: 'wide'
}) {
  return JSON.stringify({
    path: input.sourcePath,
    ...(input.title === undefined ? {} : { title: input.title }),
    ...(input.mode === undefined ? {} : { mode: input.mode }),
  })
}

/**
 * The exact line to put in the reply to show this source, or the finding that says why it cannot
 * be one. It is parsed back with the reference parser the transcript uses, so a line that is
 * returned is a line that mounts a frame. A title the parser refuses is left out with a warning.
 */
export function visualizationReferenceLine(input: {
  readonly sourcePath: string
  readonly title?: string
  readonly mode?: 'wide'
}) {
  const full = referencePayload(input)
  if (parseInlineVisualizationReference(full) !== null) {
    const result: VisualizationReferenceLine = { line: `visualize${full}` }
    return result
  }
  const { title: _title, ...withoutTitle } = input
  const bare = referencePayload(withoutTitle)
  const result: VisualizationReferenceLine =
    input.title !== undefined && parseInlineVisualizationReference(bare) !== null
      ? { line: `visualize${bare}`, finding: TITLE_DROPPED }
      : { finding: PATH_REFUSED }
  return result
}
