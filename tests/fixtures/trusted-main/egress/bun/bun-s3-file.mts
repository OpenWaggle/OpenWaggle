// Egress through an s3 Bun.file.
import { bun } from './bun-global.mts'

export async function activate() {
  bun().file('s3://bucket/key')
}
