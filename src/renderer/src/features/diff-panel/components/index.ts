// With the panel, not in hooks/index: that index is in the launch graph and the diff memory is not.
export { forgetDiffsOfTree } from '../hooks/diff-panel-diffs-state'
// The Code tab of a change request reads with the panel's view options, diff view and file tree.
// Only lazy chunks import this index, so these stay out of the launch graph.
export { useDiffViewOptions } from '../hooks/useDiffViewOptions'
export { useInlineChangeRequestThreads } from '../hooks/useInlineChangeRequestThreads'
export { hashPatch } from '../lib/code-view-items'
export {
  AUTO_COLLAPSE_FILE_THRESHOLD,
  isTestFilePath,
  isWhitespaceOnlyDiff,
} from '../lib/diff-filters'
export { changeRequestShortNoun, threadCountsByPath } from '../lib/inline-thread-helpers'
export {
  localViewedStatus,
  useLocalViewedFilesStore,
  viewedEntryKey,
} from '../state/viewed-files-store'
export {
  DiffCodeView,
  type DiffCodeViewRemoteReview,
  type DiffCodeViewReview,
} from './DiffCodeView'
export { DiffPanel } from './DiffPanel'
export { DiffViewToolbar } from './DiffViewToolbar'
export { FileTree } from './FileTree'
