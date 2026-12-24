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

1. The palette, with nothing in the app selecting it. Hidden QA reached it through `window.__openwaggleSetAppearance('light')`, which step 3 removed: QA now uses the setting.
2. A pass over every screen in light: fills move to `bg-accent-fill text-on-accent`, and hard-coded colours, shadows, the terminal palette, diagrams and window chrome get light values.
3. The switch, its default rule and the docs.

Renderer pull requests of #702 check their own screens in light from step 1 on.

## Step 2: roles the screens needed

The pass over every screen added five Host roles, the most it was allowed. Each resolves in dark to the value its call sites drew before, so dark does not change.

| Role | Dark | Light | Why |
| --- | --- | --- | --- |
| `--color-accent-fill-dim` | `var(--color-accent-dim)` | `#e8961a` | The lower end of the Send button's and the primary button's amber gradient. `--color-accent-dim` is a text amber in light. |
| `--color-switch-thumb` | `var(--color-text-primary)` | `#ffffff` | The checked switch's thumb. The light text colour is near-black, which reads as a hole in the amber track. |
| `--color-switch-track` | `var(--color-bg-hover)` | `var(--color-border-light)` | The unchecked track. The light page hover, `#ebedf1`, is 1.04:1 on the card grey, so an off switch had no outline. |
| `--color-bg-title-bar` | `var(--color-bg)` | `var(--color-bg-secondary)` | The Session, page, pop-out and Settings headers, and the startup skeleton's. In light the header and the sidebar's title area read as one grey strip, and the header no longer runs into the white transcript. |
| `--color-bg-card` | `var(--color-bg)` | `var(--color-bg-tertiary)` | Cards that sit on the main surface in Settings, the Pages and the Session Summary, one step greyer than white as the palette above describes. Inputs and selects inside a card stay `bg-bg`. |

Step 2 also changed one approved value: light `--color-bg-hover` is `#ebedf1`, not the prototype's `#e7e9ee`, so a hovered row stands clear of a selected one (`#dcdfe6`). It is 1.07:1 on the sidebar and 1.17:1 on white.

**Hover and wells inside a card.** On the card grey the page's hover would be 1.04:1 and a `bg-bg-tertiary` well (a chip, a bar's track) 1.00:1. Light therefore sets both variables again on the card itself, `:root[data-theme="light"] :is(.bg-bg-card, [data-surface="card"]) { --color-bg-hover: #e4e7ec; --color-bg-tertiary: #e9ebef; }`, and every descendant inherits them. Utilities read colour variables at runtime, so a ghost button's hover, a secondary button's hover, a row's hover, a selected choice and a well inside a card take the step with no call-site change; a secondary button's resting fill stays `bg-bg`. The step follows DOM ancestry: an inline dialog or popover opened from inside a card takes it, and one in a portal does not. `--color-bg-card` itself resolves on `:root`, so the card keeps its own grey. On the card the hover is 1.10:1, the well 1.06:1, and the hover 1.08:1 against a selected row (`#dcdfe6`). Dark draws a card on the page's own ground and keeps its values. This is not a sixth role: no new name, only the two existing roles inside one scope.

A grey box on the main surface whose fill is not the card's opts into the same step with `data-surface="card"`, which changes variables only and leaves the box's own fill alone (ADR 0024): Usage & Cost's `bg-bg-secondary` panels, whose share bars' track was 1.04:1 on them, `SegmentedRadioGroup`, whose checked option was 1.07:1, and the Shortcuts lists and the Waggle page's panels, whose ghost buttons' hover was 1.07:1. A box that holds only text does without it. `bg-bg-card` would not do there, because dark draws those boxes in `bg-bg-secondary`. The attribute does not go on the sidebar, a right panel or a dialog, which have their own grounds. `SegmentedRadioGroup` is intended as the exception: the attribute sits on the control's own box, so the control takes the step wherever it is used, including the Scheduled task editor in the right panel and the Archived toolbar.

`bun run check:contrast` measures `--color-on-accent` on both fills at 4.5:1, every text role on `--color-bg-card` and `--color-bg-title-bar`, and on a card's hover and well in light, at 4.5:1 and the non-text roles at 3:1, and the unchecked thumb (`--color-text-tertiary`) on `--color-switch-track` at 3:1 (4.10:1 light, 4.91:1 dark), in both Appearances. The checked thumb is outside the gate: it is 2.03:1 on the light fill and 1.67:1 on the dark one, and the thumb's position, not its colour, carries the state.

Light's grey steps have no text contrast to lean on, so the gate keeps each above a floor set just under today's ratio, which stops a step from collapsing into its ground: the off switch's track on the card at 1.3:1 (1.35:1 today), a card's hover on the card at 1.08:1 (1.10:1), a card's well on the card at 1.05:1 (1.06:1), and the card on the page at 1.1:1 (1.13:1).

## Step 3: the switch

