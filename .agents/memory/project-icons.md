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
- The per-path memory cache is the TanStack query (`queries/project-icon.ts`), so refreshing is the query's 30 s stale time on mount. The Settings switch invalidates `queryKeys.projectIcons`.
- The monogram tile (`.project-monogram` in `globals.css`) takes its hue from `--color-series-1` to `-6` by FNV-1a of the project path, so every Appearance already maps it. Letters are set per tile size (`data-size`: 9 px on 16 px, 8 px on 14 px), never with `cqh`: `chat-surface-css.unit.test.ts` forbids any size container or `cqh` in `globals.css`, since one in the chat slowed every streamed layout pass.
