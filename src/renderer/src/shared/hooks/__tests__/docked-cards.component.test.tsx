import { fireEvent, render, screen } from '@testing-library/react'
import { useRef, useState } from 'react'
import { describe, expect, it } from 'vitest'
import { Button } from '@/shared/ui/Button'
import { createDockedCards, type DockedCardRank, DockedCardsContext } from '../docked-cards'
import { ChatSurfaceSizeContext } from '../useChatSurfaceSize'
import { useDockedCardFold } from '../useDockedCardFold'

/*
 * In a 320 x 568 pop-out at 125% with touch, a request and the queue both opened left the request's
 * heading half hidden and Allow once a sliver above the composer. In a short chat one docked card
 * is open at a time.
 */
function Card({
  name,
  rank,
  arrivesOpen = false,
}: {
  readonly name: string
  readonly rank: DockedCardRank
  readonly arrivesOpen?: boolean
}) {
  const cardRef = useRef<HTMLDivElement>(null)
  const fold = useDockedCardFold(cardRef, null, rank, arrivesOpen)
  return (
    <div ref={cardRef} onFocus={fold.keepOpen}>
      {fold.folded ? (
        <Button onClick={fold.open}>{`Open ${name}`}</Button>
      ) : (
        <Button onClick={() => fold.fold()}>{`Hide ${name}`}</Button>
      )}
    </div>
  )
}

function Dock({
  short,
  requestFirst = false,
  arriving = false,
}: {
  readonly short: boolean
  readonly requestFirst?: boolean
  /** The request arrives opened, as a request and a question do. */
  readonly arriving?: boolean
}) {
  const [cards] = useState(createDockedCards)
  const queue = <Card key="queue" name="queue" rank="queue" />
  const request = <Card key="request" arrivesOpen={arriving} name="request" rank="request" />
  return (
    <ChatSurfaceSizeContext value={{ narrow: short, short }}>
      <DockedCardsContext value={cards}>
        {requestFirst ? [request, queue] : [queue, request]}
      </DockedCardsContext>
    </ChatSurfaceSizeContext>
  )
}

const open = (name: string) => fireEvent.click(screen.getByRole('button', { name: `Open ${name}` }))
const hide = (name: string) => fireEvent.click(screen.getByRole('button', { name: `Hide ${name}` }))
const shownOpen = () =>
  screen.queryAllByRole('button', { name: /^Hide / }).map((button) => button.textContent)

describe('the cards docked in a short chat', () => {
  it('fold to their lines when the user opens another, one open at a time', () => {
    render(<Dock short />)

    open('queue')
    expect(shownOpen()).toEqual(['Hide queue'])
    open('request')
    expect(shownOpen()).toEqual(['Hide request'])
    open('queue')

    expect(shownOpen()).toEqual(['Hide queue'])
  })

  it('show the request open, the queue as its line, where both were opened in a roomy chat', () => {
    const { rerender } = render(<Dock short={false} />)
    // Hidden and opened again, so each is open by the user's choice at any size.
    hide('queue')
    open('queue')
    hide('request')
    open('request')

    rerender(<Dock short />)

    expect(shownOpen()).toEqual(['Hide request'])
    expect(screen.getByRole('button', { name: 'Open queue' })).toBeInTheDocument()
  })

  it('show the request open whichever was docked first', () => {
    const { rerender } = render(<Dock requestFirst short={false} />)
    hide('queue')
    open('queue')
    hide('request')
    open('request')

    rerender(<Dock requestFirst short />)

    expect(shownOpen()).toEqual(['Hide request'])
  })

  it('show the queue open again once the request is folded', () => {
    const { rerender } = render(<Dock short={false} />)
    hide('queue')
    open('queue')
    hide('request')
    open('request')
    rerender(<Dock short />)

    hide('request')

    expect(shownOpen()).toEqual(['Hide queue'])
  })

  // The request was folded as the user's own Hide, which holds at any size.
  it('show a card folded by opening another open again once the chat grows', () => {
    const { rerender } = render(<Dock short />)
    open('request')
    open('queue')
    hide('queue')
    expect(shownOpen()).toEqual([])

    rerender(<Dock short={false} />)

    // The queue keeps the user's own Hide.
    expect(shownOpen()).toEqual(['Hide request'])
  })
})

// A request arrived in a short chat as its line, which the maintainer replaced: it arrives opened.
describe('a request arriving opened in a short chat', () => {
  it('shows open, the queue the user opened as its line', () => {
    render(<Dock arriving short />)

    expect(shownOpen()).toEqual(['Hide request'])
    open('queue')
    expect(shownOpen()).toEqual(['Hide queue'])
  })

  it('stays at its line once the queue folds it, until the user opens it or the chat grows', () => {
    const { rerender } = render(<Dock arriving short />)
    open('queue')
    hide('queue')

    expect(shownOpen()).toEqual([])
    rerender(<Dock arriving short={false} />)
    // The queue keeps the user's own Hide.
    expect(shownOpen()).toEqual(['Hide request'])
  })

  // Folded by the queue, then worked in while the chat was roomy, it folded away as the chat
  // turned short again.
  it('keeps open once the user works in it after the queue folded it', () => {
    const { rerender } = render(<Dock arriving short />)
    open('queue')
    rerender(<Dock arriving short={false} />)

    fireEvent.focus(screen.getByRole('button', { name: 'Hide request' }))
    rerender(<Dock arriving short />)

    expect(shownOpen()).toEqual(['Hide request'])
  })
})

describe('the cards docked in a roomy chat', () => {
  it('stay open together', () => {
    render(<Dock short={false} />)

    expect(shownOpen()).toEqual(['Hide queue', 'Hide request'])
  })
})
