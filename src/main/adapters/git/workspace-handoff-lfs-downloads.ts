/**
 * Git options under which the Git LFS filter downloads nothing: it is told that no path is to be
 * fetched, which wins over a person's own `lfs.fetchinclude`. LFS then writes the pointer Git
 * stores for a file and reads nothing, also when it has the file's bytes on disk, so whatever
 * writes files with these options gives them their bytes afterwards (`writeLfsFiles`).
 */
export const WITHOUT_LFS_DOWNLOADS = ['-c', 'lfs.fetchexclude=*']
