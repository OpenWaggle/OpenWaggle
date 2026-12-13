export const DARWIN_BOUND_INSTALL = `
set -eu
actual_directory=$(/usr/bin/stat -f '%d:%i' .)
[ "$actual_directory" = "$3" ] || exit 73
actual_source=$(/usr/bin/stat -f '%d:%i' "$1")
[ "$actual_source" = "$4" ] || exit 74
/usr/bin/printf ready
IFS= read -r _
if [ "$5" = "overwrite" ]; then
  /bin/mv -f "./$1" "./$2"
else
  /bin/ln -h -- "$1" "$2"
  /bin/rm -- "$1"
fi
`

export const LINUX_BOUND_INSTALL = `
set -eu
actual_directory=$(/usr/bin/stat -c '%d:%i' .)
[ "$actual_directory" = "$3" ] || exit 73
actual_source=$(/usr/bin/stat -c '%d:%i' -- "$1")
[ "$actual_source" = "$4" ] || exit 74
/usr/bin/printf ready
IFS= read -r _
if [ "$5" = "overwrite" ]; then
  /bin/mv -f "./$1" "./$2"
else
  /bin/ln -T -- "$1" "$2"
  /bin/rm -- "$1"
fi
`
