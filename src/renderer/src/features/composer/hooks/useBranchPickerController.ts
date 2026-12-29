import { matchBy } from '@openwaggle/ts-match'
import type { GitBranchMutationResult } from '@shared/types/git'
import { useComposerActionStore } from '@/features/composer/state/composer-action-store'
import { useComposerStore } from '@/features/composer/state/composer-store'
import { useGit } from '@/features/git/hooks'
import { runBranchMutation } from '@/features/git/lib'
import { useProject } from '@/features/sessions/hooks'

const NO_PROJECT_RESULT: GitBranchMutationResult = {
  ok: false,
  code: 'unknown',
  message: 'No project selected.',
}

interface UseBranchPickerControllerInput {
  readonly onToast?: (message: string) => void
}

export function useBranchPickerController({ onToast }: UseBranchPickerControllerInput) {
  const { projectPath } = useProject()
  const git = useGit()
  const branchMenuOpen = useComposerStore((s) => s.branchMenuOpen)
  const openMenu = useComposerStore((s) => s.openMenu)
  const branchQuery = useComposerActionStore((s) => s.branchQuery)
  const setBranchQuery = useComposerActionStore((s) => s.setBranchQuery)
  const branchesMatchProject =
    git.repositoryPath !== null && git.branchesRepositoryPath === git.repositoryPath
  const currentBranch =
    git.status?.branch ?? (branchesMatchProject ? (git.branches?.currentBranch ?? null) : null)
  const allBranches = branchesMatchProject ? (git.branches?.branches ?? []) : []
  const branches = filterBranches(allBranches, branchQuery)

  async function checkoutBranch(name: string) {
    // Checkout runs in the tree this session uses; the branch list belongs to the repo.
    const workingPath = git.workingPath
    const repositoryPath = git.repositoryPath
    await matchBy
      .promise(
        runBranchMutation(
          () =>
            workingPath && repositoryPath
              ? git.checkoutBranch(workingPath, repositoryPath, { name })
              : Promise.resolve(NO_PROJECT_RESULT),
          onToast,
        ),
        'ok',
      )
      .with(true, () => {
        setBranchQuery('')
        openMenu(null)
      })
      .with(false, () => undefined)
      .exhaustive()
  }

  return {
    projectPath,
    branchMenuOpen,
    branchQuery,
    currentBranch,
    isBranchActionRunning: git.isBranchActionRunning,
    allBranches,
    filteredBranches: branches.filteredBranches,
    localBranches: branches.localBranches,
    remoteBranches: branches.remoteBranches,
    openMenu,
    setBranchQuery,
    checkoutBranch,
  }
}

function filterBranches<
  TBranch extends {
    readonly name: string
    readonly localName: string
    readonly isRemote: boolean
  },
>(branches: readonly TBranch[], query: string) {
  const trimmed = query.trim()
  const normalizedQuery = trimmed.toLowerCase()
  const includeDuplicateRemotes = trimmed.includes('/')
  const localNames = includeDuplicateRemotes
    ? null
    : new Set(branches.filter((branch) => !branch.isRemote).map((branch) => branch.name))
  const visibleBranches = localNames
    ? branches.filter((branch) => !branch.isRemote || !localNames.has(branch.localName))
    : branches
  const filteredBranches = normalizedQuery
    ? visibleBranches.filter((branch) => branch.name.toLowerCase().includes(normalizedQuery))
    : visibleBranches

  return {
    filteredBranches,
    localBranches: filteredBranches.filter((branch) => !branch.isRemote),
    remoteBranches: filteredBranches.filter((branch) => branch.isRemote),
  }
}
