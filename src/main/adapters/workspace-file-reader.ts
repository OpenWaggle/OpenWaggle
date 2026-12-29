import { WORKSPACE_EDITOR_PERFORMANCE } from '@shared/constants/workspace-editor-performance'
import type { KnownProps as EditorConfigKnownProps } from 'editorconfig'
import type { WorkspaceFileReadResult, WorkspaceTextEncoding } from '@shared/types/workspace-files'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import { platformPathFor, runPlatformEffect } from '../platform/platform-services'
import { lazyModule } from '../utils/lazy-module'
import {
  editorModelContent,
  resolveEditorConfigIndentStyle,
  resolveEditorConfigPolicy,
  storeWorkspaceDocumentSession,
  workspaceDocumentSession,
} from './workspace-document-sessions'
import {
  decodeWorkspaceText,
  decodeWorkspaceTextAs,
  detectWorkspaceLineEnding,
  detectWorkspaceTextEncodingMarker,
  hasBinaryBytes,
  inferIndentation,
  LANGUAGE_BY_EXTENSION,
  MIME_BY_EXTENSION,
  workspaceFilePreviewKind,
} from './workspace-file-content'
import { workspaceFileRevision } from '../utils/workspace-file-revision'
import { readBoundedFileRange } from './workspace-file-handle-reader'
import { existingWorkspaceFile } from './workspace-file-paths'
import { rememberWorkspaceFile } from './workspace-file-search'
import { languageAssociation, shebangLanguage } from './workspace-language-detection'

// editorconfig and its WASM INI parser load on the first text read, not at startup.
const loadEditorConfig = lazyModule(() => import('editorconfig'))

const EDITORCONFIG_FILENAME = '.editorconfig'
const FILE_KIND_SAMPLE_BYTES = 8 * 1024

function editorConfigSearchDirectories(path: Path.Path, projectRoot: string, realFilePath: string) {
  const directories: string[] = []
  let current = path.dirname(realFilePath)
  while (true) {
    directories.push(current)
    if (current === projectRoot) break
    const parent = path.dirname(current)
    if (parent === current) break
    current = parent
  }
  return directories
}

function readEditorConfigIfPresent(projectRoot: string, realFilePath: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const directories = editorConfigSearchDirectories(path, projectRoot, realFilePath)
    const present = yield* Effect.forEach(
      directories,
      (directory) =>
        fs
          .exists(path.join(directory, EDITORCONFIG_FILENAME))
          .pipe(Effect.catch(() => Effect.succeed(false))),
      { concurrency: 'unbounded' },
    )
    if (!present.some(Boolean)) {
      const empty: EditorConfigKnownProps = {}
      return empty
    }
    return yield* Effect.tryPromise({
      try: async () => {
        const { parse: parseEditorConfig } = await loadEditorConfig()
        return parseEditorConfig(realFilePath, { root: projectRoot })
      },
      catch: asError,
    })
  })
}

interface WorkspaceFileReadBase {
  readonly path: string
  readonly basename: string
  readonly size: number
  readonly modifiedAt: number
  readonly revision: string
  readonly mimeType: string
}

function supportedText(data: Uint8Array, forcedEncoding?: WorkspaceTextEncoding) {
  if (!forcedEncoding) return decodeWorkspaceText(data)
  const content = decodeWorkspaceTextAs(data, forcedEncoding)
  return content === null ? null : { content, encoding: forcedEncoding }
}

function asError(cause: unknown) {
  return cause instanceof Error ? cause : new Error(String(cause))
}

function textReadResult(input: {
  readonly base: WorkspaceFileReadBase
  readonly data: Uint8Array
  readonly extension: string
  readonly projectRoot: string
  readonly realFilePath: string
  readonly relativePath: string
  readonly previewKind: 'text' | 'markdown' | 'html' | 'binary'
  readonly forcedEncoding?: WorkspaceTextEncoding
}) {
  return Effect.gen(function* () {
    const decoded = supportedText(input.data, input.forcedEncoding)
    if (!decoded) {
      const result: WorkspaceFileReadResult = {
        ...input.base,
        previewKind: 'binary',
        reason:
          input.previewKind === 'binary'
            ? 'Binary files cannot be edited as text.'
            : 'This file is not valid UTF-8 or supported BOM-marked UTF-16 text.',
      }
      return result
    }
    const lineEnding = detectWorkspaceLineEnding(decoded.content)
    const content = editorModelContent(decoded.content, lineEnding)
    const editorConfig = yield* readEditorConfigIfPresent(input.projectRoot, input.realFilePath)
    const inferredIndentation = inferIndentation(content)
    const editorConfigPolicy = resolveEditorConfigPolicy(editorConfig)
    const indentStyle = resolveEditorConfigIndentStyle(
      editorConfig.indent_style,
      inferredIndentation.indentStyle,
    )
    const indentSize =
      typeof editorConfig.indent_size === 'number'
        ? editorConfig.indent_size
        : typeof editorConfig.tab_width === 'number'
          ? editorConfig.tab_width
          : inferredIndentation.indentSize
    const existingSession = workspaceDocumentSession(input.projectRoot, input.relativePath)
    const canReuseVersion =
      existingSession?.revision === input.base.revision &&
      existingSession.content === content &&
      existingSession.encoding === decoded.encoding &&
      existingSession.lineEnding === lineEnding
    const documentVersion = canReuseVersion ? existingSession.version : 0
    const language =
      (yield* languageAssociation(input.projectRoot, input.relativePath)) ??
      LANGUAGE_BY_EXTENSION[input.extension] ??
      shebangLanguage(content)
    storeWorkspaceDocumentSession({
      projectRoot: input.projectRoot,
      relativePath: input.relativePath,
      content,
      encoding: decoded.encoding,
      lineEnding,
      revision: input.base.revision,
      version: documentVersion,
      editorConfigPolicy,
    })
    const result: WorkspaceFileReadResult = {
      ...input.base,
      previewKind: input.previewKind === 'binary' ? 'text' : input.previewKind,
      content,
      documentVersion,
      fidelity: {
        encoding: decoded.encoding,
        lineEnding,
        finalNewline: /(?:\r\n|\r|\n)$/u.test(decoded.content),
        indentStyle,
        indentSize,
        editorConfigApplied: Object.keys(editorConfig).length > 0,
        editorConfigPolicy,
      },
      ...(language ? { language } : {}),
    }
    return result
  })
}

