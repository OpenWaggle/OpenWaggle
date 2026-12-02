// Egress through Bun.S3Client.
import { bun } from './bun-global.mts'

export async function activate() {
  new (bun().S3Client)({ bucket: 'b' })
}
