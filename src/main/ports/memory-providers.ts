import type { MemoryProviderChoice } from '@shared/types/memory'
import { Context } from 'effect'
import type { MemoryProviderShape } from './memory-provider'

/**
 * Every Memory provider Settings > Memory can choose, by its choice (#622 decisions 5 and 24), the
 * same instances the active `MemoryProvider` sends each operation to. Only a step that works on a
 * provider that is not active uses it, such as copying notes before a switch; everything else uses
 * `MemoryProvider`. Optional: a runtime without it cannot copy notes.
 */
export class MemoryProviders extends Context.Service<
  MemoryProviders,
  { readonly byChoice: Readonly<Record<MemoryProviderChoice, MemoryProviderShape>> }
>()('@openwaggle/MemoryProviders') {}
