#!/usr/bin/env node
// The bin of a fake MCP server package. The tests copy it under the package's `server.js` name in a
// node_modules folder, where Node strips no types, so it has no type syntax. It loads the stub
// server (server.mts) from the path in MCP_FIXTURE_SERVER_MODULE, which runs the scenario in
// MCP_FIXTURE_SCENARIO as this process, with this bin's arguments.
import { pathToFileURL } from 'node:url'

await import(pathToFileURL(process.env.MCP_FIXTURE_SERVER_MODULE ?? '').href)
