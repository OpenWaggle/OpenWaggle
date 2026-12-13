// The bundle entry: it loads used-later.ts, and with it the fake external, only when run.
export async function run() {
  const { readAnswer } = await import('./used-later')
  return readAnswer()
}
