import type { SessionId } from '@shared/types/brand'
import { getChangeRequestTerminology } from '@shared/utils/source-control-presentation'
import { useQueryClient } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import type { LinkedChangeRequestView } from '@/queries/linked-change-request-view'
import {
  sessionLinkedChangeRequestsQueryOptions,
  useSessionLinkedChangeRequests,
} from '@/queries/linked-change-requests'
import { useSessionLinkedIssues } from '@/queries/linked-issues'
import { useFocusHandoff } from '@/shared/hooks/useFocusHandoff'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { RIGHT_PANEL_NEEDS_FIRST_MESSAGE } from '@/shared/lib/right-panel-catalog'
import { Button } from '@/shared/ui/Button'
import { openWorkspaceWebLink } from '@/shell/open-workspace-web-link'
import { useUIStore } from '@/shell/ui-store'
import { LinkChangeRequestControl } from './LinkChangeRequestControl'
import { LinkedChangeRequestRow } from './LinkedChangeRequestRow'
import { LinkedIssueRow } from './LinkedIssueRow'
import { LinkIssueControl } from './LinkIssueControl'
import { useChangeRequestOpener } from './use-change-request-opener'

/** The open Session, as the Right panel knows it. */
export interface LinkedItemsSession {
  readonly id: SessionId
  readonly projectPath?: string | null
}

/** Rows the loading state draws, so the list does not jump when the Host answers. */
const PLACEHOLDER_ROWS = ['first', 'second'] as const

function PanelMessage({ children }: { readonly children: ReactNode }) {
  return <p className="px-1 py-2 text-sm text-text-tertiary">{children}</p>
}

/** The words for a list whose requests do not all come from one provider, or that is empty. */
const NEUTRAL_TERMINOLOGY = {
  singular: 'pull or merge request',
  plural: 'pull and merge requests',
}

/**
 * The provider's words when every linked request says them alike: GitHub and TanStack Source both
 * say "pull request". The shell does not know the project's provider here, so an empty list, or
 * one that mixes GitLab with another, uses words that fit both.
 */
function terminologyOf(requests: readonly LinkedChangeRequestView[]) {
  const words = new Map(
    requests.flatMap((request) => {
      if (request.provider === null) return []
      const terminology = getChangeRequestTerminology(request.provider)
      return [[terminology.singular, terminology] as const]
    }),
  )
  const [only] = words.values()
  return words.size === 1 && only !== undefined ? only : NEUTRAL_TERMINOLOGY
}

/** Shows the request in the inspector; false when this window has none to show it in. */
type InspectorOpener = (url: string) => boolean

function useInspectorOpener(
  sessionId: SessionId,
  projectPath: string | null,
  openInInspector: InspectorOpener,
) {
  const showToast = useUIStore((state) => state.showToast)
  return useChangeRequestOpener({
    sessionId,
    projectPath,
    enabled: true,
    onOpenInspector: (url) => {
      // The inspector belongs to the Session's chat; a window without one opens the site.
      if (openInInspector(url)) return
      void openWorkspaceWebLink(sessionId, url).catch((cause: unknown) => {
        showToast(ipcFailureMessage(cause, 'Could not open this request.'), 'error')
      })
    },
  })
}

