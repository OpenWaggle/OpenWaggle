import { type ModelRuntime, resolveCliModel } from '@earendil-works/pi-coding-agent'
import type { AgentDefinitionModelResolver } from '../../agents/agent-definition-import-model'
import { platformPath } from '../../platform/platform-services'
import { createPiModelRuntime } from './pi-model-runtime'

function modelReference(model: { readonly provider: string; readonly id: string }) {
  return `${model.provider}/${model.id}`
}

/**
 * Pi's `resolveCliModel`, as `pi --model` runs it: an exact id, then Pi's fuzzy match, which
 * prefers an alias over a dated snapshot and then the latest; signed-in providers break ties.
 * Pi answers a model it does not know with a made-up custom model, which never counts here: only a
 * model in the runtime's catalog resolves.
 */
function resolveWithPi(runtime: ModelRuntime, text: string, provider?: string) {
  const result = resolveCliModel({
    cliModel: text,
    ...(provider === undefined ? {} : { cliProvider: provider }),
    modelRuntime: runtime,
  })
  const model = result.model
  const known =
    model !== undefined &&
    runtime
      .getModels()
      .some((candidate) => candidate.provider === model.provider && candidate.id === model.id)
  return known
    ? { found: true as const, model: modelReference(model), provider: model.provider }
    : { found: false as const, error: result.error ?? result.warning }
}

/** The first of `providers` (in order) where Pi resolves `text`, signed-in ones only if asked. */
function resolveInProviders(
  runtime: ModelRuntime,
  text: string,
  providers: readonly string[],
  signedIn: boolean,
) {
  for (const provider of providers) {
    if (runtime.hasConfiguredAuth(provider) !== signedIn) continue
    if (!runtime.getModels().some((model) => model.provider === provider)) continue
    const resolved = resolveWithPi(runtime, text, provider)
    if (resolved.found) return resolved.model
  }
  return undefined
}

/**
 * A foreign model name as a `provider/model` of Pi's catalog, trying in order: the source tool's
 * own providers that are signed in (`sonnet` from `claude-code` is Anthropic's), the text alone when
 * Pi matches it to a signed-in provider, the tool's own providers signed in or not, and the text
 * alone when Pi finds one model for it. Anything else is unresolved, with Pi's reason.
 */
export function createPiAgentDefinitionModelResolver(runtime: ModelRuntime) {
  const resolver: AgentDefinitionModelResolver = ({ text, preferredProviders }) => {
    const nativeSignedIn = resolveInProviders(runtime, text, preferredProviders, true)
    if (nativeSignedIn) return { status: 'resolved', model: nativeSignedIn }
    const unconstrained = resolveWithPi(runtime, text)
    if (unconstrained.found && runtime.hasConfiguredAuth(unconstrained.provider)) {
      return { status: 'resolved', model: unconstrained.model }
    }
    const native = resolveInProviders(runtime, text, preferredProviders, false)
    if (native) return { status: 'resolved', model: native }
    if (unconstrained.found) return { status: 'resolved', model: unconstrained.model }
    return { status: 'unresolved', detail: unconstrained.error ?? 'Pi does not know this model.' }
  }
  return resolver
}

/**
 * Pi's models and model matching without a project, for an import before one is chosen: the
 * built-in catalog plus the user's `models.json` and sign-ins in Pi's agent folder. Providers a
 * project's Pi extensions register are not included.
 */
export async function loadPiUserAgentDefinitionModels(piAgentDir: string) {
  const runtime = await createPiModelRuntime({
    authPath: platformPath().join(piAgentDir, 'auth.json'),
    modelsPath: platformPath().join(piAgentDir, 'models.json'),
  })
  return {
    models: runtime.getModels().map(modelReference),
    resolveModel: createPiAgentDefinitionModelResolver(runtime),
  }
}
