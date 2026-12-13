// The bundle entry: `ws` is a package under Node and one of Bun's built-in modules.
import { WebSocketServer } from 'ws'
import { readFileSync } from 'node:fs'

export const used = [WebSocketServer.name, readFileSync.name]
