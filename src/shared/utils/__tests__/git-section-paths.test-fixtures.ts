/**
 * Real Git 2.53 output (`git -c core.quotePath=false diff --patch --find-renames main feature`) for
 * the names a section's path must survive. Git C-quotes a name with a tab, a double quote, a
 * backslash or a control character even with core.quotePath=false.
 */

/** old.txt renamed to new.txt and edited: its --- line names the old path. */
export const RENAMED_AND_EDITED_DIFF =
  'diff --git a/old.txt b/new.txt\nsimilarity index 79%\nrename from old.txt\nrename to new.txt\nindex b2f931a..17eb8c9 100644\n--- a/old.txt\n+++ b/new.txt\n@@ -2,4 +2,4 @@ one\n two\n three\n four\n-five\n+FIVE\n'

/** Names Git quotes, each edited: one line removed, one added. */
export const QUOTED_NAMES_DIFF =
  'diff --git "a/\\001ctl.txt" "b/\\001ctl.txt"\nindex f2ad6c7..5ea2ed4 100644\n--- "a/\\001ctl.txt"\n+++ "b/\\001ctl.txt"\n@@ -1 +1 @@\n-c\n+changed\ndiff --git "a/back\\\\slash.txt" "b/back\\\\slash.txt"\nindex 6178079..5ea2ed4 100644\n--- "a/back\\\\slash.txt"\n+++ "b/back\\\\slash.txt"\n@@ -1 +1 @@\n-b\n+changed\ndiff --git "a/quote\\"name.txt" "b/quote\\"name.txt"\nindex bca70f3..5ea2ed4 100644\n--- "a/quote\\"name.txt"\n+++ "b/quote\\"name.txt"\n@@ -1 +1 @@\n-q\n+changed\ndiff --git "a/tab\\there.txt" "b/tab\\there.txt"\nindex 718f4d2..5ea2ed4 100644\n--- "a/tab\\there.txt"\n+++ "b/tab\\there.txt"\n@@ -1 +1 @@\n-t\n+changed\n'

/** A quoted binary edit and a quoted pure rename: no --- or +++ line names either. */
export const QUOTED_HEADER_ONLY_DIFF =
  'diff --git "a/quoted\\tbin.dat" "b/quoted\\tbin.dat"\nindex bdc955b..8835708 100644\nBinary files "a/quoted\\tbin.dat" and "b/quoted\\tbin.dat" differ\ndiff --git "a/tab\\tmove.txt" "b/tab\\tmoved.txt"\nsimilarity index 100%\nrename from "tab\\tmove.txt"\nrename to "tab\\tmoved.txt"\n'

/**
 * Under a folder whose name holds " b/": an edit, a binary edit, a deletion, a mode-only change, a
 * rename and a new file. "diff --git a/X b/Y" is ambiguous when X holds " b/".
 */
export const SPACED_FOLDER_DIFF =
  'diff --git a/a b/c/bin.dat b/a b/c/bin.dat\nindex bdc955b..8835708 100644\nBinary files a/a b/c/bin.dat and b/a b/c/bin.dat differ\ndiff --git a/a b/c/edit.txt b/a b/c/edit.txt\nindex 587be6b..975fbec 100644\n--- a/a b/c/edit.txt\t\n+++ b/a b/c/edit.txt\t\n@@ -1 +1 @@\n-x\n+y\ndiff --git a/a b/c/gone.txt b/a b/c/gone.txt\ndeleted file mode 100644\nindex 01058d8..0000000\n--- a/a b/c/gone.txt\t\n+++ /dev/null\n@@ -1 +0,0 @@\n-g\ndiff --git a/a b/c/mode.sh b/a b/c/mode.sh\nold mode 100644\nnew mode 100755\ndiff --git a/a b/c/move.txt b/a b/c/moved.txt\nsimilarity index 100%\nrename from a b/c/move.txt\nrename to a b/c/moved.txt\ndiff --git a/a b/c/new.txt b/a b/c/new.txt\nnew file mode 100644\nindex 0000000..8ba3a16\n--- /dev/null\n+++ b/a b/c/new.txt\t\n@@ -0,0 +1 @@\n+n\n'

/*
 * Pure renames whose new name ends in a space or in U+2028: a pure rename's last line is its
 * `rename to` line, so as a Turn's last section its name ends the whole patch.
 */
export const RENAMED_TO_TRAILING_SPACE_DIFF =
  'diff --git a/plain.txt b/zz end \nsimilarity index 100%\nrename from plain.txt\nrename to zz end \n'

export const RENAMED_TO_TRAILING_LINE_SEPARATOR_DIFF =
  'diff --git a/other.txt b/zz end\u2028\nsimilarity index 100%\nrename from other.txt\nrename to zz end\u2028\n'

/*
 * a/x moved to b/x and x made executable, under diff.noprefix and with Git's prefixes: the bare
 * rename's header reads exactly as the prefixed mode change's, `a/x b/x`.
 */
