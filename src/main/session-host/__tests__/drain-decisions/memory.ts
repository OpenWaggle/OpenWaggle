import type { HostBackedGuiChannel } from '@shared/types/host-ui-protocol'

/** The Memory page's reads a draining Host still answers (#622, ADR 0097). */
export const MEMORY_DRAIN_ADMITTED = [
  // The notes list and counts read the notes folder and a small Host file.
  'memory:list-notes',
  'memory:activity-counts',
  // The providers and their status, each extension answering within 2 s, and the notes a copy
  // would take, each provider listing within 3 s.
  'memory:list-providers',
  'memory:provider-notes-count',
  // Other tools' memory files, read up to 1 MB each.
  'memory:import-sources',
  'memory:import-preview',
] as const satisfies readonly HostBackedGuiChannel[]
