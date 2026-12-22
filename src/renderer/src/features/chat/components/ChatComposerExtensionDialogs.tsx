/**
 * Extension dialog and side-panel launchers for pending agent interactions, loaded lazily only when
 * interactions and an extension registry are present. Imports no code the chat surface loads;
 * shared helpers and components arrive through `CHAT_COMPOSER_EXTENSION_DIALOGS_HOST`.
 */
import type {
  AgentLoopInteraction,
  AgentLoopInteractionResponse,
} from '@shared/types/agent-loop-interaction'
import type { ExtensionContributionRegistryView } from '@shared/types/extensions'
import type { JsonObject, JsonValue } from '@shared/types/json'
import { Suspense, useReducer, useRef } from 'react'
import type { ComposerExtensionActionLauncher } from '@/features/composer/components'
import type {
  ExtensionAgentLoopSurfaceInput,
  ExtensionDialogTarget,
  ExtensionSidePanelTarget,
} from '@/features/extensions'
import type { ChatComposerExtensionDialogsHost } from '../lib/chat-composer-extension-dialogs-host'
import {
  LazyExtensionDialogSurfaceContent,
  LazyExtensionSidePanelSurfaceContent,
} from './lazy-extension-surface-content'

let host: ChatComposerExtensionDialogsHost

export function installChatComposerExtensionDialogsHost(
  chatSurface: ChatComposerExtensionDialogsHost,
) {
  host = chatSurface
}

type InteractionSurfaceInput = Extract<
  ExtensionAgentLoopSurfaceInput,
  { readonly surface: 'interaction' }
>

interface PendingInteractionDialogInput {
  readonly interaction: AgentLoopInteraction
  readonly surfaceInput: InteractionSurfaceInput
}

interface ActiveComposerExtensionDialog {
  readonly kind: 'dialog'
  readonly interaction: AgentLoopInteraction
  readonly target: ExtensionDialogTarget
  readonly surfacePayload: JsonObject
}

interface ActiveComposerExtensionSidePanel {
  readonly kind: 'side-panel'
  readonly interaction: AgentLoopInteraction
  readonly target: ExtensionSidePanelTarget
  readonly surfacePayload: JsonObject
}

type ActiveComposerExtensionSurface =
  | ActiveComposerExtensionDialog
  | ActiveComposerExtensionSidePanel

interface ComposerExtensionDialogState {
  readonly activeSurface: ActiveComposerExtensionSurface | null
  readonly error: string | null
}

type ComposerExtensionDialogAction =
  | { readonly type: 'open'; readonly surface: ActiveComposerExtensionSurface }
  | { readonly type: 'close' }
  | { readonly type: 'response-started' }
  | { readonly type: 'response-succeeded'; readonly surface: ActiveComposerExtensionSurface }
  | { readonly type: 'response-failed'; readonly message: string }

const INITIAL_DIALOG_STATE: ComposerExtensionDialogState = {
  activeSurface: null,
  error: null,
}

function reduceComposerExtensionDialogState(
  state: ComposerExtensionDialogState,
  action: ComposerExtensionDialogAction,
) {
  if (action.type === 'open') {
    return { activeSurface: action.surface, error: null }
  }
  if (action.type === 'close') {
    return { ...state, activeSurface: null }
  }
  if (action.type === 'response-started') {
    return { ...state, error: null }
  }
  if (action.type === 'response-succeeded') {
    return state.activeSurface === action.surface ? INITIAL_DIALOG_STATE : state
  }
  return { ...state, error: action.message }
}

interface ChatComposerExtensionDialogsProps {
  readonly agentInteractions: readonly AgentLoopInteraction[]
  readonly extensionRegistry: ExtensionContributionRegistryView | null
  readonly extensionProjectPaths: readonly string[]
  readonly onRespond: (
    interaction: AgentLoopInteraction,
    response: AgentLoopInteractionResponse,
  ) => Promise<void>
}

function noOp() {}

function pendingInteractionInputs(interactions: readonly AgentLoopInteraction[]) {
  return interactions.map((interaction) => ({
    interaction,
    surfaceInput: {
      surface: 'interaction',
      interaction: host.toExtensionInteractionView(interaction),
    },
  })) satisfies readonly PendingInteractionDialogInput[]
}

