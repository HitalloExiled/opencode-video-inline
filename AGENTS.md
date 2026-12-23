# AGENTS.md — working on `opencode-video-inline`

Agent-facing operating notes for the `video-inline` plugin. Read `README.md`
for product docs.

## What this is

Server-only OpenCode (V2) plugin: it hooks `ctx.session.hook("prompt")` and
inlines video attachments uploaded by the Rune composer into native
`prompt.files` for video-capable models. No tools, no RPC, no GUI, no
database.

```
index.ts          Plugin.define id "video-inline": the prompt hook.
src/inline.ts     Pure helpers: video attachment filter, text strip,
                  capabilities gate, data-URI builder (unit-tested).
test/             bun tests (pure helpers + hook against a fake ctx).
```

## Hard rules

- **Server-only V2.** The `prompt` hook is a 2.6 contract; the submodule's
  `main` **is** the current line (like `threads`). Do not create a `v2`
  branch; do not merge `v2 → main` in the parent repo.
- **Never block a prompt.** The hook runs inside the prompt-admission path:
  every I/O failure (missing file, model lookup) is caught, logged
  best-effort to `/tmp/opencode/video-inline.log`, and the prompt proceeds
  unchanged. Keep it that way.
- **No new dependencies** unless the plugin gains a real need (today only
  `node:fs/promises` + `node:path`). Dev-only: `@opencode/plugin` /
  `@opencode/schema` (2.6.1) for types, `typescript`, `@types/node`,
  `@types/bun`.
- **Strict types, no `as never` / `as unknown as {...}`**: `SessionPrompt.prompt`
  is `DeepMutable<PromptInput.Prompt>` and `ctx.model.list()` returns
  `{ data: Model.Info[] }`. Cast only at the `ctx.session.get` boundary if
  the SDK types lag the runtime.
- No UI copy: the log is diagnostics, not displayed strings — no i18n.

## Typecheck / tests

From the plugin directory:

```bash
npm install --legacy-peer-deps   # once
bun run typecheck               # tsc --noEmit → index.ts + src/**
bun test test                   # bun test test
```

From the parent `opencode-tools/`: `bun run typecheck` covers
`plugins/**/*.ts` and `bun test plugins/video-inline/test`.

## Git workflow

`plugins/video-inline` is a git submodule (its own repo,
`opencode-video-inline`); the parent tracks the pointer. Never commit on
`main`: branch, commit, merge only after approval, delete the branch (local
and origin). Then bump the pointer on a parent branch over the parent's `v2`
(line) and merge/push the parent last.

## Live paths

| Thing | Path |
|---|---|
| Diagnostic log | `/tmp/opencode/video-inline.log` |
| Plugin install (symlink) | `~/.config/opencode/plugins/video-inline` → this repo |
| OpenCode log | `~/.local/share/opencode/log/opencode.log` |