- **One setting, `appearancePreferences.appearance`**: `system`, `light` or `dark`, stored with the other Appearance preferences. Settings > Appearance shows it first, under **Light and dark**, as a `SegmentedRadioGroup`, like the other single choices in Settings. Under System the row says what the computer is right now, light or dark.
- **New and existing installs are told apart by the settings store.** A store with no rows is a new install: the same rule as the default access mode. Every start saves the first-time defaults, so an install that started once has rows even if the person never changed a setting. A new install gets System; an install with rows but no saved choice gets Dark, and saved Appearance preferences without a choice read as Dark. The first read saves the result, so an install is decided once. A Host from before the choice can outlive an update, and its Settings carry none. The window reads that as Dark, since such a Host belongs to an existing install.
- **The first frame is in the chosen Appearance.** Three layers each know the choice before Settings arrive from the Host:
  - The blocking start-up script in `index.html` sets `data-theme` from the cached Appearance preferences before the first paint. No cache is a new install (System, through `prefers-color-scheme`); a cache without a choice is an older install (Dark).
  - The window process saves the choice to `userData/appearance.json` each time Settings bring a new one, and reads it before it opens the first window. It sets `nativeTheme.themeSource` and the window's `backgroundColor` from it, so the native ground before the page paints, menus, dialogs and the title bar match. With no file, a Session Host database (`session-host/session-host.sqlite`) or a desktop store from before the Host (`openwaggle.db`) that holds data, made before this process started marks an existing install, which opens Dark. Otherwise the window follows the system. The first window waits at most 250 ms for these reads, and a failed read is a logged warning. A slower disk opens it in the system's colours, and the saved choice still applies if it arrives before Settings.
  - Each window's background is `#141719` in dark and `#ffffff` in light, `--color-bg` of each Appearance.
- **System follows the OS live.** `nativeTheme.themeSource = 'system'` repaints every open window's background on `nativeTheme`'s `updated` event, and the renderer listens to `prefers-color-scheme`.
- **No command palette commands.** No other Appearance setting has one.
- **The debug Appearance has no entry point.** Nothing in the app sets `data-theme="debug"`. Only component tests set it, to check that a change of Appearance re-renders what reads it, so the name and its stylesheet block stay.
- **A person who never chose a Syntax theme** gets Light+ in light and Dark+ in dark (`DEFAULT_SYNTAX_THEME_SELECTIONS`). The terminal, Mermaid, diffs, charts, visualizations and extension UI read `data-theme` or the Syntax theme it selects, so they change with no reload.

## Consequences

- Shadows do not follow an Appearance by themselves. Tailwind writes a shadow's value into its utility (`.shadow-md` holds the literal, with `--tw-shadow-color` as the only variable), so overriding `--shadow-*` on `:root` changes nothing. ADR 0024 lists shadows as themeable; in the built stylesheet they are not. The two shadows drawn for a dark ground, `--shadow-composer-dock` and `--shadow-notice`, multiply their alpha by `--shadow-strength`, which is 1 by default and 0.16 in light. A new heavy shadow reads it too.
- The sidebar lockup has two files, `openwaggle-lockup.png` with white "Open" lettering and `openwaggle-lockup-light.png` with `#16181d` lettering. It is one `role="img"` element, `.brand-lockup`, whose `background-image` the dark rule and the light rule each name, so the browser fetches only the file that applies. A `url()` inside a custom property would be shorter, but Vite rewrites a `url()` only in an ordinary declaration. Two `<img>`s cost a request and entry bytes at every start.
- The element's `aspect-ratio` is the dark artwork's 1600 x 512; the light file is 320 x 102, the same ratio within 0.4%.
- The image is requested once the stylesheet applies; before, the preload scanner found the `<img>` in `index.html`. The element takes its size from `aspect-ratio` and `h-7`, so nothing shifts while it loads. Step 3 sets `data-theme` before the first paint, so a light start fetches only the light file.
- `renderer.chat-ready.requests` went from 121 to 120. The metric counts the files `index.html` and the chat surface reference, and the lockup is no longer one of them; the window still fetches one lockup file.
- Tints written `bg-accent/N` are `bg-accent-fill/N`, so they stay amber in light. A tint of the text amber is brown.
- The published extension contract keeps its 23 colours. `--color-accent-fill`, `--color-on-accent` and the five roles above are Host tokens. Extensions read the active Appearance's values at runtime, so extension UI follows light without a package change.
- `DEFAULT_EXTENSION_THEME_TOKENS` stays the dark set.
- Step 2 left the native window background at `#141719`, so a light window flashed dark while it opened or resized. Step 3 sets it, with `nativeTheme`, from the chosen Appearance. The macOS traffic lights sit on the web content (`titleBarStyle: 'hiddenInset'`), over the sidebar's title area, so in light they already sit on the same grey strip as the header.
- `userData/appearance.json` is a copy of the choice for the window's first frame. The settings store stays the source: the window process rewrites the copy whenever Settings bring a different choice, and a missing or damaged copy reads as no choice. With no copy, the database's creation time decides (step 3), and a file system that keeps none reads as an existing install. A new install whose database an earlier start made also reads as existing: a first start that quit before Settings arrived, or a Host the CLI started first. That install's next window opens dark and then follows the system once Settings arrive.
- Website screenshot captures set Dark at launch, because a new install would follow the capturing computer. `settings-appearance-light.png` and `settings-appearance-dark.png` choose an Appearance in the setting and put Dark back.
- A Browser preview tab whose page appearance is System now sees OpenWaggle's Appearance, not the computer's, since `nativeTheme.themeSource` sets `prefers-color-scheme` for every page in the app. An install kept on Dark on a light computer used to show such a tab light and now shows it dark. Such a tab keeps following OpenWaggle. Measured on macOS with Electron 45.7.0, a dark Mac forced to light: `nativeTheme.shouldUseDarkColors`, `shouldUseDarkColorsForSystemIntegratedUI` and `systemPreferences.getEffectiveAppearance()` all report the forced light, and only the `AppleInterfaceStyle` user default still reports the computer. Windows was not checked. Electron documents `shouldUseDarkColorsForSystemIntegratedUI` there as telling the system theme from the app theme, so Windows may offer a way. Following the computer would need a path for each of macOS, Windows and Linux. The Session Host's headless browser does not follow OpenWaggle: a System page there gets no emulation, and Chrome Headless Shell reports light.
