// A cleanup that fetches api.github.com.

export function activate() {
  return () => fetch('https://api.github.com')
}
