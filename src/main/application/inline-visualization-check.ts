import type { SessionId } from '@shared/types/brand'
import type { InlineVisualizationReadResult } from '@shared/types/inline-visualization'
import type { VisualizationCheckResult } from '@shared/types/inline-visualization-check'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { sha256 } from '../adapters/platform/hashing'
import { HostHeadlessBrowser, type HostHeadlessBrowserShape } from '../ports/host-headless-browser'
import {
  InlineVisualizationCheck,
  type InlineVisualizationCheckShape,
  type VisualizationCheckInput,
} from '../ports/inline-visualization-check'
import { readInlineVisualizationSourceOperation } from './inline-visualization-source-read'

/** The most checked sources kept in memory; the oldest are forgotten first. */
const MAX_RECORDED_CHECKS = 2_000

function recordKey(sessionId: SessionId, sourcePath: string, sourceSha256: string) {
  return JSON.stringify([sessionId, sourcePath, sourceSha256])
}

/** What a check says when the browser module itself failed: nothing ran but the source read. */
function moduleFailureResult(contents: string | null, reason: string) {
  const result: VisualizationCheckResult = {
    status: contents === null ? 'failed' : 'static-only',
    sourceSha256: sha256(contents ?? '', 'hex'),
    findings:
      contents === null
        ? [
            {
              severity: 'failure',
              code: 'source-unreadable',
              message: `The check could not read the source: ${reason}`,
            },
          ]
        : [],
    errors: [],
    renders: [],
    browser: { state: 'unavailable', reason },
  }
  return result
}

/**
 * The Visualization check (ADR 0111) on the Session Host: reads the source with a transcript
 * reference's authorization, checks it on the Host's headless browser, and remembers which sources
 * of a Session were found clean or static-only, by the SHA-256 of their bytes, so the host does
 * not check them again. The record is in memory and ends with the Host.
 */
export function makeInlineVisualizationCheck(dependencies: {
  readonly browser: HostHeadlessBrowserShape
  /** Reads a Session's fragment with the authorization of a transcript reference. */
  readonly readSource: (
    sessionId: SessionId,
    sourcePath: string,
  ) => Promise<InlineVisualizationReadResult>
}) {
  /** Insertion order is age: a re-recorded key moves to the end. */
  const checked = new Set<string>()
  const remember = (key: string) => {
    checked.delete(key)
    checked.add(key)
    for (const oldest of checked) {
      if (checked.size <= MAX_RECORDED_CHECKS) break
      checked.delete(oldest)
    }
  }

  async function run(input: VisualizationCheckInput) {
    // The source is read once, and the engine checks those bytes.
    const source: InlineVisualizationReadResult = await dependencies
      .readSource(input.sessionId, input.sourcePath)
      .catch(() => ({ status: 'unavailable', reason: 'session-missing' }))
    try {
      const result = await dependencies.browser.checkVisualization(input, () =>
        Promise.resolve(source),
      )
      if (result.status !== 'failed' && !input.signal?.aborted) {
        remember(recordKey(input.sessionId, input.sourcePath, result.sourceSha256))
      }
      return result
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : String(cause)
      return moduleFailureResult(source.status === 'loaded' ? source.contents : null, reason)
    }
  }

  return {
    check: (input) => Effect.promise(() => run(input)),
    wasChecked: (input) =>
      Effect.sync(() =>
        checked.has(recordKey(input.sessionId, input.sourcePath, input.sourceSha256)),
      ),
  } satisfies InlineVisualizationCheckShape
}

/**
 * The Host's Visualization check, on its one headless browser. The source is read through the
 * same operation the window's frame protocol uses, so the owner and folder rules are the same.
 */
export const InlineVisualizationCheckLive = Layer.effect(
  InlineVisualizationCheck,
  Effect.gen(function* () {
    const browser = yield* HostHeadlessBrowser
    const context =
      yield* Effect.context<
        Effect.Services<ReturnType<typeof readInlineVisualizationSourceOperation>>
      >()
    return InlineVisualizationCheck.of(
      makeInlineVisualizationCheck({
        browser,
        readSource: (sessionId, sourcePath) =>
          Effect.runPromiseWith(context)(
            readInlineVisualizationSourceOperation(sessionId, sourcePath).pipe(
              Effect.catch(() =>
                Effect.succeed<InlineVisualizationReadResult>({
                  status: 'unavailable',
                  reason: 'session-missing',
                }),
              ),
            ),
          ),
      }),
    )
  }),
)
