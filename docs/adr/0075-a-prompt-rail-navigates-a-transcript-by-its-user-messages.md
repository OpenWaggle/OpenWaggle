---
status: accepted
---

# A prompt rail navigates a transcript by its user messages

Date: 2026-12-04

A long Session is mostly the agent's output. The messages the user wrote are the landmarks they
remember it by, and the only way back to one was to scroll for it through a transcript that loads
older rows a batch at a time (ADR 0036). The Codex desktop app and t3code both solve this with a
rail of small markers beside the transcript, one per user message.

The maintainer asked for the same control and for every open question to be settled the way those
two apps settle it. The findings below are from the Codex desktop app's renderer bundle
(`thread.userMessageNavigation`, its "prompt rail") and t3code's `TimelineMinimap` at
`6fedd4f194`.

## Decision

**The transcript has a prompt rail: one marker per message the user wrote, in its left gutter.**

- **What gets a marker.** Every user message on the displayed path, oldest at the top. The Host's
  Hive wake notice is a user row the user did not write, and gets none.
- **When it shows.** With four prompts or more, Codex's threshold (t3code's is two), and only where
  the conversation frame starts at least 28px from the transcript's left edge, which puts its text
  the 48px in that both apps ask for. A narrow window or a docked Session Summary closes the
  gutter and the rail hides. The markers never overlap the conversation or take width from it.
- **How it looks.** Codex's marker: 2px tall, 6px long at rest and 26px when pointed at, with its
  three neighbours on each side growing toward it (0.7, 0.4, 0.2 of the way). A rail taller than
  its space scrolls, with a fade at the edge it can still scroll toward.
- **How bright it is.** Not Codex's values. Codex draws a marker at rest at 40% opacity, which is
  2.05:1 against the transcript's surface, and the markers are all a reader sees of the rail until
  they point at it. ADR 0024 sets 3:1 as the floor for a control's graphics, so a marker at rest is
  70% of the tertiary text colour (3.67:1), a turn in view 90% of the primary (12.1:1, where Codex
  uses 60%) and the marker pointed at 100% (14.8:1).
- **Which markers are lit.** Those of the turns the viewport shows. A turn runs from its prompt to
  the next one, as in t3code, so a long reply keeps its marker lit after the prompt scrolled away.
- **Going to a prompt.** A press takes the prompt to the line a sent message is held on, 24px
  below the top (t3code's offset, and OpenWaggle's own). As in Codex, the move is smooth when the
  prompt is within one viewport and instant when it is farther. Dragging along the rail scrubs:
  each marker crossed is shown at once. The prompt's bubble lights up briefly on arrival.
- **Preview.** Pointing at a marker, or focusing it, shows the prompt and the last answer of its
  turn as plain text, as both apps do.
- **Keyboard.** The rail is one tab stop, at the first turn in view. The arrow keys, Home and End
  move between markers, and Enter or Space goes to the prompt. A press with the pointer does not
  take focus from the composer.
- **Older history.** A Session's workspace carries its whole tree with the start of every node's
  text, while its transcript window holds only the newest part of the path (ADR 0036, B5). The
  rail lists the prompts above the window from the tree, so a 1,500-prompt Session shows all its
  markers and previews without reading its history. Pressing one reads the window back to it
  through the same path a saved reading position uses.
- **Motion.** With the app's **Reduce motion** setting or the system's, every jump is instant and
  nothing flashes.

**The rail costs nothing until a transcript needs it, and little after.**

- Its code is a lazy chunk, loaded once a transcript has four prompts or older history on the Host.
  The chunk imports types from the chat surface and no code: the chat surface hands it what it
  needs as values (`PromptRailHost`). A module both imported would leave the chat surface's chunk
  for a chunk of its own, and each of those is a request before a chat is ready.
- Marker state is written to the DOM directly. Scrolling re-lights markers and a pointer crossing
  the rail moves the active one; through React either would re-render a button per prompt. React
  holds two values: whether the rail is shown, and which marker has the preview.
- The transcript is read at most once a frame, with two binary searches over the mounted rows.