function oversizedReadResult(input: {
  readonly base: WorkspaceFileReadBase
  readonly extension: string
  readonly projectRoot: string
  readonly realFilePath: string
  readonly relativePath: string
}) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const sample = yield* Effect.scoped(
      Effect.flatMap(fs.open(input.realFilePath, { flag: 'r' }), (file) =>
        readBoundedFileRange(file, Math.min(FILE_KIND_SAMPLE_BYTES, input.base.size), 0),
      ),
    )
    const marker = detectWorkspaceTextEncodingMarker(sample)
    const sampledKind = workspaceFilePreviewKind(input.extension, sample)
    if (
      sampledKind === 'image' ||
      sampledKind === 'pdf' ||
      (hasBinaryBytes(sample) && marker.encoding === 'utf-8')
    ) {
      const result: WorkspaceFileReadResult = {
        ...input.base,
        previewKind: 'binary',
        reason: 'This binary file is too large to preview safely in memory.',
      }
      return result
    }
    const language =
      (yield* languageAssociation(input.projectRoot, input.relativePath)) ??
      LANGUAGE_BY_EXTENSION[input.extension]
    const result: WorkspaceFileReadResult = {
      ...input.base,
      previewKind: 'oversized',
      reason: 'This text file is larger than 1 MiB. Browse it in paged source view.',
      ...(language ? { language } : {}),
    }
    return result
  })
}

export function readWorkspaceFile(
  input: { readonly projectPath: string; readonly path: string },
  forcedEncoding?: WorkspaceTextEncoding,
) {
  return runPlatformEffect(workspaceFile(input, forcedEncoding))
}

function workspaceFile(
  input: { readonly projectPath: string; readonly path: string },
  forcedEncoding?: WorkspaceTextEncoding,
) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const resolved = yield* existingWorkspaceFile(input)
    rememberWorkspaceFile(resolved.projectRoot, resolved.relativePath)
    const extension = path.extname(resolved.relativePath).toLowerCase()
    const base: WorkspaceFileReadBase = {
      path: resolved.relativePath,
      basename: platformPathFor('posix').basename(resolved.relativePath),
      size: resolved.stats.size,
      modifiedAt: resolved.stats.mtimeMs,
      revision: workspaceFileRevision(resolved.stats.mtimeMs, resolved.stats.size),
      mimeType: MIME_BY_EXTENSION[extension] ?? 'application/octet-stream',
    }
    const supportsRichBinaryPreview =
      base.mimeType.startsWith('image/') || base.mimeType === 'application/pdf'
    if (
      resolved.stats.size > WORKSPACE_EDITOR_PERFORMANCE.BINARY_PREVIEW_MAX_BYTES ||
      (resolved.stats.size > WORKSPACE_EDITOR_PERFORMANCE.FOCUSED_EDIT_MAX_BYTES &&
        !supportsRichBinaryPreview)
    ) {
      return yield* oversizedReadResult({
        base,
        extension,
        projectRoot: resolved.projectRoot,
        realFilePath: resolved.realFilePath,
        relativePath: resolved.relativePath,
      })
    }
    const data = yield* fs.readFile(resolved.realFilePath)
    const observedBase = {
      ...base,
      revision: workspaceFileRevision(resolved.stats.mtimeMs, resolved.stats.size, data),
    }
    const kind = workspaceFilePreviewKind(extension, data)
    if (kind === 'image' || kind === 'pdf') {
      const result: WorkspaceFileReadResult = {
        ...observedBase,
        previewKind: kind,
        data: new Uint8Array(data),
      }
      return result
    }
    return yield* textReadResult({
      base: observedBase,
      data,
      extension,
      projectRoot: resolved.projectRoot,
      realFilePath: resolved.realFilePath,
      relativePath: resolved.relativePath,
      previewKind: kind,
      ...(forcedEncoding ? { forcedEncoding } : {}),
    })
  })
}
