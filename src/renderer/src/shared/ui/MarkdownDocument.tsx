import { useMemo } from 'react'
import ReactMarkdown from 'react-markdown'
import { cn } from '@/shared/lib/cn'
import { safeMarkdownRehypePlugins, safeMarkdownUrlTransform } from '@/shared/lib/markdown-safety'
import { createSyntaxMarkdownComponents } from '@/shared/lib/syntax/markdown-components'
import { remarkGfmParse } from '@/shared/lib/remark-gfm-parse'

export function MarkdownDocument({
  children,
  className,
  theme,
}: {
  readonly children: string
  readonly className?: string
  readonly theme?: string
}) {
  const components = useMemo(
    () => createSyntaxMarkdownComponents({}, { ...(theme === undefined ? {} : { theme }) }),
    [theme],
  )
  return (
    <div className={cn('prose prose-invert text-sm text-text-secondary', className)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfmParse]}
        rehypePlugins={safeMarkdownRehypePlugins}
        urlTransform={safeMarkdownUrlTransform}
        components={components}
      >
        {children}
      </ReactMarkdown>
    </div>
  )
}
