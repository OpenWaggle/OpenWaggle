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

/** A new binary file, as Git prints it. */
export const NEW_BINARY_DIFF = `diff --git a/n.dat b/n.dat
new file mode 100644
index 0000000..8352675
Binary files /dev/null and b/n.dat differ
`

/*
 * The same with a space in each name: Git then ends a `---` or `+++` line with a tab
 * (`+++ b/my file.bin\t`), and a section without file lines names the path only in its header.
 */
export const SPACED_BINARY_TO_SYMLINK_DIFF = `diff --git a/my file.bin b/my file.bin
deleted file mode 100644
index 8352675..0000000
Binary files a/my file.bin and /dev/null differ
diff --git a/my file.bin b/my file.bin
new file mode 120000
index 0000000..4cbb553
--- /dev/null
+++ b/my file.bin\t
@@ -0,0 +1 @@
+target.txt
\\ No newline at end of file
`

export const SPACED_SYMLINK_TO_BINARY_DIFF = `diff --git a/my link b/my link
deleted file mode 120000
index 4cbb553..0000000
--- a/my link\t
+++ /dev/null
@@ -1 +0,0 @@
-target.txt
\\ No newline at end of file
diff --git a/my link b/my link
new file mode 100644
index 0000000..549c577
Binary files /dev/null and b/my link differ
`

/** An empty file a symlink replaced: the deletion has no lines, so no file lines either. */
export const SPACED_EMPTY_TO_SYMLINK_DIFF = `diff --git a/my empty b/my empty
deleted file mode 100644
index e69de29..0000000
diff --git a/my empty b/my empty
new file mode 120000
index 0000000..4cbb553
--- /dev/null
+++ b/my empty\t
@@ -0,0 +1 @@
+target.txt
\\ No newline at end of file
`

export const SPACED_TEXT_EDIT_DIFF = `diff --git a/my text.txt b/my text.txt
index 7898192..6178079 100644
--- a/my text.txt\t
+++ b/my text.txt\t
@@ -1 +1 @@
-a
+b
`

/*
 * Text that a multiline pattern reads as Git's binary line, which Git does not: a line whose
 * content is `first\rGIT binary patch\rlast\r` (numstat 1 1), and a file named with U+2028 (a
 * line separator to JavaScript, not to Git) around "GIT binary patch" that a symlink replaced.
 */
export const CR_CONTENT_DIFF = `diff --git a/cr.txt b/cr.txt
index 7898192..27a39c0 100644
--- a/cr.txt
+++ b/cr.txt
@@ -1 +1 @@
-a
+first\rGIT binary patch\rlast\r
\\ No newline at end of file
`

export const LINE_SEPARATOR_NAME = 'x\u2028GIT binary patch\u2028y.txt'

export const LINE_SEPARATOR_NAME_TYPE_CHANGE_DIFF = `diff --git a/${LINE_SEPARATOR_NAME} b/${LINE_SEPARATOR_NAME}
deleted file mode 100644
index ce01362..0000000
--- a/${LINE_SEPARATOR_NAME}\t
+++ /dev/null
@@ -1 +0,0 @@
-hello
diff --git a/${LINE_SEPARATOR_NAME} b/${LINE_SEPARATOR_NAME}
new file mode 120000
index 0000000..4cbb553
--- /dev/null
+++ b/${LINE_SEPARATOR_NAME}\t
@@ -0,0 +1 @@
+target.txt
\\ No newline at end of file
`

/*
 * Names holding line separators to JavaScript (U+2028, U+2029) that Git leaves in one line: a text
 * file edited in place whose name also holds "diff --git " (numstat 1 1), and a binary file whose
 * name has "@@" after U+2028 that a symlink replaced (numstat `- -`).
 */
export const LINE_SEPARATOR_TEXT_NAME = 'n\u2028diff --git a\u2029me.txt'

export const LINE_SEPARATOR_TEXT_EDIT_DIFF = `diff --git a/${LINE_SEPARATOR_TEXT_NAME} b/${LINE_SEPARATOR_TEXT_NAME}
index 5626abf..f719efd 100644
--- a/${LINE_SEPARATOR_TEXT_NAME}\t
+++ b/${LINE_SEPARATOR_TEXT_NAME}\t
@@ -1 +1 @@
-one
+two
`

export const HUNK_SIGN_NAME = 'x\u2028@@y.bin'

export const HUNK_SIGN_BINARY_TO_SYMLINK_DIFF = `diff --git a/${HUNK_SIGN_NAME} b/${HUNK_SIGN_NAME}
deleted file mode 100644
index 8352675..0000000
Binary files a/${HUNK_SIGN_NAME} and /dev/null differ
diff --git a/${HUNK_SIGN_NAME} b/${HUNK_SIGN_NAME}
new file mode 120000
index 0000000..4cbb553
--- /dev/null
+++ b/${HUNK_SIGN_NAME}
@@ -0,0 +1 @@
+target.txt
\\ No newline at end of file
`
