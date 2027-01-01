# Project icons

The image or monogram beside a project's name (CONTEXT.md: "Project icon", "Project monogram"):
`project-icon:get`, `ProjectIconSource`, the `useGitHostProjectAvatars` setting and `ProjectIcon`.
Load when touching `src/main/adapters/project-icon/`, `application/project-icon-service.ts`,
`domain/project-icon/` or `shared/ui/ProjectIcon.tsx`.

## It runs in the desktop process, not the Host

- `project-icon:get` is a window-side `typedHandle` (`ipc/project-icon-handler.ts`), not a Host channel, so it needed no Local Session revision. It reads the project folder on the desktop's own disk and fetches `github.com/<owner>.png?size=64` with no credentials, so a project on a remote Host's disk shows its monogram. `ProjectIconSource` (`adapters/project-icon/`) is in `GuiLayer`; the service reads `useGitHostProjectAvatars` through `SettingsService`, which asks the Host.
- The origin remote comes from `.git/config` (a worktree's `.git` file points to it through `commondir`), parsed by `parseRemoteLocation`. No Git process starts, and `insteadOf` is not applied. Only `github.com` and `ssh.github.com` count.
- Discovery order is declared icons (page links, web manifests), then framework locations, then the same in `apps/*`, `packages/*` and `website/`, then the GitHub owner's avatar, kept 7 days under `<userData>/project-icons/github-avatars/`. With the setting off the cache is not read either.

## Rendering

- Image bytes are sniffed by `detectSafeImageMime` (`services/favicon-image-validator.ts`), which a favicon fetch shares with a 64 KB limit. Project icons use 512 KB. The renderer shows every icon through `<img>`, an SVG too.
- Two caches: the TanStack query (`queries/project-icon.ts`, 30 s stale time on mount) and, in the main process, `expiring-promise-cache.ts` (LRU, TTL, entry cap). It keeps a folder lookup 60 s: 64 found images, 2048 misses. It shares one avatar download per owner, failures too, for 5 min, and one in-flight avatar write per owner. A new icon file shows within about a minute. The Settings switch invalidates `queryKeys.projectIcons`.
- The monogram tile (`.project-monogram` in `globals.css`) takes its hue from `--color-series-1` to `-6` by FNV-1a of the project path, so every Appearance already maps it. Letters are set per tile size (`data-size`: 9 px on 16 px, 8 px on 14 px; `data-width`: a pixel less with one `M` or `W`, also `scaleX(0.8)` with two, since `WW` touched both edges), never with `cqh`: `chat-surface-css.unit.test.ts` forbids any size container or `cqh` in `globals.css`, since one in the chat slowed every streamed layout pass.

## Hostile project files

A project can be any cloned repository, and all of this runs in the main process. So every regex over its text (pages, manifests, SVGs, `.git/config`) has a 512 KB or 1 MB hostile-input test under a time bound. `\s*["']?\s*`, `[?#].*$` and `\s*(?<rest>.*)$` were all quadratic: `.` stops at `\r`, and without `m` the `$` retries. Match a line's start and `slice` the rest. Lookups and avatar downloads also cap concurrency (4 each), icons declared per file (16) and bytes read (16 × 512 KB), and `project-icon:get` takes only an absolute path.

## Chunks

`ProjectIcon` and its query, schema and monogram modules are in `first-load-shared` (`scripts/vite/first-load-shared-modules.ts`), since the first-load sidebar and the lazy picker both use them; otherwise they are a chat-ready chunk of their own. The sidebar's old `Folder` icon left the first-load icons chunk, so the lazy chat-surface chunks shared it as a new chunk; it is named in `chat-shared-ui`. Find such a chunk by diffing the chat-ready file lists (`index.html` plus `chatSurfaceFiles`) of the head and a merge-base build.
