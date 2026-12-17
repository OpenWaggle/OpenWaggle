import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import { platformPath, runPlatformEffect } from '../../platform/platform-services'
import type { QuotedBuiltinSyntax } from './preparation-quoted-builtin'

export async function quotedBuiltinSyntaxForShell(shell: string) {
  const path = platformPath()
  const name = path.basename(shell).toLowerCase()
  const resolvedName =
    name === 'sh'
      ? path
          .basename(
            await runPlatformEffect(
              FileSystem.FileSystem.use((fs) => fs.realPath(shell)).pipe(
                Effect.orElseSucceed(() => shell),
              ),
            ),
          )
          .toLowerCase()
      : name
  if (resolvedName === 'dash') return { ansi: false, locale: false } satisfies QuotedBuiltinSyntax
  if (resolvedName === 'zsh') return { ansi: true, locale: false } satisfies QuotedBuiltinSyntax
  if (resolvedName === 'sh' && process.platform !== 'darwin') {
    return { ansi: false, locale: false } satisfies QuotedBuiltinSyntax
  }
  return { ansi: true, locale: true } satisfies QuotedBuiltinSyntax
}
