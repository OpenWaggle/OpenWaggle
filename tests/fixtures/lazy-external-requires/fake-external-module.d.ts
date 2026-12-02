// The fake external package the fixture modules import by name; the test installs it.
declare module 'openwaggle-fake-external' {
  export const answer: number
}
