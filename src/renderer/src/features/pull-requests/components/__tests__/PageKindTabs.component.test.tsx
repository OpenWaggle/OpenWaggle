import { detectPlatform } from '@tanstack/react-hotkeys'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PageKind } from '../../state/page-kind-store'
import { PageKindTabs } from '../PageKindTabs'

/* The page's two tabs as the bar draws them: their figures, chords, short names and new-activity dot. */

const reads = vi.hoisted(() => {
  const state: {
    reviews: number
    issues: number
    listeners: Set<() => void>
  } = { reviews: 3, issues: 2, listeners: new Set() }
  return state
})

function subscribe(listener: () => void) {
  reads.listeners.add(listener)
  return () => reads.listeners.delete(listener)
}

/** Sets the figures the tabs read and draws them again, as a read that finished does. */
function setReads(next: { reviews?: number; issues?: number }) {
  reads.reviews = next.reviews ?? reads.reviews
  reads.issues = next.issues ?? reads.issues
  act(() => {
    for (const listener of reads.listeners) listener()
  })
}

vi.mock('@/queries/change-request-page', async () => {
  const { useSyncExternalStore } = await import('react')
  return {
    useChangeRequestFigure: () => {
      const count = useSyncExternalStore(subscribe, () => reads.reviews)
      return { figure: { count, capped: false, hosts: ['github.com'] } }
    },
  }
})
vi.mock('@/queries/issue-page', async () => {
  const { useSyncExternalStore } = await import('react')
  return {
    useAssignedIssuesFigure: () => {
      const count = useSyncExternalStore(subscribe, () => reads.issues)
      return { count, capped: false }
    },
  }
})

function Tabs() {
  const [kind, setKind] = useState<PageKind>('pull-requests')
  return <PageKindTabs kind={kind} idPrefix="t" onSelect={setKind} />
}

const tab = (name: RegExp) => screen.getByRole('tab', { name })
const dot = (name: RegExp) => tab(name).querySelector('[title="New activity since you looked"]')

beforeEach(() => {
  reads.listeners.clear()
  reads.reviews = 3
  reads.issues = 2
})

describe('the tabs in the bar', () => {
  it('draws the chord that reaches a tab beside its name, where the bar has room', () => {
    render(<Tabs />)

    const mac = detectPlatform() === 'mac'
    const chord = (name: RegExp) => tab(name).querySelector('kbd')
    expect(chord(/^Pull requests/)).toHaveTextContent(mac ? '⌘⇧[' : 'Ctrl + Shift + [')
    expect(chord(/^Issues/)).toHaveTextContent(mac ? '⌘⇧]' : 'Ctrl + Shift + ]')
    // Only a bar 44rem wide shows it, and it is not part of the tab's name.
    expect(chord(/^Issues/)).toHaveClass('hidden', '@min-[44rem]/page-bar:inline')
    expect(chord(/^Issues/)).toHaveAttribute('aria-hidden', 'true')
  })

  it('gives each tab a short name, and no icon, for a window as narrow as the sidebar’s sheet', () => {
    render(<Tabs />)

    const [full, short] = tab(/^Pull requests/).querySelectorAll('span[aria-hidden="true"]')
    expect(tab(/^Pull requests/).querySelector('svg')).toHaveClass('max-md:hidden')
    expect(full).toHaveClass('max-md:hidden')
    expect(short).toHaveTextContent('PRs')
    expect(short).toHaveClass('hidden', 'max-md:inline')
  })

  it('marks the tab that holds more than when the person last looked at it', () => {
    render(<Tabs />)
    expect(dot(/^Issues/)).toBeNull()

    // A read that finds more on the tab they are not on.
    setReads({ issues: 3 })
    expect(dot(/^Issues/)).not.toBeNull()
    expect(tab(/^Issues/)).toHaveAccessibleName(
      'Issues, 3 assigned to you, new activity since you looked',
    )
    // The tab they are on never has it.
    expect(dot(/^Pull requests/)).toBeNull()

    // Looking at the tab clears it.
    fireEvent.click(tab(/^Issues/))
    expect(dot(/^Issues/)).toBeNull()
  })

  it('does not mark a tab for a number that fell, and marks what comes after the fall', () => {
    render(<Tabs />)

    setReads({ issues: 1 })
    expect(dot(/^Issues/)).toBeNull()
    setReads({ issues: 2 })
    expect(dot(/^Issues/)).not.toBeNull()
  })
})
