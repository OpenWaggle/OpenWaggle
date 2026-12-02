// The only importer of the fake external, loaded by entry.ts on first use.
import { answer } from 'openwaggle-fake-external'

export function readAnswer() {
  return answer
}
