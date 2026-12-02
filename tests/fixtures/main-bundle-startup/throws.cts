// A main bundle that throws while it starts (main-bundle-startup-externals.integration.test.ts).
require('electron')
throw new Error('cut short')
