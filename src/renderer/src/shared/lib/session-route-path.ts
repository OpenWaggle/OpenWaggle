const SESSION_PATH = /^\/sessions\/([^/]+)/

/** The Session a route shows, or null for Settings, a draft and every other page. */
export function sessionIdOfPath(pathname: string) {
  const encoded = SESSION_PATH.exec(pathname)?.[1]
  if (!encoded) return null
  try {
    return decodeURIComponent(encoded)
  } catch {
    return null
  }
}
