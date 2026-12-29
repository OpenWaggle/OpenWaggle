# Menus and popovers

How the renderer's menus, popovers and tooltips open, take presses and keys, and stay inside the
window, and how a box anchored to a list row draws and keeps focus.
Load when touching `shared/ui/Popover.tsx`, `useClickOutside`, `useMenuKeyboard`,
`useTopLayerPopover`, `useKeepPanelInsideWindow`, `TooltipHost`, a component that opens a menu or has a `title`,
or an anchored row (`PullRequestOtherCopy.tsx`, `useRowFocusKept.ts`).

## The menu role and its keyboard model are one decision

`role="menu"` with `role="menuitemradio"` children tells a screen reader to use arrow keys. Declaring it on a panel of plain buttons produces a menu that is operable by Tab and Enter but announces a model that does not exist, which is worse than announcing nothing. `useMenuKeyboard` in `src/renderer/src/shared/hooks/` holds the model and `Popover` switches it on with the role, so the two cannot be declared separately. Items are found in the DOM rather than registered by each call site, because a menu's items are arbitrary children.

## Presses outside, and clipping toolbars (December 2026)

- A press outside an open menu only closes it (`useClickOutside`): capture listeners on `window` swallow that press's pointer, mouse, click and context-menu events (pointer events stopped, not cancelled, so touch scrolling still works), keep focus where Escape would, stack layers in open order (a press inside an inner one leaves the outer open) and scope them by modal dialog. The transient Summary panel and the `Allow…` choices use it too; the selection toolbars do not (a press elsewhere is how a selection ends), nor does a list that typing opens, the composer's `@` list and slash menu: a press on Send or in the editor closes it and still acts (`usePressElsewhereCloses`, a `mousedown` listener as the `@` list has on main; the slash menu swallowed that press on main).
- A menu that sits in a clipping toolbar uses `Popover escapeClipping`. A field inside such a popover must not use `autoFocus`: React focuses it before the panel is in the top layer and the clipping ancestor scrolls. `RightSidebarSheet` leaves Escape to the innermost layer: a menu, or a dialog, inside it. Its initial focus goes to its first control only when focus is not already inside: a panel that opens at one place (the Change request inspector at a check's log, #702) moves focus there in its own effect, before the sheet's microtask. That child effect also runs before the sheet's own open effect, so the sheet takes its opener from the dialog's `onFocus` `relatedTarget` when focus is already inside, and close still returns there rather than to `focusFallback` (review 1).

## Tooltips are the `title` attribute, drawn by one host (December 2026)

- Write a plain `title`. `TooltipHost`, lazily mounted once per window in `main.tsx` (if its chunk does not load, the browser's own tooltips stay until a reload), draws it: `TooltipController` listens on `window` and opens after 50 ms on hover (at once within 300 ms of the last one) and at once on Tab focus. The browser's tooltip waits for the operating system's delay and cannot be styled. While the pointer is on an element its `title` is `""`, which is what suppresses the browser's; it is put back on leaving. So an icon button needs an `aria-label`: a `title` alone is no name while hovered.
- `aria-description` is the tooltip's second line. Use it where the name does not say what happens (Detach, Archive, Fork) or for why a control is off, with the name still in `title`. On a control that already shows its name (Keep) it is the whole tooltip.
- A `title` that repeats text shown in full opens nothing; it opens once the text is cut off. A shortcut written as `Name (⌘J)` is drawn as keys. `title=""` on a container silences it and what is in it without a `title` of its own, as `HoverCard` does. An iframe's title is never touched.
- Electron gives a disabled button `pointerover`, so its tooltip works (measured in Chromium 156).
- Hover cards (`HoverCard`, `LinkHoverCard`) open after 150 ms, on purpose slower than a tooltip: their triggers sit in prose and list rows that a pointer crosses.
- Component tests do not mount the host, so `getByTitle` still finds a hovered element there.

## Anchored boxes and focus in a list that rerenders (#702, December 2026)

- A box placed by CSS anchor positioning is hidden when its anchor has `visibility: hidden`, so
  an invisible twin that only holds an anchor's place uses `opacity-0`.
- One `anchor-name` repeated on every row needs `anchor-scope` on each row, or every box finds the
  last anchor.
- Chromium sends a `focusout` to a focused element React removes, and jsdom does not. A hook that
  keeps a list's focus across rerenders (`useRowFocusKept`) defers its `focusout` check a task and
  ignores removed elements, and its test fakes that event.
