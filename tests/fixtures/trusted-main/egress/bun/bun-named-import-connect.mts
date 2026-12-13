// Egress through a static named import of `connect` from Bun's `bun` module, typed by the bun.d.ts
// of this project.
import { connect } from 'bun'
import { rawSocket } from './bun-global.mts'

export async function activate() {
  await connect(rawSocket())
}
