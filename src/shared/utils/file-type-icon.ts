/**
 * File-type icon classification for conversation file links, inline code file references,
 * mentions, and changed-file rows. Mirrors T3 Code's file-icon mapping.
 */
import { FILE_ICON_BY_EXTENSION, FILE_ICON_BY_NAME } from './file-type-icon-maps'

export type FileTypeIconKind =
  | 'agents'
  | 'astro'
  | 'audio'
  | 'babel'
  | 'bash'
  | 'biome'
  | 'bun'
  | 'c'
  | 'claude'
  | 'cpp'
  | 'csharp'
  | 'css'
  | 'dart'
  | 'database'
  | 'default'
  | 'diff'
  | 'directory'
  | 'docker'
  | 'elixir'
  | 'eslint'
  | 'font'
  | 'git'
  | 'go'
  | 'graphql'
  | 'haskell'
  | 'html'
  | 'image'
  | 'java'
  | 'javascript'
  | 'javascript-test'
  | 'json'
  | 'kotlin'
  | 'lua'
  | 'markdown'
  | 'nextjs'
  | 'npm'
  | 'oxc'
  | 'pdf'
  | 'php'
  | 'pnpm'
  | 'powershell'
  | 'prettier'
  | 'python'
  | 'r'
  | 'react'
  | 'rolldown'
  | 'ruby'
  | 'rust'
  | 'sass'
  | 'scala'
  | 'slides'
  | 'spreadsheet'
  | 'svelte'
  | 'svg'
  | 'swift'
  | 'tailwind'
  | 'terraform'
  | 'text'
  | 'toml'
  | 'typescript'
  | 'typescript-test'
  | 'video'
  | 'vite'
  | 'vitest'
  | 'vue'
  | 'wasm'
  | 'word'
  | 'xml'
  | 'yml'
  | 'zig'
  | 'zip'

const POSITION_SUFFIX_PATTERN = /(?::\d+(?::\d+|-\d+)?|#L\d+(?:C\d+)?(?:-L?\d+(?:C\d+)?)?)$/iu

function fileBasename(value: string) {
  const normalized = value.replaceAll('\\', '/').replace(/\/+$/u, '')
  const slashIndex = normalized.lastIndexOf('/')
  return slashIndex >= 0 ? normalized.slice(slashIndex + 1) : normalized
}

/** Resolves a file path or filename to its file-type icon kind (exact name, then longest extension). */
export function resolveFileTypeIcon(value: string, kind: 'file' | 'directory' = 'file') {
  if (kind === 'directory') return 'directory' satisfies FileTypeIconKind
  const stripped = value.replace(POSITION_SUFFIX_PATTERN, '')
  if (stripped.endsWith('/') || stripped.endsWith('\\')) {
    return 'directory' satisfies FileTypeIconKind
  }
  const basename = fileBasename(stripped).toLowerCase()
  if (!basename) return 'default' satisfies FileTypeIconKind
  if (Object.hasOwn(FILE_ICON_BY_NAME, basename)) {
    return FILE_ICON_BY_NAME[basename] ?? ('default' satisfies FileTypeIconKind)
  }
  if (basename.startsWith('tsconfig.') && basename.endsWith('.json')) {
    return 'typescript' satisfies FileTypeIconKind
  }
  if (basename.startsWith('vitest.') && basename.endsWith('.config.ts')) {
    return 'vitest' satisfies FileTypeIconKind
  }
  const segments = basename.split('.')
  for (let index = 1; index < segments.length; index += 1) {
    const extension = segments.slice(index).join('.')
    if (Object.hasOwn(FILE_ICON_BY_EXTENSION, extension)) {
      return FILE_ICON_BY_EXTENSION[extension] ?? ('default' satisfies FileTypeIconKind)
    }
  }
  return 'default' satisfies FileTypeIconKind
}
