import type { Context, ESTree, Node, Rule } from '@oxlint/plugins'
import { isUnknownArray, normalizedFilename } from '../ast-helpers.ts'
import {
  classifyStringContext,
  extractClassCandidates,
  looksLikeTailwindClassList,
} from './renderer-design-token-context.ts'
import {
  type DeclaredThemeTokens,
  isUndefinedThemeUtility,
  loadGlobalsThemeTokens,
} from './renderer-design-token-theme.ts'

type FindingMessageId = 'arbitraryValue' | 'paletteColor' | 'rawHexColor' | 'undefinedToken'

interface Finding {
  readonly detail: string
  readonly messageId: FindingMessageId
  readonly node: Node
}

const RENDERER_PATH_PREFIX = 'src/renderer/src/'
const RENDERER_PATH_MARKER = `/${RENDERER_PATH_PREFIX}`

const RAW_HEX_COLOR =
  /(?<![0-9A-Fa-f])#(?:[0-9A-Fa-f]{8}|[0-9A-Fa-f]{6}|[0-9A-Fa-f]{4}|[0-9A-Fa-f]{3})(?![0-9A-Fa-f])/gu
const NUMERIC_REFERENCE = /^#\d{3,4}$/u

const ARBITRARY_VALUE_UTILITY =
  /^(?:text|leading|tracking|indent|p[xysetrlb]?|m[xysetrlb]?|gap(?:-[xy])?|space-[xy]|inset(?:-[xyse])?|top|right|bottom|left|start|end|scroll-[mp][xysetrlb]?|border-spacing(?:-[xy])?|translate-[xy]|size|w|min-w|max-w|h|min-h|max-h|basis|rounded(?:-[setrlb]|-[setb][se]?|-[tblr][lr])?)-\[.+\](?:\/.+)?$/u

const ARBITRARY_CSS_PROPERTY =
  /^\[(?:font-size|line-height|letter-spacing|text-indent|padding(?:-(?:inline|block)(?:-(?:start|end))?|-(?:top|right|bottom|left))?|margin(?:-(?:inline|block)(?:-(?:start|end))?|-(?:top|right|bottom|left))?|gap|row-gap|column-gap|inset(?:-(?:inline|block)(?:-(?:start|end))?)?|top|right|bottom|left|translate|width|min-width|max-width|height|min-height|max-height|flex-basis|border-radius|border-(?:start|end)-(?:start|end)-radius|border-(?:top|right|bottom|left)-(?:left|right)-radius):.+\]$/u

const TAILWIND_PALETTE =
  '(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)'
const TAILWIND_SHADE = '(?:50|100|200|300|400|500|600|700|800|900|950)'
const COLOR_UTILITY_FAMILY =
  '(?:bg|text|border(?:-[xysetrlb])?|divide|outline|ring(?:-offset)?|shadow|drop-shadow|fill|stroke|decoration|accent|caret|placeholder|from|via|to)'
const TAILWIND_PALETTE_UTILITY = new RegExp(
  `^${COLOR_UTILITY_FAMILY}-(?:${TAILWIND_PALETTE}-${TAILWIND_SHADE}|black|white)(?:\\/(?:[0-9.]+|\\[.+\\]))?$`,
  'u',
)

export function repositoryRelativeRendererFilename(filename: string) {
  const normalized = normalizedFilename(filename)
  if (normalized.startsWith(RENDERER_PATH_PREFIX)) {
    return normalized
  }

  const markerIndex = normalized.lastIndexOf(RENDERER_PATH_MARKER)
  return markerIndex >= 0 ? normalized.slice(markerIndex + 1) : normalized
}

function exemptionSet(context: Context) {
  const option: unknown = context.options[0]
  const entries =
    typeof option === 'object' && option !== null && 'exemptFiles' in option
      ? option.exemptFiles
      : undefined
  if (!isUnknownArray(entries)) {
    return new Set<string>()
  }

  return new Set(entries.filter((entry): entry is string => typeof entry === 'string'))
}

type StringNode =
  | ESTree.BooleanLiteral
  | ESTree.NullLiteral
  | ESTree.NumericLiteral
  | ESTree.StringLiteral
  | ESTree.BigIntLiteral
  | ESTree.RegExpLiteral
  | ESTree.TemplateElement

function staticStringValue(node: StringNode) {
  if (node.type === 'TemplateElement') {
    return node.value.cooked
  }

  return typeof node.value === 'string' ? node.value : null
}