## Considered Options

- **Next and previous prompt buttons or shortcuts only.** t3code has chevrons at the ends of its
  rail. They step one prompt at a time and say nothing about where the reader is in the Session;
  Codex ships without them. They can be added to this rail later.
- **Markers placed in proportion to scroll position, as a minimap.** A prompt's distance down the
  transcript is unknown for rows that are not mounted, and both apps use evenly spaced markers.
- **Markers for loaded rows only.** Simpler, but in the Sessions long enough to need the rail, most
  prompts are above the loaded window, and the rail would grow as the reader scrolled up.
- **A rail on the right, over the scrollbar.** The right side holds the Session Summary and the
  right panel; both apps use the left gutter.
- **Loading the rail with the chat surface.** It is 11.8 kB minified, more than the chat surface's
  remaining budget (3.6 kB), for a control most Sessions are too short to show.

## Consequences

`TranscriptViewportSession.navigateTo(key, smooth)` is the one way to take a reader to a row. A row
outside the mounted window is shown by building the window around it, and a row above the loaded
rows by reading the Host's history first; both reuse the reading-position restore, marked as a
navigation so it does not end a held sent turn. `TranscriptRemoteHistory` now carries its workspace
and the node ids above its window.

A smooth move is the browser's own scroll, which the viewport controller must neither write during
nor read as the reader's: read that way, about one press in three on a near marker left the
transcript where it was (#591). `TranscriptGlide` holds the row where the browser has it until the
scroll arrives, puts it at its landing place at once when content above it changes height, and
holds a row shown at once for 200 ms, because a write stops a smooth scroll only at the browser's
next frame. A reader's wheel, touch, scrollbar press or scrolling key ends either at once.

A rail file that imports code from the chat surface fails
`scripts/__tests__/renderer-prompt-rail-chunk-imports.unit.test.ts`, and would otherwise show up
only as more chat-ready requests in the perf budgets.

`scripts/__tests__/prompt-rail-contrast.unit.test.ts` reads the markers' colours and opacities
from the stylesheet and fails a state under 3:1 on the transcript's surface. `check:contrast`
compares solid colour roles and cannot see an opacity.

Measured in the production build, in a hidden window, on a seeded Session of 1,500 prompts. The
rail's cost is the self time of its chunk in a sampling CPU profile:

| | macOS (M-series laptop) | Linux (`ubuntu-24.04` runner) | Windows (`windows-2025` runner) |
| --- | --- | --- | --- |
| Rail script time over 300 scrolled frames | 0.5 to 1.3 ms | 0.8 to 1.6 ms | 0.6 to 2.7 ms |
| Rail script time per pointer move across the rail | 0.4 to 0.6 ms | 0.5 to 0.8 ms | 0.9 to 1.2 ms |
| Jump from the live end to prompt 3, not loaded yet | about 150 ms | 320 to 470 ms | 390 to 410 ms |

Writing the neighbours' growth with sibling selectors (`:has(+ [data-active])`) instead of from
the rail made each pointer move restyle every marker, 8 ms a move at that size in a dev build.

The production build's budgets are unchanged: the same 161 chat-ready requests and 155 chunks, one
more lazy file, and 1.9 kB more in the chat surface. The Performance Gate's A/B run of the built
app on Linux, 10 pairs against the merge base, put a cold start's chat-ready 15 ms later (1.0%) and
idle memory 1.4 MiB higher (0.1%), both inside its noise limits.

A QA script checked the rail on the three systems, in the built app with pointer, wheel and
keyboard input: no rail under four prompts, one marker a prompt with the turns in view lit, the
painted contrast of each marker state, the preview, a glide to a near prompt and a jump to a far
one landing at 24px, a scrub, the keyboard, a wheel over the rail, 1,500 prompts with a prompt not
loaded yet, a window with no gutter, and reduced motion. Every check passed on the three. On the
Windows runner Chromium applies `scrollBy({ behavior: 'smooth' })` at once, on a plain element as
well, so there the near prompt landed without a glide; the glide was seen on macOS and Linux. Pull
request #578 holds the reports.
