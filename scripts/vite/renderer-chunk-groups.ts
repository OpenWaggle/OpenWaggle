import type { Rolldown } from 'vite'
import { FIRST_LOAD_SHARED_MODULES } from './first-load-shared-modules'

/**
 * The packages `first-load-shared` takes whole: the query and router runtimes, Zustand's middleware
 * and ts-match, which the first load shares with most lazy surfaces and which import no app code.
 * Rolldown chunks a module by the set of lazy chunks that import it, so a new lazy page that reads
 * a query or router hook split these into chunks of their own (the Pull requests page added four,
 * #702; deferred sidebar surfaces split the router hooks, #777). The router's query integration
 * comes with the query runtime: it reaches `dehydrateQuery` only on a server, a branch the minifier
 * drops within one chunk, while across chunks the export kept that function (about 430 bytes) in
 * the first load. In a group of their own beside this one they cost a request before chat ready and
 * about 650 bytes of imports and longer names.
 */
const FIRST_LOAD_PACKAGES =
  /node_modules[\\/](?:@openwaggle[\\/]ts-match[\\/]|@tanstack[\\/](?:react-query|query-core|react-router-ssr-query|router-ssr-query-core)[\\/]|effect[\\/]dist[\\/]|zustand[\\/]esm[\\/]middleware)/

/**
 * React's runtime packages (`react`, `react/jsx-runtime`, `react/compiler-runtime`, `react-dom`),
 * `zustand` core, and the initial `lucide-react` runtime + icons sit strictly below every app and
 * library chunk (`router-runtime`, `first-load-shared`), eliminating separate runtime/icon chunk
 * requests and collapsing hundreds of cross-chunk runtime and icon import statements with zero
 * risk of chunk cycles. Non-initial icons stay out because this group requires `tags: ['$initial']`.
 */
const REACT_RUNTIME_PACKAGES =
  /node_modules[\\/](?:react[\\/]|react-dom[\\/](?:index\.js|cjs[\\/]react-dom\.production\.js)|lucide-react[\\/]dist[\\/]esm[\\/]|zustand[\\/]esm[\\/](?:vanilla|react)\.mjs)/

/**
 * TanStack Router's shared hook & core runtime sits strictly between `react-runtime` and
 * `first-load-shared` (importing only `rolldown-runtime` and `react-runtime`). Without its own
 * group, each router hook shared with lazy surfaces (`useNavigate`, `useMatch`, `useRouterState`,
 * `useSearch`, `useParams`) splits into a separate 200-550 byte chunk.
 */
const ROUTER_RUNTIME_PACKAGES =
  /node_modules[\\/](?:@tanstack[\\/](?:react-router[\\/]dist[\\/]esm[\\/](?:matchContext|routerContext|useMatch|useNavigate|useParams|useRouter|useRouterState|useSearch|utils)\.js|router-core[\\/]dist[\\/]esm[\\/](?:invariant|load-client|new-process-route-tree|not-found|path|qss|redirect|rewrite|root|router|scroll-restoration|searchParams|sieve-cache|stores|utils)\.js|react-store[\\/]dist[\\/]useSelector\.js|history[\\/]dist[\\/]esm[\\/]index\.js)|use-sync-external-store[\\/])/

/**
 * The chunks that must sit in no chunk cycle, whatever reads what: the build fails when one does
 * (chunk-evaluation-order-plugin.ts).
 */
export const ACYCLIC_RENDERER_CHUNKS = ['react-runtime', 'router-runtime', 'first-load-shared']