function stripVariants(candidate: string) {
  let bracketDepth = 0
  let lastVariantSeparator = -1

  for (let index = 0; index < candidate.length; index += 1) {
    const character = candidate.charAt(index)
    if (character === '[') bracketDepth += 1
    if (character === ']') bracketDepth -= 1
    if (character === ':' && bracketDepth === 0) lastVariantSeparator = index
  }

  return candidate
    .slice(lastVariantSeparator + 1)
    .replace(/^!/u, '')
    .replace(/!$/u, '')
    .replace(/^-/u, '')
}

function collectTailwindFindings(node: StringNode, value: string, tokens: DeclaredThemeTokens) {
  const findings: Finding[] = []
  const candidates = extractClassCandidates(node, value)
  const stringContext = classifyStringContext(node)
  const checkUndefinedTokens =
    stringContext === 'class' ||
    (stringContext === 'neutral' && looksLikeTailwindClassList(candidates, stripVariants))

  for (const rawCandidate of value.split(/\s+/u)) {
    const candidate = stripVariants(rawCandidate)
    if (ARBITRARY_VALUE_UTILITY.test(candidate) || ARBITRARY_CSS_PROPERTY.test(candidate)) {
      findings.push({
        detail: rawCandidate,
        messageId: 'arbitraryValue',
        node,
      })
    }

    if (TAILWIND_PALETTE_UTILITY.test(candidate)) {
      findings.push({
        detail: rawCandidate,
        messageId: 'paletteColor',
        node,
      })
    }
  }

  if (checkUndefinedTokens) {
    for (const rawCandidate of candidates) {
      const candidate = stripVariants(rawCandidate)
      if (
        ARBITRARY_VALUE_UTILITY.test(candidate) ||
        ARBITRARY_CSS_PROPERTY.test(candidate) ||
        TAILWIND_PALETTE_UTILITY.test(candidate)
      ) {
        continue
      }
      if (isUndefinedThemeUtility(candidate, tokens)) {
        findings.push({
          detail: rawCandidate,
          messageId: 'undefinedToken',
          node,
        })
      }
    }
  }

  return findings
}

function collectStringFindings(
  node: StringNode,
  allowNumericReference: boolean,
  tokens: DeclaredThemeTokens,
) {
  const value = staticStringValue(node)
  if (value === null) {
    return []
  }

  const findings = collectTailwindFindings(node, value, tokens)
  if (!(allowNumericReference && NUMERIC_REFERENCE.test(value))) {
    for (const match of value.matchAll(RAW_HEX_COLOR)) {
      findings.push({
        detail: match[0],
        messageId: 'rawHexColor',
        node,
      })
    }
  }

  return findings
}

export const rendererDesignTokenGuardrailsRule: Rule = {
  meta: {
    type: 'problem',
    schema: [
      {
        type: 'object',
        properties: {
          exemptFiles: {
            type: 'array',
            items: { type: 'string' },
            uniqueItems: true,
          },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      arbitraryValue:
        'Use Tailwind v4 standard text, spacing, sizing, and radius utilities instead of arbitrary value "{{detail}}".',
      paletteColor:
        'Use an OpenWaggle semantic color role instead of Tailwind palette utility "{{detail}}".',
      rawHexColor:
        'Use an OpenWaggle semantic color role instead of raw color "{{detail}}" in renderer code.',
      undefinedToken:
        'Undefined Tailwind utility "{{detail}}" is not declared in src/renderer/src/styles/globals.css or Tailwind built-ins.',
      staleExemption:
        'This file no longer violates renderer design-token guardrails. Remove it from scripts/renderer-design-token-exemptions.json.',
    },
  },
  create(context) {
    const exemptFiles = exemptionSet(context)
    const filename = repositoryRelativeRendererFilename(context.filename)
    const allowNumericReference = /\.(?:test|spec)\.[^/]+$/u.test(filename)
    const tokens = loadGlobalsThemeTokens()
    const findings: Finding[] = []

    return {
      Literal(node) {
        findings.push(...collectStringFindings(node, allowNumericReference, tokens))
      },
      'Program:exit'() {
        const isExempt = exemptFiles.has(filename)
        if (isExempt && findings.length === 0) {
          context.report({ loc: { line: 1, column: 0 }, messageId: 'staleExemption' })
          return
        }

        if (isExempt) {
          return
        }

        for (const finding of findings) {
          context.report({
            node: finding.node,
            messageId: finding.messageId,
            data: { detail: finding.detail },
          })
        }
      },
      TemplateElement(node) {
        findings.push(...collectStringFindings(node, allowNumericReference, tokens))
      },
    }
  },
}
