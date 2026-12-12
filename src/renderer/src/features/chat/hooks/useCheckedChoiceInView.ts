import { type RefObject, useLayoutEffect } from 'react'
import { overflowPast } from '@/shared/lib/overflow-past'
import { keyScrolls } from '@/shared/lib/scroll-key'

/**
 * Keeps a question's checked choice in view in its capped list (`[data-choice-list]`) whenever the
 * list appears or its height changes, until the user scrolls the list. In a 420 x 400 pop-out at
 * 125% the list is 136px, and the checked choice was below its fold; after a window narrowed with a
 * choice picked, the list that replaced the select stayed at its top though the checked choice had
 * focus. Only the list scrolls: the card's own reveal decides the dock.
 */
export function useCheckedChoiceInView(listRef: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const list = listRef.current
    if (!list) return
    let userScrolled = false
    let height: number | null = null
    const show = () => {
      if (userScrolled) return
      const checked = list.querySelector<HTMLElement>('input:checked')
      const row = checked?.closest('label') ?? checked
      if (!row) return
      list.scrollTop += overflowPast(row.getBoundingClientRect(), list.getBoundingClientRect())
    }
    show()
    const resized = new ResizeObserver(() => {
      if (list.clientHeight === height) return
      height = list.clientHeight
      show()
    })
    resized.observe(list)
    const scrolledByUser = () => {
      userScrolled = true
    }
    // On the list itself: its scroll bar.
    const scrolledFromList = (event: Event) => {
      if (event.target === list) scrolledByUser()
    }
    // From a choice in the list, which never has focus itself.
    const scrollKey = (event: KeyboardEvent) => {
      if (keyScrolls(event)) scrolledByUser()
    }
    list.addEventListener('wheel', scrolledByUser, { passive: true })
    list.addEventListener('touchmove', scrolledByUser, { passive: true })
    list.addEventListener('pointerdown', scrolledFromList)
    list.addEventListener('keydown', scrollKey)
    return () => {
      resized.disconnect()
      list.removeEventListener('wheel', scrolledByUser)
      list.removeEventListener('touchmove', scrolledByUser)
      list.removeEventListener('pointerdown', scrolledFromList)
      list.removeEventListener('keydown', scrollKey)
    }
  }, [listRef])
}
