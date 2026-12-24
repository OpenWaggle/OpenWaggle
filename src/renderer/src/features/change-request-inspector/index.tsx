import type { ComponentProps } from 'react'
import { ChangeRequestMarkdown } from './components/ChangeRequestMarkdown'
import type { ChangeRequestPanel } from './components/ChangeRequestPanel'
import type { MarkdownImages } from './components/inspector-markdown'

type LoadedPanelProps = Omit<ComponentProps<typeof ChangeRequestPanel>, 'markdown'>

/*
 * Comments render here, in the chunk that loads the inspector, which already holds the Markdown
 * stack (`inspector-markdown.tsx` says why the inspector's own chunk must not reach it).
 */
function renderMarkdown(text: string, images: MarkdownImages | null) {
  return <ChangeRequestMarkdown images={images}>{text}</ChangeRequestMarkdown>
}

/** The Change request inspector loads on first open, in its own chunk (renderer-load B8). */
export function loadChangeRequestPanel() {
  return import('./components/ChangeRequestPanel').then((module) => ({
    default: function LoadedChangeRequestPanel(props: LoadedPanelProps) {
      return <module.ChangeRequestPanel {...props} markdown={renderMarkdown} />
    },
  }))
}
