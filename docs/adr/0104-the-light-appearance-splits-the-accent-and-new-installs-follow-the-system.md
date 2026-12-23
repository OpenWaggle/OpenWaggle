---
status: accepted
---

# The light Appearance splits the accent, and new installs follow the system

Date: 2026-12-23

OpenWaggle had one Appearance, dark. ADR 0015 and ADR 0024 planned for a light one: the `[data-theme]` layer exists, and Syntax themes already keep a Light and a Dark pick. No light values existed, so no screen could be checked in light, and issue #702 requires that of every screen it adds. Issue #727 is the light Appearance. The maintainer approved a prototype of the Session screen in the palette below.

## Decision

- **The palette is OpenWaggle's own.** Neutral greys with amber as the accent. The main surface is white (`--color-bg`), the sidebar and panels are light grey (`--color-bg-secondary`), and cards and bubbles are one step greyer again (`--color-bg-tertiary`). T3 Code's zinc greys with a blue accent were the alternative.
- **Amber splits in two.** Bright amber `#f5a623` is 2:1 on white, so it cannot be text. In light, `--color-accent` is a dark amber, `#8f5200`, for text, links and outlines. Two tokens carry a filled accent in both Appearances: `--color-accent-fill` (bright amber in both) and `--color-on-accent` (the text on it). In dark they resolve to `--color-accent` and `--color-bg`, so dark renders as before. A fill written `bg-accent text-bg` is correct only in dark; a fill is `bg-accent-fill text-on-accent`.
- **State colours get light values of the same hue.** Open and success are green, merged and review purple, closed and error red, following GitHub's light values and darkened where the floor below needs it.
- **Light meets the floors dark meets.** Each of the 14 text roles is at least 4.5:1 on all five surfaces, and `danger` and `info` at least 3:1. The binding surface is the selected row, `--color-bg-active`. The prototype measured each role on the surface it was drawn on, so five roles here are darker than the prototype's: `--color-text-muted`, `--color-success`, `--color-warning`, `--color-info-text` and `--color-review`.
- **The gate covers light.** `bun run check:contrast` fails a text role under its floor in light, unreadable text on a filled accent in either Appearance, and a colour that `@theme static` writes as a literal and the light block does not override. A new literal colour token therefore needs a light value in the same change.
- **The gate reads a closed list of forms.** A `--color-*` in `@theme static` is a six-digit hex (a literal), a `var()` of one token, or a `color-mix` in srgb of one token with `transparent` (both follow the token into light). A light value is a six-digit hex that differs from the dark one, or a `var()` of one token. Any other form fails with a message naming the forms. A first version tried to tell a literal from a derived value in any CSS colour syntax, and each review found another form it misread.
- **The light block sets `color-scheme: light`.** Inline visualizations read the scheme from it, and native controls follow it.
- **Settings > Appearance offers System, Light and Dark.** An install that exists when the switch ships stays on Dark. A new install follows the operating system. Changing every current user whose system is light to a new Appearance on the day it ships was rejected.

## Order

1. The palette, with nothing in the app selecting it. Hidden QA reaches it through `window.__openwaggleSetAppearance('light')`.
2. A pass over every screen in light: fills move to `bg-accent-fill text-on-accent`, and hard-coded colours, shadows, the terminal palette, diagrams and window chrome get light values.
3. The switch, its default rule and the docs.

Renderer pull requests of #702 check their own screens in light from step 1 on.

## Consequences

- Until step 2, a filled accent in light is dark amber with light text, because call sites still say `bg-accent text-bg`. It is readable (6.2:1) and not the approved look.
- Tints written `bg-accent/10` derive from the dark amber in light and look browner than the prototype's. Step 2 moves the ones that should stay amber to `bg-accent-fill`.
- Shadows do not follow an Appearance. Tailwind writes a shadow's value into its utility (`.shadow-md` holds the literal, with `--tw-shadow-color` as the only variable), so overriding `--shadow-*` on `:root` changes nothing, in light or in the debug Appearance. ADR 0024 lists shadows as themeable; in the built stylesheet they are not. The light block therefore sets no shadow, and the Composer's dock shadow, drawn for a dark ground, is too heavy in light until step 2 gives it a variable it reads at runtime.
- The sidebar lockup is an image with white "Open" lettering, which disappears on the light sidebar. Step 2 gives it a light variant.
- The published extension contract keeps its 23 colours. `--color-accent-fill` and `--color-on-accent` are Host tokens. Extensions read the active Appearance's values at runtime, so extension UI follows light without a package change.
- `DEFAULT_EXTENSION_THEME_TOKENS` stays the dark set.
