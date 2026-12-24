import {
  authorizationScopeKeyId,
  type ListedAuthorizationGrant,
} from '@shared/types/agent-authorization-grants'
import { authorizationCapabilityLabel } from '@shared/types/agent-authorization-labels'
import { pullRequestResourceLabel } from '@shared/types/pull-request-authorization'
import { useEffect, useState } from 'react'
import { api } from '@/shared/lib/ipc'
import { createRendererLogger } from '@/shared/lib/logger'
import { Button } from '@/shared/ui/Button'

const logger = createRendererLogger('agent-access-grants')

/** A finished read of a project's grants, for the request it answered. */
interface AuthorizationGrantsRead {
  readonly request: string
  readonly grants: readonly ListedAuthorizationGrant[]
  readonly machineUnreadable: boolean
  readonly error: boolean
}

const NO_GRANTS: readonly ListedAuthorizationGrant[] = []

/** With no project open the Host lists only this machine's approvals, which belong to none. */
function useProjectAuthorizationGrants(projectPath: string) {
  const [read, setRead] = useState<AuthorizationGrantsRead | null>(null)
  const [retryRevision, setRetryRevision] = useState(0)
  const request = `${projectPath}\u0000${String(retryRevision)}`

  useEffect(() => {
    // Cancellation matters more here than on a normal read: every row offers Revoke bound to the
    // *current* project, so painting a slower response for a previous project would invite revoking
    // a grant that is listed but belongs somewhere else.
    let cancelled = false
    api
      .listAuthorizationGrants(projectPath)
      .then((list) => {
        if (cancelled) return
        setRead({
          request,
          grants: list.grants,
          machineUnreadable: list.machineUnreadable === true,
          error: false,
        })
      })
      .catch((err: unknown) => {
        if (cancelled) return
        logger.warn('Failed to load authorization grants', {
          error: String(err),
          attempt: retryRevision + 1,
        })
        setRead({ request, grants: NO_GRANTS, machineUnreadable: false, error: true })
      })

    return () => {
      cancelled = true
    }
  }, [projectPath, request, retryRevision])

  // Only the read for the project and attempt on screen counts; until it arrives it is loading.
  const current = read?.request === request ? read : null
  return {
    grants: current?.grants ?? NO_GRANTS,
    machineUnreadable: current?.machineUnreadable ?? false,
    loading: current === null,
    error: current?.error ?? false,
    reload: () => setRetryRevision((revision) => revision + 1),
  }
}

function grantDescription(grant: ListedAuthorizationGrant) {
  const pullRequest = pullRequestResourceLabel(grant, true)
  if (pullRequest !== null) return pullRequest
  const capability = authorizationCapabilityLabel(grant)
  return grant.resource ? `${capability} · ${grant.resource}` : capability
}

/** Kept on this machine only, not in the project's settings file. */
function onThisMachine(grant: ListedAuthorizationGrant) {
  return grant.place === 'machine'
}