function SessionLinkedItems({
  sessionId,
  projectPath,
  openInInspector,
}: {
  readonly sessionId: SessionId
  readonly projectPath: string | null
  readonly openInInspector: InspectorOpener
}) {
  const { requests, loaded, error } = useSessionLinkedChangeRequests(sessionId)
  const linkedIssues = useSessionLinkedIssues(sessionId)
  const queryClient = useQueryClient()
  const opener = useInspectorOpener(sessionId, projectPath, openInInspector)
  const terminology = terminologyOf(requests)
  // A row that unlinks leaves; focus moves to the first row left, or the field to link another.
  const focus = useFocusHandoff<HTMLDivElement>({
    target: '[data-linked-change-request-open], [data-linked-issue-open]',
    fallback: (container) => container.querySelector<HTMLElement>('button'),
  })
  const heading = `${terminology.plural.charAt(0).toUpperCase()}${terminology.plural.slice(1)}`
  return (
    <div ref={focus} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-3">
      <section aria-label={heading} className="flex flex-col gap-2">
        <h3 className="flex items-center justify-between gap-2 px-1 text-xs font-medium text-text-tertiary">
          <span>{heading}</span>
          {loaded ? <span>{requests.length}</span> : null}
        </h3>
        {!loaded && error === null ? (
          <div aria-busy="true" aria-label={`Loading ${terminology.plural}`} className="space-y-2">
            {PLACEHOLDER_ROWS.map((row) => (
              <div
                key={row}
                className="h-16 animate-pulse rounded-lg border border-border bg-bg-hover"
              />
            ))}
          </div>
        ) : null}
        {error === null ? null : (
          <div role="alert" className="flex flex-col items-start gap-2 px-1 py-2">
            <p className="text-sm break-words text-error-text">{error}</p>
            <Button
              variant="secondary"
              size="xs"
              onClick={() =>
                void queryClient.invalidateQueries({
                  queryKey: sessionLinkedChangeRequestsQueryOptions(sessionId).queryKey,
                })
              }
            >
              Try again
            </Button>
          </div>
        )}
        {loaded && requests.length === 0 ? (
          <PanelMessage>
            Nothing is linked yet. The {terminology.singular} of this session&apos;s branch links
            itself once it exists, and you can paste another one&apos;s address below.
          </PanelMessage>
        ) : null}
        <div className="flex flex-col gap-2">
          {requests.length > 0 ? (
            <ul className="flex flex-col gap-2">
              {requests.map((request) => (
                <li key={request.key}>
                  <LinkedChangeRequestRow
                    request={request}
                    sessionId={sessionId}
                    opener={opener}
                    layout="roomy"
                  />
                </li>
              ))}
            </ul>
          ) : null}
          {loaded ? (
            <LinkChangeRequestControl sessionId={sessionId} noun={terminology.singular} />
          ) : null}
        </div>
      </section>
      <section aria-label="Issues" className="mt-5 flex flex-col gap-2">
        <h3 className="flex items-center justify-between gap-2 px-1 text-xs font-medium text-text-tertiary">
          <span>Issues</span>
          {linkedIssues.loaded ? <span>{linkedIssues.issues.length}</span> : null}
        </h3>
        {linkedIssues.error === null ? null : (
          <p role="alert" className="px-1 py-1 text-sm break-words text-error-text">
            {linkedIssues.error}
          </p>
        )}
        {linkedIssues.loaded && linkedIssues.issues.length === 0 ? (
          <PanelMessage>
            No issues linked yet. Paste an issue address below or mention one with # in the
            composer.
          </PanelMessage>
        ) : null}
        {linkedIssues.issues.length > 0 ? (
          <ul className="flex flex-col gap-2">
            {linkedIssues.issues.map((issue) => (
              <li key={issue.key}>
                <LinkedIssueRow issue={issue} sessionId={sessionId} layout="roomy" />
              </li>
            ))}
          </ul>
        ) : null}
        {linkedIssues.loaded ? <LinkIssueControl sessionId={sessionId} /> : null}
      </section>
    </div>
  )
}

/**
 * The Linked items surface of the Right panel: every Linked change request of the open Session
 * in full rows, with the field to link another. Its own chunk, loaded when the panel opens. The
 * shell gives it the Session and the way to the inspector, so the chunk does not import the Right
 * panel controller or the chat route.
 */
export function LinkedItemsPanel({
  session,
  openInInspector,
}: {
  /** Null for a new chat, which has nothing to link until its first message. */
  readonly session: LinkedItemsSession | null
  readonly openInInspector: InspectorOpener
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-bg">
      {session === null ? (
        <p className="px-4 py-3 text-sm text-text-tertiary">{RIGHT_PANEL_NEEDS_FIRST_MESSAGE}</p>
      ) : (
        <SessionLinkedItems
          key={session.id}
          sessionId={session.id}
          projectPath={session.projectPath ?? null}
          openInInspector={openInInspector}
        />
      )}
    </div>
  )
}