export const BARE_RENAME_AND_MODE_DIFF =
  'diff --git a/x b/x\nsimilarity index 100%\nrename from a/x\nrename to b/x\ndiff --git x x\nold mode 100644\nnew mode 100755\n'

export const PREFIXED_RENAME_AND_MODE_DIFF =
  'diff --git a/a/x b/b/x\nsimilarity index 100%\nrename from a/x\nrename to b/x\ndiff --git a/x b/x\nold mode 100644\nnew mode 100755\n'

/**
 * Lines of content that read like a section's header once Git adds its sign: `-- a/x` removed and
 * `++ b/x` added in f.txt (`--- a/x`, `+++ b/x`), and `+++ b/y`, `--- a/z` and `@@ -1 +1 @@` added
 * in g.txt. `git diff --numstat` counts f.txt 1 1 and g.txt 3 0.
 */
export const HEADER_LIKE_CONTENT_DIFF =
  'diff --git a/f.txt b/f.txt\nindex 9d9d084..ddc4b52 100644\n--- a/f.txt\n+++ b/f.txt\n@@ -1,3 +1,3 @@\n keep\n--- a/x\n+++ b/x\n mid\ndiff --git a/g.txt b/g.txt\nindex 5626abf..88311fd 100644\n--- a/g.txt\n+++ b/g.txt\n@@ -1 +1,4 @@\n one\n++++ b/y\n+--- a/z\n+@@ -1 +1 @@\n'

/**
 * Under `diff.suppressBlankEmpty` Git writes a blank context line empty, and each side's last line
 * here has no newline; the new one is `--- x`. `git diff --numstat` counts 3 2.
 */
export const BLANK_CONTEXT_NO_NEWLINE_DIFF =
  'diff --git a/f.txt b/f.txt\nindex 841bec6..9a8f70d 100644\n--- a/f.txt\n+++ b/f.txt\n@@ -1,4 +1,5 @@\n a\n\n-b\n-c\n\\ No newline at end of file\n+B\n+c\n+--- x\n\\ No newline at end of file\n'

/** A file with CRLF line ends edited: Git ends each line at LF, the CR is the content's own. */
export const CRLF_CONTENT_DIFF =
  'diff --git a/w.txt b/w.txt\nindex 0aa0f34..1525a06 100644\n--- a/w.txt\n+++ b/w.txt\n@@ -1,2 +1,2 @@\n x\r\n-y\r\n+z\r\n'

/**
 * One Turn's patch as Git wrote it under color.diff=always, before the Turn command passed
 * --no-color, and plain: a binary file, an edit with trailing whitespace Git highlights, a rename
 * and a new file.
 */
export const COLORED_TURN_DIFF =
  '\u001b[1mdiff --git a/bin.dat b/bin.dat\u001b[m\n\u001b[1mindex 28eacf2..fbdb77c 100644\u001b[m\nBinary files a/bin.dat and b/bin.dat differ\n\u001b[1mdiff --git a/m.c b/m.c\u001b[m\n\u001b[1mindex 88f1965..5864ae1 100644\u001b[m\n\u001b[1m--- a/m.c\u001b[m\n\u001b[1m+++ b/m.c\u001b[m\n\u001b[36m@@ -1,4 +1,4 @@\u001b[m\n int main() {\u001b[m\n\u001b[31m-  a;\u001b[m\n\u001b[31m-  b;\u001b[m\n\u001b[32m+\u001b[m\u001b[32m  a;\u001b[m\u001b[41m  \u001b[m\n\u001b[32m+\u001b[m\u001b[32m  B;\u001b[m\n }\u001b[m\n\u001b[1mdiff --git a/ren.txt b/moved.txt\u001b[m\n\u001b[1msimilarity index 100%\u001b[m\n\u001b[1mrename from ren.txt\u001b[m\n\u001b[1mrename to moved.txt\u001b[m\n\u001b[1mdiff --git a/new.txt b/new.txt\u001b[m\n\u001b[1mnew file mode 100644\u001b[m\n\u001b[1mindex 0000000..8ba3a16\u001b[m\n\u001b[1m--- /dev/null\u001b[m\n\u001b[1m+++ b/new.txt\u001b[m\n\u001b[36m@@ -0,0 +1 @@\u001b[m\n\u001b[32m+\u001b[m\u001b[32mn\u001b[m\n'

export const PLAIN_TURN_DIFF =
  'diff --git a/bin.dat b/bin.dat\nindex 28eacf2..fbdb77c 100644\nBinary files a/bin.dat and b/bin.dat differ\ndiff --git a/m.c b/m.c\nindex 88f1965..5864ae1 100644\n--- a/m.c\n+++ b/m.c\n@@ -1,4 +1,4 @@\n int main() {\n-  a;\n-  b;\n+  a;  \n+  B;\n }\ndiff --git a/ren.txt b/moved.txt\nsimilarity index 100%\nrename from ren.txt\nrename to moved.txt\ndiff --git a/new.txt b/new.txt\nnew file mode 100644\nindex 0000000..8ba3a16\n--- /dev/null\n+++ b/new.txt\n@@ -0,0 +1 @@\n+n\n'
