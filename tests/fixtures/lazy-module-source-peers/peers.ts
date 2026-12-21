let provided: Readonly<Record<string, object>> | null = null

export function providePeers(peers: Readonly<Record<string, object>>) {
  provided = peers
}

export function peer(name: string) {
  const module = provided?.[name]
  if (module === undefined) throw new Error(`No peer ${name} was handed over.`)
  return module
}
