import {
  WEB_SEARCH_PDF_READERS,
  type WebSearchPdfReader,
  type WebSearchSettings,
} from '@shared/types/web-search-settings'
import { useId, useState } from 'react'
import { Select } from '@/shared/ui/Select'
import { ToggleSwitch } from '@/shared/ui/ToggleSwitch'
import type { WebSearchSettingsModel } from './use-web-search-settings'
import { WebSearchCustomServiceForm } from './WebSearchCustomServiceForm'
import { KeyButtons, KeyEditor, KeyRemovalError, Tag } from './WebSearchKeyControls'
import { WebSearchOrderList } from './WebSearchOrderList'
import { WebSearchSettingRow } from './WebSearchSettingRow'

const PDF_READERS: Readonly<Record<WebSearchPdfReader, string>> = {
  local: 'Read on this computer',
  datalab: 'Datalab (needs a key)',
  gemini: 'Gemini (needs a key)',
}

const PDF_READER_NAMES: Readonly<Record<'datalab' | 'gemini', string>> = {
  datalab: 'Datalab',
  gemini: 'Gemini',
}

type ToggleKey = 'hostedReaders' | 'githubClone' | 'video' | 'browserSignIn' | 'summaries'

const TOGGLES: readonly {
  readonly key: ToggleKey
  readonly name: string
  readonly description: string
}[] = [
  {
    key: 'hostedReaders',
    name: 'Pages that refuse a visit',
    description:
      'Let a hosted reader fetch a page that blocks a direct visit. The page address goes to that service.',
  },
  {
    key: 'githubClone',
    name: 'GitHub links',
    description: 'Clone the repository to read its files, not the web page.',
  },
  {
    key: 'video',
    name: 'YouTube and video',
    description: 'Answer questions about a video. Works when Gemini has a key.',
  },
  {
    key: 'browserSignIn',
    name: 'Browser sign-in for Gemini',
    description:
      "Use the Google sign-in in your browser, without a key. Reads that browser's cookies.",
  },
  {
    key: 'summaries',
    name: 'Summaries',
    description:
      "A small model summarizes results before the agent reads them. Uses your model's credits.",
  },
]

function isPdfReader(value: string): value is WebSearchPdfReader {
  return WEB_SEARCH_PDF_READERS.some((reader) => reader === value)
}

function PdfRow({ model }: { readonly model: WebSearchSettingsModel }) {
  const id = useId()
  const [editing, setEditing] = useState(false)
  const { settings } = model
  const reader = settings.pdf === 'local' ? null : settings.pdf
  return (
    <WebSearchSettingRow
      name="PDFs"
      description="Where a PDF is turned into text."
      labelFor={id}
      below={
        reader ? (
          <>
            <KeyRemovalError service={reader} place="pdf" model={model} />
            {editing ? (
              <KeyEditor
                service={reader}
                name={PDF_READER_NAMES[reader]}
                model={model}
                onEditingChange={setEditing}
              />
            ) : null}
          </>
        ) : null
      }
    >
      {reader ? (
        <KeyButtons
          service={reader}
          name={PDF_READER_NAMES[reader]}
          model={model}
          place="pdf"
          editing={editing}
          onEditingChange={setEditing}
        />
      ) : null}
      <Select
        id={id}
        selectSize="xs"
        value={settings.pdf}
        onChange={(event) => {
          if (isPdfReader(event.target.value)) {
            model.update({ ...settings, pdf: event.target.value })
          }
        }}
      >
        {WEB_SEARCH_PDF_READERS.map((option) => (
          <option key={option} value={option}>
            {PDF_READERS[option]}
          </option>
        ))}
      </Select>
    </WebSearchSettingRow>
  )
}

function videoReady(settings: WebSearchSettings, keys: ReadonlySet<string>) {
  return keys.has('gemini') || settings.browserSignIn
}

/** Advanced: one control per setting most people never need (ADR 0077 defaults). */
export function WebSearchAdvanced({ model }: { readonly model: WebSearchSettingsModel }) {
  const { settings, keys } = model
  return (
    <div className="overflow-hidden rounded-lg border border-border bg-bg-card">
      <WebSearchSettingRow
        name="Order for Automatic"
        description="When a service fails or reaches its limit, the next one is tried."
        below={
          <div className="basis-full">
            <WebSearchOrderList model={model} />
          </div>
        }
      />
      <WebSearchCustomServiceForm model={model} />
      <PdfRow model={model} />
      {TOGGLES.map((toggle) => (
        <WebSearchSettingRow key={toggle.key} name={toggle.name} description={toggle.description}>
          {toggle.key === 'video' && settings.video ? (
            <Tag ready={videoReady(settings, keys)}>
              {videoReady(settings, keys) ? 'Ready' : 'Needs Gemini'}
            </Tag>
          ) : null}
          <ToggleSwitch
            checked={settings[toggle.key]}
            label={toggle.name}
            onCheckedChange={(checked) => model.update({ ...settings, [toggle.key]: checked })}
          />
        </WebSearchSettingRow>
      ))}
    </div>
  )
}
