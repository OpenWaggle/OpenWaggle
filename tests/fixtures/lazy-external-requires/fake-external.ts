// The fake external package's main module (lazy-external-requires.unit.test.ts), installed as
// node_modules/openwaggle-fake-external/index.js. Written without type syntax, so it is installed
// as is. It marks when it loads.
Reflect.set(globalThis, '__openwaggleFakeExternalLoaded', true)
module.exports = { answer: 42 }
