import type {
  ExtensionEmbeddingsEmbedRequest,
  ExtensionEmbeddingsEmbedResult,
  ExtensionEmbeddingsInfo,
} from '@openwaggle/extension-sdk'
import { Context } from 'effect'
import type { Effect as EffectType } from 'effect/Effect'

export interface ExtensionEmbeddingsHostShape {
  /** Whether the local model can embed now; never starts a model run and never fails. */
  readonly info: () => EffectType<ExtensionEmbeddingsInfo>
  /** Embeds when the model is ready, otherwise answers with why it is not; never fails. */
  readonly embed: (
    request: ExtensionEmbeddingsEmbedRequest,
  ) => EffectType<ExtensionEmbeddingsEmbedResult>
}

/**
 * OpenWaggle's local embedding model for `openwaggle.embeddings` (ADR 0097), shared with Session
 * discovery. Optional in runtimes that do not run extensions.
 */
export class ExtensionEmbeddingsHost extends Context.Service<
  ExtensionEmbeddingsHost,
  ExtensionEmbeddingsHostShape
>()('@openwaggle/ExtensionEmbeddingsHost') {}