function buildExtensionDialogLaunchers({
  registry,
  projectPaths,
  inputs,
  onOpenSurface,
}: {
  readonly registry: ExtensionContributionRegistryView | null
  readonly projectPaths: readonly string[]
  readonly inputs: readonly PendingInteractionDialogInput[]
  readonly onOpenSurface: (surface: ActiveComposerExtensionSurface) => void
}) {
  if (registry === null) {
    return [] satisfies readonly ComposerExtensionActionLauncher[]
  }

  const launchers: ComposerExtensionActionLauncher[] = []

  for (const { interaction, surfaceInput } of inputs) {
    const target = host.surfaceTarget(surfaceInput)
    const dialogContributions = host.resolveExtensionAgentLoopContributionEntries({
      registry,
      target,
      requestedProjectPaths: projectPaths,
      family: host.OPENWAGGLE_EXTENSION.CONTRIBUTION_FAMILY.DIALOGS,
    })
    const sidePanelContributions = host.resolveExtensionAgentLoopContributionEntries({
      registry,
      target,
      requestedProjectPaths: projectPaths,
      family: host.OPENWAGGLE_EXTENSION.CONTRIBUTION_FAMILY.SIDE_PANELS,
    })

    for (const contribution of dialogContributions) {
      const entry = contribution.entry
      const dialogTarget: ExtensionDialogTarget = {
        extensionId: entry.extensionId,
        dialogId: entry.contributionId,
        packagePath: entry.packagePath,
        contentHash: entry.contentHash,
      }

      launchers.push({
        id: `extension-dialog:${entry.packagePath}:${entry.contentHash}:${entry.contributionId}:${host.agentLoopInputKey(surfaceInput)}`,
        title: entry.title,
        description: `${host.surfaceLabel(surfaceInput)} from ${entry.extensionName}`,
        badge: 'Dialog',
        onOpen: () =>
          onOpenSurface({
            kind: 'dialog',
            interaction,
            target: dialogTarget,
            surfacePayload: host.agentLoopAuxiliarySurfacePayload(surfaceInput, 'dialog'),
          }),
      })
    }

    for (const contribution of sidePanelContributions) {
      const entry = contribution.entry
      const sidePanelTarget: ExtensionSidePanelTarget = {
        extensionId: entry.extensionId,
        sidePanelId: entry.contributionId,
        packagePath: entry.packagePath,
        contentHash: entry.contentHash,
      }

      launchers.push({
        id: `extension-side-panel:${entry.packagePath}:${entry.contentHash}:${entry.contributionId}:${host.agentLoopInputKey(surfaceInput)}`,
        title: entry.title,
        description: `${host.surfaceLabel(surfaceInput)} from ${entry.extensionName}`,
        badge: 'Side panel',
        onOpen: () =>
          onOpenSurface({
            kind: 'side-panel',
            interaction,
            target: sidePanelTarget,
            surfacePayload: host.agentLoopAuxiliarySurfacePayload(surfaceInput, 'side-panel'),
          }),
      })
    }
  }

  return launchers
}

function ActiveComposerSidePanelSurface({
  activeSurface,
  extensionProjectPaths,
  extensionRegistry,
  onClose,
  onSurfaceAction,
}: {
  readonly activeSurface: ActiveComposerExtensionSidePanel
  readonly extensionProjectPaths: readonly string[]
  readonly extensionRegistry: ExtensionContributionRegistryView | null
  readonly onClose: () => void
  readonly onSurfaceAction: (actionId: string, payload?: JsonValue) => void
}) {
  const { PanelErrorBoundary } = host
  const surfaceProps = {
    error: null,
    loading: false,
    onClose,
    onRefresh: noOp,
    onSurfaceAction,
    projectPaths: extensionProjectPaths,
    registry: extensionRegistry,
    surfacePayload: activeSurface.surfacePayload,
    target: activeSurface.target,
  }

  return (
    <div className="fixed inset-y-4 right-4 left-4 z-50 ml-auto max-w-105 overflow-hidden rounded-2xl border border-border bg-diff-bg shadow-2xl">
      <PanelErrorBoundary name="Extension side panel">
        <Suspense fallback={null}>
          <LazyExtensionSidePanelSurfaceContent {...surfaceProps} />
        </Suspense>
      </PanelErrorBoundary>
    </div>
  )
}

export function ChatComposerExtensionDialogs({
  agentInteractions,
  extensionRegistry,
  extensionProjectPaths,
  onRespond,
}: ChatComposerExtensionDialogsProps) {
  const { ComposerExtensionActions, PanelErrorBoundary } = host
  const [{ activeSurface, error }, dispatch] = useReducer(
    reduceComposerExtensionDialogState,
    INITIAL_DIALOG_STATE,
  )
  const busyInteractionIdRef = useRef<string | null>(null)

  function openSurface(surface: ActiveComposerExtensionSurface) {
    dispatch({ type: 'open', surface })
  }

  function handleSurfaceAction(actionId: string, payload?: JsonValue) {
    if (activeSurface === null || busyInteractionIdRef.current !== null) {
      return
    }

    const response = host.responseFromExtensionAction({
      interaction: activeSurface.interaction,
      actionId,
      ...(payload === undefined ? {} : { payload }),
    })
    if (response === null) {
      return
    }

    const surface = activeSurface
    dispatch({ type: 'response-started' })
    busyInteractionIdRef.current = surface.interaction.interactionId
    onRespond(surface.interaction, response)
      .then(() => {
        dispatch({ type: 'response-succeeded', surface })
      })
      .catch((cause: unknown) => {
        dispatch({
          type: 'response-failed',
          message: cause instanceof Error ? cause.message : String(cause),
        })
      })
      .finally(() => {
        busyInteractionIdRef.current = null
      })
  }

  const launchers = buildExtensionDialogLaunchers({
    registry: extensionRegistry,
    projectPaths: extensionProjectPaths,
    inputs: pendingInteractionInputs(agentInteractions),
    onOpenSurface: openSurface,
  })

  return (
    <>
      <ComposerExtensionActions launchers={launchers} />
      {error ? <p className="mb-2 text-xs text-error wrap-anywhere">{error}</p> : null}
      {activeSurface?.kind === 'dialog' ? (
        <PanelErrorBoundary name="Extension dialog">
          <Suspense fallback={null}>
            <LazyExtensionDialogSurfaceContent
              actions={{
                onClose: () => dispatch({ type: 'close' }),
                onRefresh: noOp,
                onSurfaceAction: handleSurfaceAction,
              }}
              error={null}
              loading={false}
              projectPaths={extensionProjectPaths}
              registry={extensionRegistry}
              surfacePayload={activeSurface.surfacePayload}
              target={activeSurface.target}
            />
          </Suspense>
        </PanelErrorBoundary>
      ) : null}
      {activeSurface?.kind === 'side-panel' ? (
        <ActiveComposerSidePanelSurface
          activeSurface={activeSurface}
          extensionProjectPaths={extensionProjectPaths}
          extensionRegistry={extensionRegistry}
          onClose={() => dispatch({ type: 'close' })}
          onSurfaceAction={handleSurfaceAction}
        />
      ) : null}
    </>
  )
}
