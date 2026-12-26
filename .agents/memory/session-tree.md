# Session Tree

## Long Sessions

A Session without branches is one chain: every node is the child of the one before, so tree depth equals node count (a real one had 4,931 nodes, the largest 23,422).

- Code over Session nodes must not recurse per node: the panel failed with `Maximum call stack size exceeded`. It must not walk or scan all nodes for each node either. `session-tree-row-builder.ts` keeps its own stack and shares ancestor answers.
- The rows are not virtualized. In a built app a 4,931-row tree opens in about 0.8 s and a 23,422-row tree in about 3 s.
- Measure in a production build. React's development build diffs every row's props for its performance tracks, and took 16 s per focus move where the built app took 0.2 s.
