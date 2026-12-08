import type { SupportedModelId } from '@shared/types/brand'
import type {
  SessionTranscriptNode,
  SessionTree,
  SessionTreeNode,
  SessionWorkspace,
} from '@shared/types/session'
import { useNavigate } from '@tanstack/react-router'
import { useEffect, useRef } from 'react'
import {
  createBranchDraftSelectionFromNode,
  isSessionModelActionable,
  maybeOpenBranchSummaryPrompt,
  sessionModelActionableAfterReload,
  setComposerTextValue,
} from '@/features/chat/lib'
import { useBranchSummaryStore } from '@/features/chat/state'
import { buildComposerDraftContextKey } from '@/features/composer/lib'
import { useComposerStore } from '@/features/composer/state'
import { useSessionStore } from '@/features/sessions/state'
import { api } from '@/shared/lib/ipc'
import { sessionOperationFailureMessage } from '@/shared/lib/session-operation-failure'

interface SessionTreeNodeSelectionInput {
  readonly activeWorkspace: SessionWorkspace | null
  readonly selectedModel: SupportedModelId | undefined
  readonly showToast: (message: string) => void
  readonly tree: SessionTree | null
}

function switchComposerToDraftBranch(input: {
  readonly projectPath: string | null
  readonly sessionId: SessionTreeNode['sessionId']
  readonly sourceNodeId: SessionTreeNode['id']
  readonly fallbackText: string
}) {
  const contextKey = buildComposerDraftContextKey({
    projectPath: input.projectPath,
    sessionId: input.sessionId,
    draftSourceNodeId: input.sourceNodeId,
  })
  const appliedDraft = useComposerStore.getState().switchScopedDraftContext(contextKey, {
    input: input.fallbackText,
    attachments: [],
  })
  setComposerTextValue(appliedDraft.input)
  return appliedDraft.input
}

export function useSessionTreeNodeSelection(input: SessionTreeNodeSelectionInput) {
  const navigate = useNavigate()
  const setDraftBranch = useSessionStore((state) => state.setDraftBranch)
  const clearDraftBranchForSession = useSessionStore((state) => state.clearDraftBranchForSession)
  const refreshSessionWorkspace = useSessionStore((state) => state.refreshSessionWorkspace)
  // Bumped by every selection and on unmount: a Host read answering later applies only if no
  // other selection came after it.
  const selectionGeneration = useRef(0)
  useEffect(
    () => () => {
      selectionGeneration.current += 1
    },
    [],
  )

  /** Whether a read begun at `generation` may still act: nothing was selected since, same Session. */
  function isCurrentSelection(generation: number, sessionId: SessionTreeNode['sessionId']) {
    return (
      selectionGeneration.current === generation &&
      useSessionStore.getState().activeWorkspace?.tree.session.id === sessionId
    )
  }

  function selectMaterializedBranch(
    node: SessionTreeNode,
    branchId: NonNullable<SessionTree['branches'][number]>,
  ) {
    const tree = input.tree
    if (!tree) {
      return
    }
    const model = input.selectedModel
    if (isSessionModelActionable(tree.session.id, model)) {
      switchToMaterializedBranch(tree, node, branchId, model)
      return
    }
    if (!model) {
      input.showToast('Select a model before switching branches.')
      return
    }
    // The window's catalog may show the provider signed out that Pi signed in since (#603).
    const generation = selectionGeneration.current
    void sessionModelActionableAfterReload(tree.session.id, model).then((actionable) => {
      if (!isCurrentSelection(generation, tree.session.id)) return
      if (actionable) switchToMaterializedBranch(tree, node, branchId, actionable)
      else input.showToast('Select a model before switching branches.')
    })
  }

  function switchToMaterializedBranch(
    tree: SessionTree,
    node: SessionTreeNode,
    branchId: NonNullable<SessionTree['branches'][number]>,
    model: SupportedModelId,
  ) {
    useBranchSummaryStore.getState().clearPrompt()
    clearDraftBranchForSession(tree.session.id)
    void navigate({
      to: '/sessions/$sessionId',
      params: { sessionId: String(tree.session.id) },
      search: (previous) => ({
        ...previous,
        branch: String(branchId.id),
        node: String(node.id),
      }),
    })
    void api
      .navigateSessionTree(tree.session.id, model, node.id, { summarize: false })
      .catch((error: unknown) => {
        input.showToast(sessionOperationFailureMessage('Failed to switch session branch', error))
      })
      .finally(() => {
        void refreshSessionWorkspace(tree.session.id, {
          branchId: branchId.id,
          nodeId: node.id,
        })
      })
  }

  /**
   * A branch drafted from a user message is prefilled with its text, which the tree does not carry
   * (B5): read the one entry from the Host first. Any other node drafts at once. A read that
   * answers after the user selected another node, left the Session, or closed the tree drafts
   * nothing: it would switch the composer and navigate back to where the user was.
   */
  function selectDraftBranch(node: SessionTreeNode) {
    if (node.kind !== 'user_message' || !node.hasMessage || 'message' in node) {
      draftBranchFrom(node)
      return
    }
    const generation = selectionGeneration.current
    const draftIfCurrent = (draftNode: SessionTranscriptNode) => {
      if (isCurrentSelection(generation, node.sessionId)) draftBranchFrom(draftNode)
    }
    void api
      .getSessionWorkspace(node.sessionId, { nodeId: node.id }, { window: { minEntries: 1 } })
      .then(
        (workspace) => {
          const entry = workspace?.transcriptPath.at(-1)
          draftIfCurrent(entry?.node.id === node.id && entry.node.message ? entry.node : node)
        },
        // Unreadable: draft the branch without prefill rather than not at all.
        () => draftIfCurrent(node),
      )
  }

  function draftBranchFrom(node: SessionTranscriptNode) {
    const tree = input.tree
    if (!tree) {
      return
    }

    const sessionId = tree.session.id
    const previousComposerText = useComposerStore.getState().input
    const selection = createBranchDraftSelectionFromNode(node)
    const fallbackDraftText = selection.prefillText ?? ''
    setDraftBranch({ sessionId, sourceNodeId: selection.sourceNodeId })
    const draftComposerText = switchComposerToDraftBranch({
      projectPath: tree.session.projectPath ?? null,
      sessionId,
      sourceNodeId: selection.sourceNodeId,
      fallbackText: fallbackDraftText,
    })
    maybeOpenBranchSummaryPrompt({
      sessionId,
      sourceNodeId: selection.sourceNodeId,
      restoreSelection: {
        branchId: input.activeWorkspace?.activeBranchId ?? null,
        nodeId: input.activeWorkspace?.activeNodeId ?? null,
      },
      previousComposerText,
      draftComposerText,
      activeWorkspace: input.activeWorkspace,
      projectPath: tree.session.projectPath ?? null,
    })
    void navigate({
      to: '/sessions/$sessionId',
      params: { sessionId: String(sessionId) },
      search: (previous) => ({
        ...previous,
        branch: undefined,
        node: String(selection.routeNodeId),
      }),
    })
    void refreshSessionWorkspace(sessionId, { nodeId: selection.routeNodeId })
  }

  function selectNode(node: SessionTreeNode) {
    selectionGeneration.current += 1
    const materializedBranch = input.tree?.branches.find((branch) => branch.headNodeId === node.id)
    if (materializedBranch) {
      selectMaterializedBranch(node, materializedBranch)
      return
    }
    selectDraftBranch(node)
  }

  return { selectNode }
}
