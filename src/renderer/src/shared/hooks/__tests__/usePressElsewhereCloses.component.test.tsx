import { fireEvent } from '@testing-library/react'
import { useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { usePressElsewhereCloses } from '../usePressElsewhereCloses'

/*
 * The `@` list and the slash menu show when their suggestions arrive, a render nothing pressed
 * for. A press as soon as one shows must close it: under load the component tier pressed in the
 * editor before React ran the list's passive effects, and the list stayed open.
 */

const ACT_ENVIRONMENT = 'IS_REACT_ACT_ENVIRONMENT'
const actEnvironment: unknown = Reflect.get(globalThis, ACT_ENVIRONMENT)

afterEach(() => {
  Reflect.set(globalThis, ACT_ENVIRONMENT, actEnvironment)
  document.body.replaceChildren()
})

function List({ onClose }: { readonly onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  usePressElsewhereCloses(ref, onClose)
  return <div ref={ref} data-list="" />
}

it('closes on a press as soon as the list shows', async () => {
  const onClose = vi.fn()
  const container = document.body.appendChild(document.createElement('div'))
  const editor = document.body.appendChild(document.createElement('div'))
  // Rendered as the app renders it, outside `act`: React runs passive effects in a task of its own.
  Reflect.set(globalThis, ACT_ENVIRONMENT, false)
  const root = createRoot(container)
  const pressed = new Promise<void>((resolve) => {
    const observer = new MutationObserver(() => {
      if (container.querySelector('[data-list]') === null) return
      observer.disconnect()
      // Pressed right after the list's commit, before React's next task.
      fireEvent.mouseDown(editor)
      resolve()
    })
    observer.observe(container, { childList: true, subtree: true })
  })

  root.render(<List onClose={onClose} />)
  await pressed

  expect(onClose).toHaveBeenCalledOnce()
  root.unmount()
})

it('keeps the list open on a press inside it', async () => {
  const onClose = vi.fn()
  const container = document.body.appendChild(document.createElement('div'))
  Reflect.set(globalThis, ACT_ENVIRONMENT, false)
  const root = createRoot(container)
  root.render(<List onClose={onClose} />)
  await vi.waitFor(() => expect(container.querySelector('[data-list]')).not.toBeNull())

  fireEvent.mouseDown(container.querySelector('[data-list]') ?? container)

  expect(onClose).not.toHaveBeenCalled()
  root.unmount()
})
