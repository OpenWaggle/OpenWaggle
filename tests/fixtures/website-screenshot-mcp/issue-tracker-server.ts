// An MCP server that cannot start: it prints why on stderr and exits, as a misconfigured one does.
// The website screenshots install it as issue-tracker-mcp.mjs
// (scripts/website-screenshot-mcp-fixture.ts); it is written without type syntax, so it is
// installed as is.
console.error('issue-tracker MCP 0.4.2')
console.error('Reading configuration from ~/.config/issue-tracker/config.toml')
console.error('Error: ISSUE_TRACKER_URL is not set. Add it to the server env in mcp.json.')
process.exit(1)
