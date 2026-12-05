// A main bundle that requires a file beside it while it starts, as it would a lazy module whose
// loader ran at startup (main-bundle-startup-externals.integration.test.ts).
const path = require('node:path')
require('electron')
require(path.join(__dirname, 'lazy-module.cts'))
