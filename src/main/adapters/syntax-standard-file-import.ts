import { decodeUnknownOrThrow } from '@shared/schema'
import type { SyntaxResourceScope } from '@shared/types/syntax-resources'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import { platformPath, runPlatformEffect } from '../platform/platform-services'
import { realPathAsStored } from './filesystem/real-path-as-stored'
import { linkStatus } from './protected-files/protected-files'
import { normalizedLanguage } from './syntax-language-normalization'
import { nativeSyntaxResources } from './syntax-native-import'
import {
  confinedExtensionPath,
  createThemeIncludeBudget,
  parseJsonText,
  parseTextMatePlist,
  readBoundedFile,
  resolveThemeDeclaration,
  type SyntaxReadBudget,
  toJsonObject,
} from './syntax-resource-import-utils'
import { decodeSource, grammarSourceSchema, isSourceObject } from './syntax-source-schemas'
import { normalizedTheme } from './syntax-theme-normalization'

/**
 * The real path of a syntax source, for Promise code, in the case the volume stores: sources are
 * confined to their package by comparing real paths.
 */
export function syntaxSourceRealPath(candidate: string) {
  return runPlatformEffect(realPathAsStored(candidate))
}

/**
 * `candidate`, a path below `root`, confined to `root`'s real folder. The entries between them
 * are lstat'ed, and only when one is a link are both real paths resolved and compared, so an
 * include beside its theme costs one lstat instead of a real path of every folder above it.
 */
function confinedSourcePath(root: string, candidate: string) {
  return runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const segments = path.relative(root, candidate).split(path.sep).filter(Boolean)
      const kinds = yield* Effect.forEach(
        segments.map((_, index) => path.join(root, ...segments.slice(0, index + 1))),
        (entry) => Effect.map(fs.lstat(entry), (info) => info.type),
        { concurrency: 'unbounded' },
      )
      if (!kinds.includes('SymbolicLink')) return candidate
      const [realRoot, realCandidate] = yield* Effect.all(
        [realPathAsStored(root), realPathAsStored(candidate)],
        { concurrency: 'unbounded' },
      )
      confinedExtensionPath(realRoot, realCandidate)
      return realCandidate
    }),
  )
}

/** A JSON or plist syntax file: a grammar has `scopeName` and `patterns`, a theme a `name`. */
const fileSourceSchema = grammarSourceSchema

export async function parseJsonSyntaxFile(
  filePath: string,
  scope: SyntaxResourceScope,
  readBudget?: SyntaxReadBudget,
) {
  const path = platformPath()
  const includeBudget = createThemeIncludeBudget()
  // A theme's includes stay in its folder: the real one when the theme is a link.
  const entryPath =
    (await linkStatus(filePath)).kind === 'symbolic-link'
      ? await syntaxSourceRealPath(filePath)
      : path.resolve(filePath)
  const raw = parseJsonText(
    (await readBoundedFile(entryPath, includeBudget, readBudget)).toString('utf8'),
    includeBudget,
  )
  if (!isSourceObject(raw)) throw new Error('Theme JSON must contain an object.')
  const native = nativeSyntaxResources(raw, filePath, scope)
  if (native) return native
  const source = decodeUnknownOrThrow(fileSourceSchema, raw)
  if (source.scopeName !== undefined && source.patterns !== undefined) {
    return {
      themes: [],
      languages: [
        normalizedLanguage({
          grammar: raw,
          declaration: toJsonObject(raw),
          language: undefined,
          packageId: path.basename(filePath).replace(/\.tmLanguage(?:\.json)?$/iu, ''),
          format: 'vscode-json',
          sourcePath: filePath,
          scope,
        }),
      ],
      appearances: [],
    }
  }
  const label = source.name ?? path.basename(filePath, path.extname(filePath))
  const themeRoot = path.dirname(entryPath)
  const parsedByPath = new Map<string, unknown>([[entryPath, raw]])
  const resolved = await resolveThemeDeclaration(
    entryPath,
    async (resourcePath) => {
      const cached = parsedByPath.get(resourcePath)
      if (cached !== undefined) return cached
      const value = parseJsonText(
        (await readBoundedFile(resourcePath, includeBudget, readBudget)).toString('utf8'),
        includeBudget,
      )
      if (!isSourceObject(value)) {
        throw new Error('VS Code theme declaration must contain an object.')
      }
      parsedByPath.set(resourcePath, value)
      return value
    },
    async (resourcePath, includePath) => {
      const declaredPath = confinedExtensionPath(
        themeRoot,
        path.resolve(path.dirname(resourcePath), includePath),
      )
      return confinedSourcePath(themeRoot, declaredPath)
    },
  )
  return {
    themes: [
      normalizedTheme({
        raw: resolved.raw,
        originalRaw: resolved.original,
        label,
        packageId: label,
        format: 'vscode-json',
        sourcePath: filePath,
        scope,
      }),
    ],
    languages: [],
    appearances: [],
  }
}

export async function parseTextMateSyntaxFile(
  filePath: string,
  scope: SyntaxResourceScope,
  readBudget?: SyntaxReadBudget,
) {
  const path = platformPath()
  const raw: unknown = await parseTextMatePlist(
    (await readBoundedFile(filePath, undefined, readBudget)).toString('utf8'),
  )
  const source = decodeSource(fileSourceSchema, raw)
  if (source?.scopeName !== undefined && source.patterns !== undefined) {
    return {
      themes: [],
      languages: [
        normalizedLanguage({
          grammar: raw,
          declaration: toJsonObject(raw),
          language: undefined,
          packageId: path.basename(filePath).replace(/\.tmLanguage$/iu, ''),
          format: 'textmate-plist',
          sourcePath: filePath,
          scope,
        }),
      ],
      appearances: [],
    }
  }
  const label = source?.name ?? path.basename(filePath)
  return {
    themes: [
      normalizedTheme({
        raw,
        label,
        packageId: label,
        format: 'textmate-plist',
        sourcePath: filePath,
        scope,
      }),
    ],
    languages: [],
    appearances: [],
  }
}
