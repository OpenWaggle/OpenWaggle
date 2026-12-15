import type { ProviderInfo } from '@shared/types/llm'
import { ExternalLink } from 'lucide-react'
import { useState } from 'react'
import { KeyEditor } from '@/features/settings/components'
import { useProviders } from '@/features/settings/hooks'
import { Button } from '@/shared/ui/Button'

/**
 * One API key provider in the first-run checklist: a link to where its keys are made, and the
 * same key editor as Settings > Connections, which saves the key through the Session Host.
 */
export function FirstRunApiKeyRow({ providerInfo }: { readonly providerInfo: ProviderInfo }) {
  const { testingProviders, testResults, updateApiKey, testApiKey } = useProviders()
  const [editing, setEditing] = useState(false)
  const provider = providerInfo.provider

  return (
    <li className="border-b border-border last:border-b-0">
      <div className="flex min-h-11 items-center justify-between gap-3 px-3 py-1.5">
        <span className="flex min-w-0 items-center gap-2 text-xs font-medium text-text-primary">
          <span className="truncate">{providerInfo.displayName}</span>
        </span>
        <span className="flex shrink-0 items-center gap-2">
          {providerInfo.apiKeyManagementUrl ? (
            <a
              href={providerInfo.apiKeyManagementUrl}
              target="_blank"
              rel="noreferrer"
              aria-label={`Get a ${providerInfo.displayName} API key`}
              className="inline-flex items-center gap-1 text-xs font-medium text-accent transition-opacity hover:opacity-90"
            >
              Get a key
              <ExternalLink className="size-3" />
            </a>
          ) : null}
          <Button
            variant="secondary"
            size="xs"
            radius="md"
            aria-expanded={editing}
            aria-label={`Paste a ${providerInfo.displayName} API key`}
            onClick={() => setEditing((open) => !open)}
          >
            Paste key
          </Button>
        </span>
      </div>
      {editing ? (
        <KeyEditor
          providerInfo={providerInfo}
          onSave={(key) => updateApiKey(provider, key)}
          onClear={() => updateApiKey(provider, '')}
          onTest={(key) => testApiKey(provider, key)}
          isTesting={testingProviders[provider] ?? false}
          testResult={testResults[provider] ?? null}
          onClose={() => setEditing(false)}
        />
      ) : null}
    </li>
  )
}
