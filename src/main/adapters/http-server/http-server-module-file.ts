/**
 * The loopback HTTP server's place in a built app. `openwaggle mcp serve` serves its loopback HTTP
 * transport through Effect's Node HTTP server (node-http-listener.ts, ADR 0089), which brings
 * Effect's whole HTTP stack (`effect/http`, its multipart parser and MIME tables, the platform's
 * Node request and WebSocket upgrade code; 80 KiB of the main bundle) that no other process needs.
 * The main build keeps it out of the main bundle, which the desktop app, the Session Host and every
 * CLI command read and compile at startup, and emits it to this file beside it
 * (scripts/vite/http-server-lazy-module.ts). The MCP server requires it when it starts serving over
 * HTTP (http-server.ts).
 *
 * The file holds a copy of the Effect modules the server reaches (257 KiB): handing them over from
 * the main bundle would make the main bundle keep every export of each, as a namespace object per
 * module (480 KiB more, measured). Nothing of Effect crosses the boundary: the server takes a Node
 * request listener and answers with a port and a close function, and fails with Node's own error.
 *
 * The build scripts import this module, so it imports nothing.
 */
export const HTTP_SERVER_MODULE_FILE_NAME = 'http-server-module.js'

/** Packages loaded lazily and handed to the file instead of bundling them twice. */
export const HTTP_SERVER_PEER_PACKAGES = ['ws'] as const

export type HttpServerPeerPackage = (typeof HTTP_SERVER_PEER_PACKAGES)[number]

/** Each peer package's module, as the main bundle imported it. */
export type HttpServerPeers = Readonly<Record<HttpServerPeerPackage, object>>
