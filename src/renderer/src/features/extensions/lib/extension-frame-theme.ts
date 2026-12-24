import { extensionThemeCssVariableEntries } from '@shared/extension-theme'
import type { ExtensionFrameConfig } from '@shared/types/extension-frame'

type FrameTheme = ExtensionFrameConfig['context']['theme']

/**
 * The CSS `color-scheme` of an Appearance (ADR 0105), for an extension frame's canvas, form controls
 * and scrollbars. Chromium paints a frame's canvas opaque when the frame's scheme differs from its
 * iframe element's, so the host gives its iframe this same scheme. Anything else, Debug included,
 * draws dark, as `createRendererExtensionTheme` does.
 */
export function extensionFrameColorScheme(appearance: string) {
  return appearance === 'light' || appearance === 'high-contrast-light' ? 'light' : 'dark'
}

/** Puts the host's theme on the frame's root element: its tokens and its colour scheme. */
export function applyExtensionFrameTheme(root: HTMLElement, theme: FrameTheme) {
  for (const entry of extensionThemeCssVariableEntries(theme)) {
    root.style.setProperty(entry.name, entry.value)
  }
  root.style.colorScheme = extensionFrameColorScheme(theme.colorScheme)
}
