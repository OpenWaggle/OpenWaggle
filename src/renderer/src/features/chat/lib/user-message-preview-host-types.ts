import type { ComponentType, ReactNode } from 'react'

export interface UserMessagePreviewHost {
  readonly Button: ComponentType<{
    readonly variant?:
      | 'primary'
      | 'secondary'
      | 'accent'
      | 'danger'
      | 'ghost'
      | 'subtle'
      | 'row'
      | 'link'
      | 'unstyled'
    readonly size?:
      | 'none'
      | 'xs'
      | 'sm'
      | 'md'
      | 'lg'
      | 'icon-xs'
      | 'icon-sm'
      | 'icon-md'
      | 'icon-lg'
    readonly radius?: 'none' | 'sm' | 'md' | 'lg' | 'full'
    readonly 'aria-label'?: string
    readonly 'aria-expanded'?: boolean
    readonly 'aria-pressed'?: boolean
    readonly onClick?: () => void
    readonly className?: string
    readonly children?: ReactNode
  }>
  readonly ModalDialog: ComponentType<{
    readonly label?: string
    readonly labelledBy?: string
    readonly onClose: () => void
    readonly className?: string
    readonly children: ReactNode
  }>
  readonly PlainTextBlock: ComponentType<{
    readonly children: string
    readonly reason: 'log' | 'error' | 'terminal' | 'prose' | 'unknown-language' | 'performance'
    readonly className?: string
    readonly ariaLabel?: string
  }>
  readonly StructuredPayload: ComponentType<{
    readonly value: unknown
    readonly ariaLabel?: string
    readonly className?: string
    readonly serialized?: string | null
  }>
  readonly SyntaxBlock: ComponentType<{
    readonly source: string
    readonly language?: string
    readonly path?: string
    readonly className?: string
    readonly wrap?: boolean
    readonly ariaLabel?: string
  }>
  readonly renderMarkdown: (text: string) => ReactNode
  readonly icons: {
    readonly Check: ComponentType<{ readonly className?: string }>
    readonly ChevronDown: ComponentType<{ readonly className?: string }>
    readonly ChevronRight: ComponentType<{ readonly className?: string }>
    readonly Copy: ComponentType<{ readonly className?: string }>
    readonly FileText: ComponentType<{ readonly className?: string }>
    readonly X: ComponentType<{ readonly className?: string }>
  }
  readonly cn: (...classes: (string | false | null | undefined)[]) => string
  readonly copyText: (text: string) => void
  readonly languageFromPath: (filePath: string) => string
  readonly isTruncatedAttachmentText: (text: string) => boolean
  readonly maxExtractedTextChars: number
}
