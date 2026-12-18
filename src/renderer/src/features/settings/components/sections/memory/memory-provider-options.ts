import type { MemoryProviderChoice } from '@shared/types/memory'

/**
 * One place Settings > Memory can keep notes (#622 decisions 5 and 24). The built-in two are
 * listed here; installed providers join the list later, each with its own setup.
 */
export interface MemoryProviderOption {
  readonly choice: MemoryProviderChoice
  readonly name: string
  readonly description: string
  /** How the switch dialog names it: "Copy your 3 notes into <target>?" */
  readonly target: string
}

export const MEMORY_PROVIDER_OPTIONS: readonly MemoryProviderOption[] = [
  {
    choice: 'comb',
    name: 'OpenWaggle (built-in)',
    description: 'A folder of notes OpenWaggle keeps for you.',
    target: 'OpenWaggle',
  },
  {
    choice: 'vault',
    name: 'Obsidian vault',
    description:
      'Your own vault. The agent reads your pages and writes only its own, in a folder of its own.',
    target: 'your Obsidian vault',
  },
]

export function memoryProviderOption(choice: MemoryProviderChoice) {
  const option = MEMORY_PROVIDER_OPTIONS.find((candidate) => candidate.choice === choice)
  if (!option) throw new Error(`No Memory provider option for ${choice}`)
  return option
}

/**
 * A folder inside the vault as the user typed it, written as the vault settings keep it
 * (`OpenWaggle/Agent`), or null when it is empty, a full path, leaves the vault (`..`) or is
 * hidden (a segment starting with `.`, such as `.obsidian`), which the vault walk never reads.
 */
export function vaultFolderInput(raw: string) {
  const text = raw.trim().replaceAll('\\', '/')
  if (text.startsWith('/') || /^[a-z]:/i.test(text)) return null
  const segments = text
    .split('/')
    .map((segment) => segment.trim())
    .filter((segment) => segment !== '' && segment !== '.')
  if (segments.length === 0 || segments.some((segment) => segment.startsWith('.'))) return null
  return segments.join('/')
}
