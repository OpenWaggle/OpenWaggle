import type { ReactNode, RefObject } from 'react'

export interface WidthAcceptanceContext {
  readonly nextWidth: number
  readonly panel: HTMLDivElement
  readonly root: HTMLDivElement
  readonly sidebar: HTMLDivElement
}

export interface RightSidebarLayoutProps {
  readonly children: ReactNode
  /**
   * What the panel belongs to (a Session). Opening moves focus into the panel, except when the
   * panel opens in the same commit as this key changes: a Session switch leaves focus where it is.
   */
  readonly focusScopeKey?: string | null
  /** Docked-only full-width mode. The main surface stays mounted and inert. */
  readonly maximized?: boolean
  readonly open: boolean
  readonly sidebar: ReactNode
  readonly sizing: RightSidebarSizing
  readonly onOpenChange: (open: boolean) => void
  readonly shouldAcceptWidth?: (context: WidthAcceptanceContext) => boolean
}

export interface RightSidebarSizing {
  readonly defaultWidth: number
  readonly mainMinWidth: number
  readonly maxWidth: number
  readonly minWidth: number
  readonly sheetBreakpointPx: number
  readonly storageKey: string
}

export interface ResizeRailRefs {
  readonly panel: RefObject<HTMLDivElement | null>
  readonly root: RefObject<HTMLDivElement | null>
  readonly sidebar: RefObject<HTMLDivElement | null>
  readonly width: RefObject<number>
}

export interface ResizeRailBounds {
  readonly maxWidth: number
  readonly mainMinWidth: number
  readonly minWidth: number
}

export interface ResizeRailActions {
  readonly applyWidth: (width: number) => void
  readonly commitWidth: (width: number) => void
}

export interface ResizeRailStateInput {
  readonly open: boolean
  readonly width: number
}
