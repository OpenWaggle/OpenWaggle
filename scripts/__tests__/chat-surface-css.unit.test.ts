import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const GLOBALS_CSS_URL = new URL('../../src/renderer/src/styles/globals.css', import.meta.url)
const SIZE_HOOK_URL = new URL(
  '../../src/renderer/src/shared/hooks/useChatSurfaceSize.ts',
  import.meta.url,
)

const css = () => readFileSync(GLOBALS_CSS_URL, 'utf8').replace(/\s+/g, ' ')

/*
 * The chat surface's own size classes (`docs/specs/session-pop-out.md`, "The chat surface at small
 * sizes"): jsdom applies no stylesheet, so this pins the rules' text.
 */
describe('the chat surface rules in globals.css', () => {
  // A size container made every layout pass in the chat about 1.8 times as long while a reply
  // streamed: the shares of its height come from the height the size hook writes instead.
  it('take shares of the chat height from the measured height, with no size container', () => {
    expect(css()).not.toMatch(/container(-type)?: ([\w-]+ \/ )?size;/)
    expect(css()).not.toContain('cqh')
    const hook = readFileSync(SIZE_HOOK_URL, 'utf8')
    expect(hook).toContain("const CHAT_BLOCK_SIZE_PROPERTY = '--chat-block-size'")
  })

  it('key the size variants on the marks the measured size sets, not on a container query', () => {
    const hook = readFileSync(SIZE_HOOK_URL, 'utf8')
    expect(hook).toContain('export const CHAT_SURFACE_COMPACT_REM = 30')
    // No class used the narrow variant, so it is gone; chat-small keys on the mark.
    expect(css()).not.toContain('@custom-variant chat-narrow')
    expect(css()).toContain('@custom-variant chat-short (&:where([data-chat-short] *));')
    expect(css()).toContain(
      '@custom-variant chat-small (&:where([data-chat-narrow] *, [data-chat-short] *));',
    )
    expect(css()).not.toContain('@container chat')
  })

  // The layout check: in the smallest pop-out at 125% with touch, an opened request's heading and
  // decisions did not fit the dock above a transcript held at 4.5rem, and its first decisions were
  // cut at the dock's top. The opened queue counts too: at 125% with touch its rows had 38px (the
  // layout check). Not while the keyboard is in the transcript, which Shift+Tab from the card
  // reached with no room to show it. Nor while a notice shows: it floats over the transcript, and
  // an opened card had left it none.
  it('give a short chat transcript to a card the user opened, before the notice rules so they win', () => {
    const rule =
      '[data-chat-short]:has([data-chat-dock] :is([data-docked-actions], [data-docked-card="line"])):not( :has([data-chat-transcript-area] :is(:focus-visible, [data-notification-stack])) ) [data-chat-transcript-area] { min-height: 0; }'
    expect(css()).toContain(rule)
    expect(css().indexOf(rule)).toBeLessThan(css().indexOf('[data-dock-notice="line"]'))
  })

  // Chromium recalculates what a `:has()` rule can style at each DOM change under its subject: a
  // variant on `*` made that the whole chat for each token of a streamed reply (perf trace).
  it('name the element each :has() rule styles, never every element under it', () => {
    expect(css()).not.toMatch(/@custom-variant [^;]*:has\(/)
  })

  it('key no chat rule on the pop-out window', () => {
    for (const selector of ['[data-command-list]', '[data-notification', '[data-lexical-editor]']) {
      expect(css()).not.toMatch(
        new RegExp(`data-window='pop-out'\\] [^{]*${selector.replace(/[[\]-]/g, '\\$&')}`),
      )
    }
  })

  // Touch belongs to the input, not to the chat's size.
  it('give chat buttons a 40px hit area that keeps their look, with a coarse pointer only', () => {
    const rule = css()
    expect(rule).toContain(
      "} [data-chat-panel-main] :where(button, [role='button']):not( :where( [role='menu'],",
    )
    expect(rule).toContain(
      ')::after { /* Divided by the scale a notice behind the front one is drawn at, so it is 40px on screen. */ --hit-area: calc(40px / var(--hit-area-scale, 1)); position: absolute;',
    )
    expect(rule).toContain('content: "";')
    expect(rule).not.toContain(':where([data-chat-narrow], [data-chat-short]) {')
    expect(rule).toContain('@custom-variant hover-none (@media (hover: none));')
  })

  // A menu's rows, an inline file mention in a message and a dialog's buttons took clicks meant for
  // their neighbours. A code block's Copy button, in a message but not in its text, keeps its area.
  it('leave menus, popovers, dialogs and message text out of the hit areas', () => {
    expect(css()).toContain(
      ":not( :where( [role='menu'], [popover], dialog, [role='dialog'], .prose :where(p, li, td, th, h1, h2, h3, h4, h5, h6, blockquote) ) * )::after",
    )
    // Instead a menu's rows are touch-sized themselves.
    expect(css()).toContain(
      "@media (pointer: coarse) { [data-chat-panel-main] :where([role='menuitem'], [role='menuitemradio'], [role='menuitemcheckbox'], [role='option']) { min-height: 40px; }",
    )
  })

  // Notices scroll in every chat, ending with the transcript.
  it('let the notices scroll in a stack that ends with the transcript, in every chat', () => {
    const rule = css()
    expect(rule).toMatch(
      /@layer base \{.*\[data-notification-stack\] \{ --notification-stack-room: 1rem;[^}]*max-height: calc\(100% - var\(--notification-stack-top\) \+ var\(--notification-stack-corner-room\)\);[^}]*overflow-y: auto;/,
    )
    expect(rule).toContain('[data-chat-short] { [data-command-list]')
    expect(rule).toMatch(
      /\[data-chat-short\] \{[^@]*\[data-notification-stack\] \{ --notification-stack-room: 0\.5rem; --notification-stack-corner-room: var\(--notice-corner-room\); --notification-stack-top: var\(--notification-stack-corner-room\);/,
    )
  })

  // A rem size that made 40px at 100% made 34px at the 85% minimum.
  it('size touch targets in CSS pixels at any interface scale, keeping a larger rem size (the layout check measures it)', () => {
    expect(css()).toContain(
      '@utility min-h-touch { min-height: max(2.5rem, 40px); } @utility min-w-touch { min-width: max(2.5rem, 40px); } @utility h-touch { height: max(2.5rem, 40px); } @utility size-touch { width: max(2.5rem, 40px); height: max(2.5rem, 40px); }',
    )
    expect(css()).toContain('@utility min-h-touch-bar { min-height: max(2.75rem, 44px); }')
    expect(css()).toContain(
      '@utility pb-touch-edge { padding-bottom: max(0.375rem, calc(20px - 0.875rem)); }',
    )
  })

  // "Select model" read "Sel…" at 420px and 125%, and nothing on a phone page.
  it('wrap the composer toolbar for "Select model", which does not shrink (the layout check measures it)', () => {
    expect(css()).toContain(
      '[data-composer-toolbar]:has([data-model-none]) { flex-wrap: wrap; height: auto; min-height: calc(var(--spacing) * 11); }',
    )
  })

  // The queue is the dock's last card, on the composer: a request folded above an opened queue pins
  // at the dock's top, the queue's heading under it, and the queue folded under an opened card pins
  // at the dock's bottom, the card's decisions above it.
  it('keep each folded line in view beside an opened card in a dock that scrolls, the request over an opened queue at the top and the queue on the composer (the layout check measures it)', () => {
    expect(css()).toContain(
      ':is([data-chat-narrow], [data-chat-short]) [data-chat-dock] { --docked-request-line: 2.5rem; @media (pointer: coarse) { --docked-request-line: max(2.5rem, 40px); }',
    )
    // A folded request pins over an opened queue, and at the bottom under a card above it. Its
    // padding goes only while a card is open: resting on the composer, a line needs it.
    expect(css()).toContain(
      '&:has(:is([data-docked-actions="pinned"], [data-docked-card="line"])) [data-request-folded] { position: sticky; top: 0; z-index: 20; padding-block: 0; } :has([data-docked-actions="pinned"]) ~ [data-request-folded] { top: auto; bottom: var(--docked-line-below, 0px); } [data-request-folded] ~ * [data-docked-header] { top: calc(var(--docked-request-line) + 1px); }',
    )
    // The decisions pin above the queue's line at the height `useRoomToPinLine` measures, and a
    // branch summary's above a request folded under it too.
    expect(css()).toContain(
      '[data-docked-actions] { bottom: var(--docked-line-below, 0px); } :has(~ [data-request-folded]) [data-docked-actions] { bottom: calc(var(--docked-line-below, 0px) + var(--docked-request-line)); } }',
    )
    expect(css()).not.toContain('--docked-line-above')
    // Nor anchors its scroll: anchoring kept a node's distance from the dock's top as a notice
    // resized it, and on a 320px phone page at 125% the question went under the decisions.
    expect(css()).toContain(
      ':is([data-chat-narrow], [data-chat-short]) [data-chat-dock] { scrollbar-gutter: stable; overflow-anchor: none; }',
    )
    expect(css()).toMatch(
      /@layer utilities \{[^@]*:is\(\[data-chat-narrow\], \[data-chat-short\]\) \[data-chat-dock\]/,
    )
  })

  // A request's pinned decisions take the card's end, so a notice does not move them.
  it('give a request pinned decisions its end padding and border (the layout check measures it)', () => {
    expect(css()).toMatch(
      /\[data-request-ribbon\]:has\(\[data-docked-actions="pinned"\]\) \{ --request-end: calc\(var\(--spacing\) \* 2\.5\); padding-bottom: 0; border-bottom-width: 0; &:has\(\[data-docked-fold-toggle\]\) \{ --request-end: calc\(var\(--spacing\) \* 1\); \} \[data-docked-actions="pinned"\] \{ margin-inline: calc\(var\(--spacing\) \* -4\); padding-inline: calc\(var\(--spacing\) \* 4\); padding-bottom: var\(--request-end\); border-bottom: 1px solid color-mix\(in oklab, var\(--color-border\) 60%, transparent\); @media \(pointer: coarse\) \{ padding-bottom: max\(var\(--request-end\), calc\(20px - 1rem\)\); \}/,
    )
  })

  // At 17 units down, 4px of a card showed in a transcript held at its 4.5rem.
  it('start the notices higher where the transcript is small, so a card keeps its last 4.5rem (the layout check measures it)', () => {
    expect(css()).toContain(
      '--notification-stack-least-top: 0.5rem; --notification-stack-top: clamp( var(--notification-stack-least-top), 100% - var(--spacing) * 18, var(--spacing) * 17 );',
    )
    expect(css()).toMatch(
      /\[data-notification-stack\] \{ --notification-stack-room: 1rem;[^@]*@variant sm \{[^}]*\}[^@]*@media \(pointer: coarse\) \{[^}]* --notification-stack-least-top: calc\(20px - 0\.375rem\); \}/,
    )
  })

  // With touch, the 0.5rem room cut the dismiss button's 40px area to about 35px and made the stack
  // scroll sideways. The button overhangs the card's corner by 0.375rem, so the corner keeps 20px
  // less that. In every chat, as a roomy chat's 1rem is less than that below 100%.
  it('keep the corner room for the dismiss button with touch in every chat (the layout check measures it)', () => {
    expect(css()).toMatch(
      /\[data-notification-stack\] \{ --notification-stack-room: 1rem;[^@]*@variant sm \{[^}]*\}[^@]*@media \(pointer: coarse\) \{ --notification-stack-corner-room: max\(var\(--notification-stack-room\), calc\(20px - 0\.375rem\)\);/,
    )
    expect(css()).toContain(
      'top: calc(var(--notification-stack-top) - var(--notification-stack-corner-room)); right: calc(var(--notification-stack-inset) - var(--notification-stack-corner-room));',
    )
  })

  // A notice shown beside an opened card gives the transcript back, down to its title and one line,
  // then its title, as `noticeRoom` decides, and keeps its 4.5rem for the keyboard.
  it('give a short chat transcript back to the dock as a notice gives way beside an opened card (the layout check measures it)', () => {
    expect(css()).toContain(
      '[data-chat-transcript-area] { --notice-corner-room: 0.5rem; --notice-room-full: calc(var(--spacing) * 18); --notice-room-line: calc(var(--notice-corner-room) + 1px + 3rem); --notice-room-title: calc(var(--notice-corner-room) + 1px + 1.625rem); @media (pointer: coarse) { --notice-corner-room: max(0.5rem, calc(20px - 0.375rem)); --notice-room-title: max( calc(var(--notice-corner-room) + 1px + 1.625rem), calc(var(--notice-corner-room) + 0.375rem + 20px) ); } }',
    )
    for (const room of ['line', 'title']) {
      expect(css()).toContain(
        `[data-chat-short]:has([data-chat-dock][data-dock-notice="${room}"]):not( :has([data-chat-transcript-area] :focus-visible) ) [data-chat-transcript-area] { min-height: var(--notice-room-${room}); }`,
      )
    }
    for (const room of ['full', 'line', 'title']) {
      expect(css()).toContain(
        `@property --notice-room-${room} { syntax: "<length>"; inherits: false; initial-value: 0px; }`,
      )
    }
  })

  // Six lines, as before in the main window's default size; a fifth of the chat when short.
  it('cap a notice message at 7.5rem, and at a fifth of a short chat', () => {
    expect(css()).toContain('[data-notification-message] { max-height: 7.5rem; }')
    expect(css()).toMatch(
      /\[data-chat-short\] \{[^@]*\[data-notification-stack\] \{[^}@]*\} \[data-notification-message\] \{ max-height: min\(7\.5rem, calc\(var\(--chat-block-size, 100svh\) \* 0\.2\)\); \}/,
    )
  })

  // In spacing units, so the debug theme's 0.5rem unit doubles it as before.
  it('cap a question list of choices at 40% of the chat and 16rem, scrolling, in every chat', () => {
    expect(css()).toContain(
      '[data-choice-list] { max-height: min(16rem, calc(var(--chat-block-size, 100svh) * 0.4)); overflow-y: auto; }',
    )
    // Its cap is reached at 40rem, the tallest height any share reads: the hook writes no more.
    expect(readFileSync(SIZE_HOOK_URL, 'utf8')).toContain('const CHAT_BLOCK_SIZE_MAX_REM = 40')
  })

  // A drag of the window's edge with a long transcript restyled every message at each write.
  it('keep the measured height from the transcript, which takes no share of it', () => {
    expect(css()).toContain('[data-chat-transcript-container] { --chat-block-size: initial; }')
  })

  it('cap the command lists in spacing units', () => {
    expect(css()).toContain('[data-command-list] { max-height: calc(var(--spacing) * 100); }')
    expect(css()).toContain(
      '[data-chat-short] { [data-command-list] { max-height: min(calc(var(--spacing) * 100), calc(var(--chat-block-size, 100svh) * 0.4)); }',
    )
  })

  // Inline code is 0.875em of the message text; a block's code took that too, 10.5px of the 12px
  // Code text setting its block sets (the review measured it at every interface scale).
  it('draw a message code block at the Code text size, not at inline code size', () => {
    expect(css()).toContain('.prose code { font-family: var(--font-mono); font-size: 0.875em;')
    expect(css()).toMatch(/\.prose pre code \{[^}]*font-size: inherit; \}/)
    expect(css()).toMatch(/\.syntax-typography \{[^}]*font-size: var\(--font-code-size\);/)
  })

  // Two lines in the smallest pop-out (AutoResizePlugin scrolls past it).
  it('let the composer text grow to a sixth of a short chat', () => {
    expect(css()).toContain(
      '[data-lexical-editor] { max-height: calc(var(--chat-block-size, 100svh) * 0.16); }',
    )
  })
})