/** The renderer's manual chunk groups (`output.codeSplitting.groups`). */
export const RENDERER_CHUNK_GROUPS: Rolldown.CodeSplittingGroup[] = [
  {
    name: 'react-runtime',
    test: REACT_RUNTIME_PACKAGES,
    tags: ['$initial'],
    includeDependenciesRecursively: false,
  },
  {
    name: 'router-runtime',
    test: ROUTER_RUNTIME_PACKAGES,
    tags: ['$initial'],
    includeDependenciesRecursively: false,
  },
  /**
   * Shared non-initial UI primitives, helpers, and icons already loaded by the chat surface and
   * reused across lazy modals and pages.
   */
  {
    name: 'chat-shared-ui',
    test: /(?:src[\\/]shared[\\/]utils[\\/]source-control-presentation\.ts$|src[\\/]renderer[\\/]src[\\/](?:shared[\\/]hooks[\\/]useRefreshFeedback\.ts$|shared[\\/]ui[\\/](?:ModalDialog|Textarea|ToggleSwitch)\.tsx$|shared[\\/]lib[\\/]terminal-shell\.ts$|features[\\/]session-summary[\\/]model[\\/]session-summary-layout\.ts$)|node_modules[\\/]lucide-react[\\/]dist[\\/]esm[\\/]icons[\\/](?:arrow-right|circle-exclamation-point|circle-slash|file-spreadsheet|file-text|folder|folder-git-2|globe|heart-pulse|link-horizontal|mail|minus|radio|rotate-cw|send|shield-check|square-arrow-up-right-exit|square-pen|upload|user)\.mjs$)/,
    includeDependenciesRecursively: false,
  },
  /**
   * Small non-initial UI primitives, helpers, and icons shared across secondary pages and dialogs
   * (Settings, Onboarding, Hive, Pull Requests, Issues) without touching the initial or chat
   * bundles.
   */
  {
    name: 'lazy-shared-ui',
    test: /(?:src[\\/]shared[\\/]utils[\\/](?:change-request|issue)-url\.ts$|src[\\/]renderer[\\/]src[\\/](?:shared[\\/]ui[\\/](?:CopyButton|SegmentedRadioGroup)\.tsx$|queries[\\/](?:linked-change-request-keys|session-saved-notes|shared-query-subscription)\.ts$|features[\\/]scheduled-tasks[\\/]lib[\\/]schedule-presets\.ts$)|node_modules[\\/]lucide-react[\\/]dist[\\/]esm[\\/]icons[\\/](?:lock|message-square-plus|plug-zap|star)\.mjs$)/,
    includeDependenciesRecursively: false,
  },
  /**
   * Non-initial change-request and issue query/UI helpers shared between the Pull Requests page,
   * the Issues page, and the change-request detail/inspector surfaces (never loaded by the chat
   * surface).
   */
  {
    name: 'change-request-shared',
    test: /(?:src[\\/]renderer[\\/]src[\\/](?:shared[\\/]hooks[\\/]useNearViewport\.ts$|shared[\\/]ui[\\/]SidebarPageHeaderActions\.tsx$|shared[\\/]lib[\\/]composer-keys\.ts$|queries[\\/]change-request-(?:check-reruns|figure-counts|linked-sessions|page|page-events|page-keys|page-sections|page-writes|read-rounds|reads|refresh)\.ts$|features[\\/]change-request-inspector[\\/](?:model[\\/](?:change-request-check-groups|change-request-merge-blockers|change-request-time|head-branch|merge-method-labels)\.ts$|components[\\/](?:ChangeRequestCheckRerun|ChangeRequestCheckRow|ChangeRequestReadFailure|change-request-write-parts|inspector-links)\.tsx$))|node_modules[\\/]lucide-react[\\/]dist[\\/]esm[\\/]icons[\\/](?:bookmark-plus|bookmark|face-slightly-smiling-plus|funnel|panel-left-close|panel-left-open|search-x)\.mjs$)/,
    includeDependenciesRecursively: false,
  },
  /**
   * The sidebar's startup modules in one chunk, with the page frame and the small modules the
   * sidebar shares with the lazy Sidebar pages and the palette: the page list and icons, and the
   * Usage & Cost query and format behind today's spend (ADR 0093), and the Pull requests figure's
   * loader, the page header's slot and the pages' link parameters. Each of those shared modules
   * was otherwise a chunk of its own, and the frame sat in the entry file. The Pull requests
   * modules import only React and, on use, the figure's own chunk, so they bring no chunk under
   * the group.
   */
  {
    name: 'sidebar',
    test: /src[\\/]renderer[\\/]src[\\/](?:features[\\/]sidebar[\\/]|features[\\/]session-summary[\\/]lib[\\/]load-session-summary-components\.ts|shared[\\/]lib[\\/]sidebar-page|queries[\\/]usage-cost\.ts|features[\\/]usage-cost[\\/](?:lib[\\/]usage-cost-format|hooks[\\/]use-today-spend)\.ts|features[\\/]pull-requests[\\/](?:index\.ts|pull-requests-loaders\.tsx)|routes[\\/]-sidebar-page-route-(?:surface\.tsx|search\.ts)|shell[\\/]SidebarPageFrame\.tsx|shared[\\/]ui[\\/]SidebarPageHeaderSlot\.tsx)/,
    tags: ['$initial'],
    includeDependenciesRecursively: false,
  },
  /**
   * Non-initial sidebar surfaces (loaded lazily on interaction or when change requests/branches/
   * updates appear) share one chunk in production so direct per-file `lazy(() => import(...))`
   * calls stay fast in Vitest without splitting the production build into ten tiny chunks.
   */
  {
    name: 'sidebar-deferred',
    test: /src[\\/]renderer[\\/]src[\\/]features[\\/]sidebar[\\/](?:components[\\/](?:MoveChatToProjectDialog|NewSessionModal|NewSessionModalList|NewSessionProjectRow|RowMenuDialogPortal|SessionDeleteDialog|SessionQueenWorkersDrawer|SessionRowHoverInspector|SessionRowInspectCard|SidebarAutoArchiveMergedRunner|SidebarBranchRows|SidebarDisplayPopover|SidebarMobileSheetEffects|SidebarParallelWaggleGroup|SidebarProjectActionsMenu|SidebarProjectMergedStrip|SidebarRestoreHandle|SidebarUpdateChip|open-session-hive-panel|sidebar-session-delete-confirm)\.tsx?$|hooks[\\/](?:open-project-in-draft|remote-sidebar-session-query|session-mutation-concurrency|sidebar-action-utils|sidebar-branch-switch|sidebar-kept-chat-folders|sidebar-merged-archive|sidebar-project-actions|sidebar-project-archive|sidebar-project-removal-sessions|sidebar-project-session-deletion|sidebar-session-clone|useAutoArchiveMergedSessions|useLeftSidebarRestoreDrag|useNewSessionModalActions)\.ts$|lib[\\/](?:new-session-projects|sidebar-merged-cleanup)\.ts$)/,
    includeDependenciesRecursively: false,
  },
  /**
   * Small modules the first load shares with lazy chunks, each of which was a chunk of its own
   * (named by the set of lazy chunks that import it): about 500 bytes of import and export glue
   * and a request before a chat is ready, for a module of 50 to 1,200 bytes. `index.html` loads
   * them all anyway. Only first-load modules are caught (`$initial`), and only by name: a module
   * a lazy surface alone uses stays with it. The packages of `FIRST_LOAD_PACKAGES` join them
   * whole.
   */
  {
    name: 'first-load-shared',
    test: (id) =>
      FIRST_LOAD_PACKAGES.test(id) ||
      FIRST_LOAD_SHARED_MODULES.some((module) => id.replaceAll('\\', '/').endsWith(module)),
    tags: ['$initial'],
    includeDependenciesRecursively: false,
  },
]
