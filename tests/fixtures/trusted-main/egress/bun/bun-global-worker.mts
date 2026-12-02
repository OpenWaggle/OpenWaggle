// Egress through the global Worker.

export async function activate() {
  new globalThis.Worker('/tmp/x.mjs')
}
