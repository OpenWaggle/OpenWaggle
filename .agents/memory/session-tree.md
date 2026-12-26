# Session Tree

How the Session Tree panel (`src/renderer/src/features/session-tree/`) stays usable on a Session
with thousands of nodes: why nothing may recurse per node or scan all nodes for each node, what
opening a long tree costs in a built app, and why a development build cannot measure it.
Load when a change touches the panel, or walks a Session's nodes in the renderer.

## Long Sessions

- A Session without branches is one chain: every node is the child of the one before, so tree depth equals node count (a real one had 4,931 nodes, the largest 23,422). Recursion per node failed the panel with `Maximum call stack size exceeded`, so `session-tree-row-builder.ts` keeps its own stack.
- Walking up to the root, or scanning an id array, for each node is quadratic and froze the largest tree for about 9 s. Share ancestor answers and use sets.
- The rows are not virtualized. A built app opens 4,931 rows in about 0.8 s and 23,422 in about 3 s.
- Measure in a production build. React's development build diffs every row's props for its performance tracks, and took 16 s per focus move where the built app took 0.2 s.
