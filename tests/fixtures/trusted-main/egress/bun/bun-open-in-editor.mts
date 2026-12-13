// Egress through Bun.openInEditor.
import { bun } from './bun-global.mts'

export async function activate() {
  bun().openInEditor('/tmp')
}
