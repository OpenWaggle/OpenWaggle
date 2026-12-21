import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { usePreferencesStore } from '@/features/settings/state'
import { useUIStore } from '@/shell/ui-store'
import { GitHubStarPromptCard } from '../components/GitHubStarPromptCard'
import { GITHUB_STAR_PROMPT_URL } from '../lib/github-star-prompt-rules'

const mocks = vi.hoisted(() => ({
  checkGithubStar: vi.fn(async () => ({ starred: false })),
  starOpenWaggleRepo: vi.fn(async () => ({ starred: true })),
  updateSettings: vi.fn(async () => ({ ok: true as const })),
  openExternal: vi.fn(async () => undefined),
  celebrateStar: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', () => ({
  api: {
    checkGithubStar: mocks.checkGithubStar,
    starOpenWaggleRepo: mocks.starOpenWaggleRepo,
    updateSettings: mocks.updateSettings,
    openExternal: mocks.openExternal,
  },
}))

vi.mock('../lib/celebrate-confetti', () => ({
  celebrateStar: mocks.celebrateStar,
}))

beforeEach(() => {
  window.localStorage.clear()
  mocks.checkGithubStar.mockReset().mockResolvedValue({ starred: false })
  mocks.starOpenWaggleRepo.mockReset().mockResolvedValue({ starred: true })
  mocks.updateSettings.mockReset().mockResolvedValue({ ok: true as const })
  mocks.openExternal.mockReset().mockResolvedValue(undefined)
  mocks.celebrateStar.mockReset()
  usePreferencesStore.setState({
    settings: { ...DEFAULT_SETTINGS, githubStarPromptDismissed: false },
    isLoaded: true,
    loadError: null,
  })
  useUIStore.getState().setGitHubStarPromptPhase('prompt')
})

afterEach(() => {
  cleanup()
  useUIStore.getState().setGitHubStarPromptPhase('hidden')
})

describe('GitHubStarPromptCard', () => {
  it('renders the prompt copy and dismisses from Dismiss, corner close, or Escape', () => {
    const { rerender } = render(<GitHubStarPromptCard />)
    expect(screen.getByText('Enjoying OpenWaggle?')).toBeInTheDocument()
    expect(screen.getByText('Give us a star on GitHub to let us know!')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByText('Enjoying OpenWaggle?')).not.toBeInTheDocument()

    useUIStore.getState().setGitHubStarPromptPhase('prompt')
    rerender(<GitHubStarPromptCard />)
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss notification' }))
    expect(screen.queryByText('Enjoying OpenWaggle?')).not.toBeInTheDocument()

    useUIStore.getState().setGitHubStarPromptPhase('prompt')
    rerender(<GitHubStarPromptCard />)
    const card = screen.getByRole('region', { name: 'Star OpenWaggle on GitHub' })
    fireEvent.keyDown(card, { key: 'Escape' })
    expect(screen.queryByText('Enjoying OpenWaggle?')).not.toBeInTheDocument()
  })

  it('shows Starring… while starring, then thanks the user and fires confetti', async () => {
    const pendingStar = Promise.withResolvers<{ starred: boolean }>()
    mocks.starOpenWaggleRepo.mockImplementation(() => pendingStar.promise)

    render(<GitHubStarPromptCard />)
    fireEvent.click(screen.getByRole('button', { name: 'Star on GitHub' }))

    const starringButton = screen.getByRole('button', { name: 'Starring…' })
    expect(starringButton).toBeDisabled()

    pendingStar.resolve({ starred: true })
    expect(await screen.findByText('Thanks for the star!')).toBeInTheDocument()
    expect(screen.getByText('It really helps OpenWaggle grow.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Dismiss' })).not.toBeInTheDocument()
    await waitFor(() => expect(mocks.celebrateStar).toHaveBeenCalledOnce())
  })

  it('opens the GitHub repository externally when starring in place fails', async () => {
    mocks.starOpenWaggleRepo.mockResolvedValue({ starred: false })

    render(<GitHubStarPromptCard />)
    fireEvent.click(screen.getByRole('button', { name: 'Star on GitHub' }))

    await waitFor(() => {
      expect(mocks.openExternal).toHaveBeenCalledExactlyOnceWith(GITHUB_STAR_PROMPT_URL)
    })
    expect(screen.queryByText('Enjoying OpenWaggle?')).not.toBeInTheDocument()
    expect(mocks.celebrateStar).not.toHaveBeenCalled()
  })
})
