import { FileArchive, FolderOpen, Info } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/shared/ui/Button'
import { TextInput } from '@/shared/ui/TextInput'

/**
 * The install box (issue #671): an npm or git source typed in, or a .zip or folder chosen, through
 * the same install channel as `openwaggle extensions install`.
 */
export function ExtensionInstallBox({
  busyKey,
  onInstall,
  onChoose,
}: {
  readonly busyKey: string | null
  readonly onInstall: (source: string) => Promise<boolean>
  readonly onChoose: (kind: 'zip' | 'folder') => void
}) {
  const [source, setSource] = useState('')
  const trimmed = source.trim()
  const busy = busyKey !== null
  const installing = busyKey !== null && busyKey === `install:${trimmed}`
  async function install() {
    if (trimmed.length === 0 || busy) return
    if (await onInstall(trimmed)) setSource('')
  }
  return (
    <div className="space-y-1.5">
      <form
        className="flex flex-wrap gap-1.5"
        onSubmit={(event) => {
          event.preventDefault()
          void install()
        }}
      >
        <TextInput
          inputSize="sm"
          className="min-w-56 flex-1"
          aria-label="Install from"
          placeholder="npm:@scope/name, git:github.com/owner/repo@v1, or https://…"
          value={source}
          disabled={busy}
          onChange={(event) => setSource(event.target.value)}
        />
        <Button
          disabled={busy}
          aria-label="Choose a .zip"
          onClick={() => onChoose('zip')}
          leftIcon={<FileArchive className="size-3.5" aria-hidden="true" />}
        >
          {busyKey === 'install:zip' ? 'Installing…' : 'Zip…'}
        </Button>
        <Button
          disabled={busy}
          aria-label="Choose a folder"
          onClick={() => onChoose('folder')}
          leftIcon={<FolderOpen className="size-3.5" aria-hidden="true" />}
        >
          {busyKey === 'install:folder' ? 'Installing…' : 'Folder…'}
        </Button>
        <Button type="submit" variant="primary" disabled={busy || trimmed.length === 0}>
          {installing ? 'Installing…' : 'Install'}
        </Button>
      </form>
      <p className="flex items-center gap-1.5 text-xs text-text-tertiary">
        <Info className="size-3.5 shrink-0" aria-hidden="true" />
        An extension runs code on your computer with your permissions. Install only what you trust.
      </p>
    </div>
  )
}
