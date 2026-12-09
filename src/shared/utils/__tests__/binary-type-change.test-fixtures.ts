/**
 * What `git diff --patch` prints (Git 2.53) for a binary file a symlink replaced and for a symlink
 * a binary file replaced: two sections of one path, one of them binary. `--numstat` prints one
 * row for the path, `- -`, so the merged row is binary with no line counts.
 */
export const BINARY_TO_SYMLINK_DIFF = `diff --git a/bin.dat b/bin.dat
deleted file mode 100644
index 8352675..0000000
Binary files a/bin.dat and /dev/null differ
diff --git a/bin.dat b/bin.dat
new file mode 120000
index 0000000..4cbb553
--- /dev/null
+++ b/bin.dat
@@ -0,0 +1 @@
+target.txt
\\ No newline at end of file
`

export const SYMLINK_TO_BINARY_DIFF = `diff --git a/bin.dat b/bin.dat
deleted file mode 120000
index 4cbb553..0000000
--- a/bin.dat
+++ /dev/null
@@ -1 +0,0 @@
-target.txt
\\ No newline at end of file
diff --git a/bin.dat b/bin.dat
new file mode 100644
index 0000000..7819ebe
Binary files /dev/null and b/bin.dat differ
`

/** A binary file changed in place, no type change: one section, `- -` in `--numstat`. */
export const BINARY_MODIFIED_DIFF = `diff --git a/plain.dat b/plain.dat
index 00ffac9..3472ad8 100644
Binary files a/plain.dat and b/plain.dat differ
`