function AuthorizationGrantRow({
  grant,
  projectPath,
  onRevoked,
}: {
  readonly grant: ListedAuthorizationGrant
  readonly projectPath: string
  readonly onRevoked: () => void
}) {
  const [revoking, setRevoking] = useState(false)
  const [error, setError] = useState<string | null>(null)

  function handleRevoke() {
    if (revoking) return

    setError(null)
    setRevoking(true)
    api
      .revokeAuthorization(projectPath, {
        requester: grant.requester,
        requesterId: grant.requesterId,
        capability: grant.capability,
        ...(grant.resource === undefined ? {} : { resource: grant.resource }),
      })
      .then(onRevoked)
      .catch((err: unknown) => {
        logger.warn('Failed to revoke authorization grant', { error: String(err) })
        // Revoking is a security action, and a silent failure looks exactly like a click that did
        // not register: the row stays, so the natural assumption is that it worked.
        setError('Could not revoke this approval. It is still in effect.')
      })
      .finally(() => {
        setRevoking(false)
      })
  }

  return (
    <div className="flex min-h-14 flex-col gap-1 border-b border-border px-5 py-3 last:border-b-0">
      <div className="flex items-center justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate text-xs font-medium text-text-primary">
              {grant.requester}
            </span>
            {onThisMachine(grant) ? (
              <span className="shrink-0 rounded-md border border-border-light bg-bg px-1.5 text-xs text-text-tertiary">
                This machine
              </span>
            ) : null}
          </span>
          <span className="truncate text-xs text-text-tertiary">{grantDescription(grant)}</span>
        </div>
        <Button
          aria-label={`Revoke ${grantDescription(grant)} for ${grant.requester}`}
          disabled={revoking}
          onClick={handleRevoke}
          size="sm"
          variant="secondary"
        >
          Revoke
        </Button>
      </div>
      {error ? (
        <p className="text-xs text-error-text" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  )
}

function emptyMessage(projectOpen: boolean) {
  return projectOpen
    ? 'This project has no saved approvals. Approvals you keep will appear here.'
    : 'This machine keeps no approvals. Open a project to see what it has approved.'
}

/** The list once read: the rows, or why there are none, and this machine's approvals' state. */
function AuthorizationGrantRows({
  grants,
  machineUnreadable,
  listedFor,
  onRevoked,
}: {
  readonly grants: readonly ListedAuthorizationGrant[]
  readonly machineUnreadable: boolean
  readonly listedFor: string
  readonly onRevoked: () => void
}) {
  // With no project open, this machine's approvals are all the list holds, so the notice says it.
  const empty = grants.length === 0 && (listedFor !== '' || !machineUnreadable)
  return (
    <>
      {empty ? (
        <p className="px-5 py-3 text-xs text-text-tertiary">{emptyMessage(listedFor !== '')}</p>
      ) : null}
      {grants.map((grant) => (
        <AuthorizationGrantRow
          grant={grant}
          key={`${onThisMachine(grant) ? 'machine' : 'project'}:${authorizationScopeKeyId(grant)}`}
          onRevoked={onRevoked}
          projectPath={listedFor}
        />
      ))}
      {machineUnreadable ? (
        <p className="px-5 py-3 text-xs text-error-text" role="alert">
          The approvals kept on this machine could not be read, so they are not listed and none of
          them applies.
        </p>
      ) : null}
    </>
  )
}

export function AuthorizationGrantsCard({ projectPath }: { readonly projectPath: string | null }) {
  // Revoke and the list both take '' for "no project": this machine's approvals only.
  const listedFor = projectPath ?? ''
  const { grants, machineUnreadable, loading, error, reload } =
    useProjectAuthorizationGrants(listedFor)

  return (
    <div className="space-y-2">
      <div className="flex flex-col gap-0.5">
        <span className="text-xs font-medium text-text-primary">Saved approvals</span>
        <span className="text-xs text-text-tertiary">
          Revoking stops future use. It does not recall work already done.
        </span>
      </div>

      <div className="overflow-hidden rounded-lg border border-border bg-bg-card">
        {error ? (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 px-5 py-3 text-xs text-error-text"
          >
            <span>Could not load saved approvals. Existing approvals may still be in effect.</span>
            <Button size="xs" variant="secondary" onClick={reload}>
              Retry loading approvals
            </Button>
          </div>
        ) : loading ? (
          <p className="px-5 py-3 text-xs text-text-tertiary">Loading saved approvals…</p>
        ) : (
          <AuthorizationGrantRows
            grants={grants}
            listedFor={listedFor}
            machineUnreadable={machineUnreadable}
            onRevoked={reload}
          />
        )}
      </div>
      {listedFor === '' && grants.length > 0 ? (
        <p className="text-xs text-text-tertiary">Open a project to see its own approvals.</p>
      ) : null}
    </div>
  )
}
