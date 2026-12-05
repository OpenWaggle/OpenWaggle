import type { ReactNode } from 'react'

/** One Settings > Web search > Advanced row: its name and description, controls, and what opens under it. */
export function WebSearchSettingRow(props: {
  readonly name: string
  readonly description: string
  readonly labelFor?: string
  readonly children?: ReactNode
  readonly below?: ReactNode
}) {
  const Name = props.labelFor ? 'label' : 'span'
  return (
    <div
      data-web-search-setting={props.name}
      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border px-4 py-3 last:border-b-0"
    >
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <Name htmlFor={props.labelFor} className="text-xs font-medium text-text-primary">
          {props.name}
        </Name>
        <span className="text-xs text-text-tertiary">{props.description}</span>
      </div>
      {props.children ? (
        <div className="flex shrink-0 items-center gap-2">{props.children}</div>
      ) : null}
      {props.below}
    </div>
  )
}
