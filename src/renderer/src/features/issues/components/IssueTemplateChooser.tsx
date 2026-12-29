import type { IssueTemplate, IssueTemplatesResult } from '@shared/types/issue-tracker'
import { ExternalLink, FileSpreadsheet, FileText, Plus } from 'lucide-react'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { Button } from '@/shared/ui/Button'
import { openWorkspaceWebLink } from '@/shell/open-workspace-web-link'
import { useUIStore } from '@/shell/ui-store'
import { httpsUrlOrNull } from '../lib/issue-presentation'

export function IssueTemplateChooser({
  result,
  onSelectTemplate,
  onSelectBlank,
}: {
  readonly result: IssueTemplatesResult
  readonly onSelectTemplate: (template: IssueTemplate) => void
  readonly onSelectBlank: () => void
}) {
  const showToast = useUIStore((state) => state.showToast)
  const contactLinks = result.contactLinks.flatMap((link) => {
    const safeUrl = httpsUrlOrNull(link.url)
    return safeUrl === null ? [] : [{ ...link, url: safeUrl }]
  })

  function openContactLink(url: string) {
    const safeUrl = httpsUrlOrNull(url)
    if (safeUrl === null) return
    void openWorkspaceWebLink('', safeUrl).catch((cause: unknown) => {
      showToast(ipcFailureMessage(cause, 'Could not open this link.'), 'error')
    })
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-text-tertiary">Choose a template for this repository.</p>
      <ul aria-label="Issue templates" className="flex flex-col gap-2">
        {result.templates.map((template) => (
          <li key={template.id}>
            <Button
              variant="unstyled"
              onClick={() => onSelectTemplate(template)}
              className="flex w-full min-w-0 flex-col gap-1 rounded-lg border border-border bg-bg-card p-3 text-left transition-colors hover:border-border-light hover:bg-bg-hover"
            >
              <div className="flex w-full min-w-0 items-center justify-between gap-2">
                <span className="flex min-w-0 items-center gap-1.5 text-sm font-medium text-text-primary">
                  {template.kind === 'form' ? (
                    <FileSpreadsheet aria-hidden="true" className="size-3.5 shrink-0 text-accent" />
                  ) : (
                    <FileText aria-hidden="true" className="size-3.5 shrink-0 text-text-tertiary" />
                  )}
                  <span className="min-w-0 truncate">{template.name}</span>
                </span>
                <span className="shrink-0 rounded-full border border-border-light px-2 py-0.25 text-xs text-text-tertiary">
                  {template.kind === 'form' ? 'Form' : 'Template'}
                </span>
              </div>
              {template.description ? (
                <p className="text-xs text-text-tertiary">{template.description}</p>
              ) : null}
              {template.labels.length > 0 ? (
                <div className="mt-0.5 flex flex-wrap items-center gap-1">
                  {template.labels.map((label) => (
                    <span
                      key={label}
                      className="rounded-full border border-border-light bg-bg-secondary px-1.5 py-0.25 text-xs text-text-secondary"
                    >
                      {label}
                    </span>
                  ))}
                </div>
              ) : null}
            </Button>
          </li>
        ))}
      </ul>

      {contactLinks.length > 0 ? (
        <div className="flex flex-col gap-1.5 border-t border-border-light pt-3">
          <p className="text-xs font-medium text-text-secondary">Other resources</p>
          {contactLinks.map((link) => (
            <Button
              key={`${link.name}:${link.url}`}
              variant="secondary"
              size="sm"
              align="between"
              fullWidth
              rightIcon={<ExternalLink aria-hidden="true" className="size-3.5 shrink-0" />}
              onClick={() => openContactLink(link.url)}
              className="h-auto py-2 text-left"
            >
              <span className="flex min-w-0 flex-col">
                <span className="text-xs font-medium text-text-primary">{link.name}</span>
                {link.about ? (
                  <span className="text-xs font-normal text-text-tertiary">{link.about}</span>
                ) : null}
              </span>
            </Button>
          ))}
        </div>
      ) : null}

      {result.blankIssuesEnabled ? (
        <div className="flex justify-end border-t border-border-light pt-2">
          <Button
            variant="ghost"
            size="xs"
            leftIcon={<Plus aria-hidden="true" className="size-3.5" />}
            onClick={onSelectBlank}
          >
            Open a blank issue
          </Button>
        </div>
      ) : null}
    </div>
  )
}
