import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const RENDERER_FEATURES = path.resolve(import.meta.dirname, '../../src/renderer/src/features')

const ATTACHMENT_CHUNK_FILES = [
  'composer/lib/file-attachment-intake.ts',
  'composer/lib/file-attachment-video-keyframes.ts',
  'composer/lib/video-keyframe-extraction.ts',
]
const ATTACHMENT_CHUNK_MODULES = new Set(
  ATTACHMENT_CHUNK_FILES.map((file) => path.join(RENDERER_FEATURES, file).replace(/\.tsx?$/u, '')),
)

const EXTENSION_DIALOGS_CHUNK_FILES = [
  'chat/components/ChatComposerExtensionDialogs.tsx',
  'chat/components/lazy-extension-surface-content.ts',
]
const EXTENSION_DIALOGS_CHUNK_MODULES = new Set(
  EXTENSION_DIALOGS_CHUNK_FILES.map((file) =>
    path.join(RENDERER_FEATURES, file).replace(/\.tsx?$/u, ''),
  ),
)
const EXTENSION_DIALOGS_SHARED = ['react']

/** `import … from`, `export … from`, and a side-effect `import '…'`. */
const IMPORT = /^(?:import|export) (type )?(?:[^'"]*from )?'([^']+)'/gmu

function runtimeImports(file: string) {
  return Array.from(readFileSync(path.join(RENDERER_FEATURES, file), 'utf8').matchAll(IMPORT))
    .filter((match) => match[1] === undefined)
    .map((match) => match[2] ?? '')
}

/**
 * File attachment intake (with video keyframe extraction) and composer extension dialogs are lazy
 * chunks loaded on first use. Any runtime import of a module the initial or chat-surface graph also
 * loads makes Rolldown split that module into a chunk of its own (+1 request and +1 chunk at
 * chat-ready). Keep shared helpers on their host objects instead.
 */
describe('the file attachment intake lazy chunk', () => {
  it.each(ATTACHMENT_CHUNK_FILES)('%s imports no code the chat surface loads', (file) => {
    const foreign = runtimeImports(file).filter(
      (specifier) =>
        !ATTACHMENT_CHUNK_MODULES.has(
          path.resolve(path.dirname(path.join(RENDERER_FEATURES, file)), specifier),
        ),
    )

    expect(foreign).toEqual([])
  })
})

describe('the composer extension dialogs lazy chunk', () => {
  it.each(EXTENSION_DIALOGS_CHUNK_FILES)('%s imports no code the chat surface loads', (file) => {
    const foreign = runtimeImports(file).filter(
      (specifier) =>
        !EXTENSION_DIALOGS_SHARED.includes(specifier) &&
        !EXTENSION_DIALOGS_CHUNK_MODULES.has(
          path.resolve(path.dirname(path.join(RENDERER_FEATURES, file)), specifier),
        ),
    )

    expect(foreign).toEqual([])
  })
})
