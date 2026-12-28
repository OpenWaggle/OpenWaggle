import {
  type ArchivedItem,
  type ArchivedItemRef,
  archivedItemKey,
} from '@shared/types/archived-items'
import { useLeavingRowFocus } from '@/shared/hooks/useLeavingRowFocus'
import { Button } from '@/shared/ui/Button'
import { useArchivedItemActions } from '../../hooks/useArchivedItemActions'
import { type ArchivedItemsList, useArchivedItemsList } from '../../hooks/useArchivedItemsList'
import {
  type ArchivedItemsSelection,
  useArchivedItemsSelection,
} from '../../hooks/useArchivedItemsSelection'
import { hasArchivedFacetFilter, isSearching } from '../../lib/archived-items-view'
import { SettingsSectionContainer } from '../SettingsSectionContainer'
import { ArchivedEmptyState } from './ArchivedEmptyState'
import { ArchivedErrorAlert } from './ArchivedErrorAlert'
import { ArchivedDeleteDialog } from './archived/ArchivedDeleteDialog'
import { ArchivedResults } from './archived/ArchivedResults'
import { ArchivedSelectionBar } from './archived/ArchivedSelectionBar'
import { ArchivedToolbar } from './archived/ArchivedToolbar'

/** The page's heading, where focus goes when the last row, or the selection bar, leaves. */
const HEADING_SELECTOR = '[data-archived-heading]'

function describeQueryError(error: Error | null) {
  if (!error) return null
  return error.message.trim() || 'Failed to load archived items.'
}

/** Whether the one session among `refs` is a loaded Chat: a session with no project (ADR 0076). */
function onlySessionIsChat(refs: readonly ArchivedItemRef[], items: readonly ArchivedItem[]) {
  const sessions = refs.filter((ref) => ref.kind === 'session')
  const [only] = sessions
  if (sessions.length !== 1 || !only) return false
  const key = archivedItemKey(only)
  return items.some((item) => archivedItemKey(item.ref) === key && item.projectPath === null)
}

function NoMatches({ list }: { readonly list: ArchivedItemsList }) {
  return (
    <div className="flex flex-col items-center gap-2 py-16 text-center text-xs text-text-muted">
      <p>No archived items match.</p>
      {hasArchivedFacetFilter(list.view) ? (
        <Button type="button" variant="link" size="xs" onClick={list.resetFacets}>
          Clear filters
        </Button>
      ) : null}
    </div>
  )
}

/** The toolbar, the results (or why there are none), and the selection bar. */
function ArchivedBrowser({
  list,
  selection,
  actions,
}: {
  readonly list: ArchivedItemsList
  readonly selection: ArchivedItemsSelection
  readonly actions: ReturnType<typeof useArchivedItemActions>
}) {
  const queryError = describeQueryError(list.error)
  const showLoading = list.isPending && !queryError
  const showNoMatches = !list.isPending && !queryError && list.items.length === 0

  return (
    <>
      <ArchivedToolbar list={list} />
      {actions.actionError ? <ArchivedErrorAlert message={actions.actionError} /> : null}
      {queryError ? <ArchivedErrorAlert message={queryError} subtle /> : null}
      {showLoading ? (
        <output className="flex justify-center py-20 text-xs text-text-muted">
          Loading archived items…
        </output>
      ) : null}
      {showNoMatches ? <NoMatches list={list} /> : null}
      {list.items.length > 0 ? (
        <ArchivedResults
          list={list}
          selection={selection}
          actions={{
            toggle: selection.toggle,
            restore: (item) => actions.restore([item.ref]),
            open: (item) => actions.open(item.ref),
            remove: (item) =>
              void actions.remove([item.ref], onlySessionIsChat([item.ref], list.items)),
          }}
        />
      ) : null}
      <ArchivedSelectionBar
        selection={selection}
        onRestore={() => actions.restore(selection.selected)}
        onDelete={() =>
          void actions.remove(selection.selected, onlySessionIsChat(selection.selected, list.items))
        }
      />
    </>
  )
}

/**
 * The Archived items page (CONTEXT.md): every archived session and branch in one list that the
 * search, the Archive facets, and the sort narrow, with bulk restore (and Undo) and delete.
 */
export function ArchivedSection() {
  const list = useArchivedItemsList()
  // Held here, not in the browser: restoring or deleting the last items shows the empty state at
  // the click, and the reason for any the Host kept, with their selection, must outlive it.
  const selection = useArchivedItemsSelection(list.items, list.scope)
  const actions = useArchivedItemActions(list, selection)
  const filtered = isSearching(list.view) || hasArchivedFacetFilter(list.view)
  const archiveIsEmpty =
    !list.isPending && !list.error && list.total === 0 && !filtered && !list.isPlaceholderData
  // A restore or delete takes its rows off the page at the click, and the focused control with them.
  const focus = useLeavingRowFocus<HTMLDivElement>({
    rows: '[data-qa="archived-item-row"]',
    fallback: (container) => container?.querySelector<HTMLElement>(HEADING_SELECTOR) ?? null,
  })

  return (
    <SettingsSectionContainer>
      <div className="space-y-4" {...focus}>
        <div>
          <h2
            data-archived-heading
            tabIndex={-1}
            className="text-base font-medium text-text-primary"
          >
            Archived sessions and branches
          </h2>
          <p className="mt-1 text-xs text-text-tertiary">
            Sessions and branches removed from normal navigation. Restore them to bring them back.
          </p>
        </div>
        {archiveIsEmpty ? (
          <>
            {actions.actionError ? <ArchivedErrorAlert message={actions.actionError} /> : null}
            <ArchivedEmptyState />
          </>
        ) : (
          <ArchivedBrowser list={list} selection={selection} actions={actions} />
        )}
        {actions.pendingDelete ? <ArchivedDeleteDialog pending={actions.pendingDelete} /> : null}
      </div>
    </SettingsSectionContainer>
  )
}
