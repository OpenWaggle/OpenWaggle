# Menus and popovers

How the renderer's menus and popovers open, take presses and keys, and stay inside the window.
Load when touching `shared/ui/Popover.tsx`, `useClickOutside`, `useMenuKeyboard`,
`useTopLayerPopover`, `useKeepPanelInsideWindow`, or a component that opens a menu.

## The menu role and its keyboard model are one decision

`role="menu"` with `role="menuitemradio"` children tells a screen reader to use arrow keys. Declaring it on a panel of plain buttons produces a menu that is operable by Tab and Enter but announces a model that does not exist, which is worse than announcing nothing. `useMenuKeyboard` in `src/renderer/src/shared/hooks/` holds the model and `Popover` switches it on with the role, so the two cannot be declared separately. Items are found in the DOM rather than registered by each call site, because a menu's items are arbitrary children.

## Clipping toolbars (December 2026)

- A menu that sits in a clipping toolbar uses `Popover escapeClipping`. A field inside such a popover must not use `autoFocus`: React focuses it before the panel is in the top layer and the clipping ancestor scrolls. `RightSidebarSheet` leaves Escape to the innermost layer: a menu, or a dialog, inside it.
