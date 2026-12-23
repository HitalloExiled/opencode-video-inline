# opencode-video-inline

Plugin do OpenCode (V2) que inlina vídeos anexados pelo composer Rune em
`prompt.files` nativos.

## O problema

O composer Rune inlina imagens como `data:` URIs em `prompt.files`, mas trata
vídeos como upload binário genérico: grava os bytes em
`/tmp/opencode/uploads/...` e envia só o path em `metadata.attachments`
(`{name, mime, path}`), mais uma linha `Attached file: \`<path>\`` no texto.
Como o servidor só materializa `prompt.files`, esses vídeos nunca chegam ao
modelo como partes nativas de vídeo.

## O que o plugin faz

No hook `ctx.session.hook("prompt")`, para cada attachment `video/*` com path:

1. Confirma que o modelo da sessão declara `video` em `capabilities.input`
   (`ctx.session.get` + `ctx.model.list`).
2. Lê os bytes do arquivo e anexa `prompt.files += {uri: "data:<mime>;base64,...", name}`.
3. Remove a linha `Attached file: \`<path>\`` do texto, mas só quando sobra
   texto (se a linha era o único conteúdo, ela fica).
4. Deduplica por `name` contra o que já estava em `prompt.files`; ignora
   arquivos acima de 256 MiB.

O fallback de `mime` usa a extensão (`.mp4`/`.m4v`, `.webm`, `.mov`, `.ogv`,
`.mkv`) quando o attachment não traz `mime`. Um `readFile` que falha (path
ausente) não bloqueia o prompt: o hook loga e segue. Diagnósticos
best-effort em `/tmp/opencode/video-inline.log`.

Sem GUI, sem tools e sem banco. O hook é o único ponto de contato com o
servidor; a lógica pura vive em `src/inline.ts`.

## Build / typecheck / testes

Na raiz do plugin:

```bash
npm install --legacy-peer-deps
bun run typecheck          # tsc --noEmit (index.ts + src/**/*.ts)
bun test test              # bun test test (helpers puros + hook com fake ctx)
```

No repo pai (`opencode-tools`):

```bash
bun run typecheck
bun test plugins/video-inline/test
```

O `setup.sh` do repo pai faz `git submodule update --init plugins/video-inline`
e o symlink `~/.config/opencode/plugins/video-inline` (o `install_plugin_deps`
genérico já roda `npm install` em `plugins/*/`, sem passo de build — não há
GUI).

## Git workflow

`plugins/video-inline` é um git submodule (seu próprio repo,
`opencode-video-inline`). Nunca commitar em `main`: branch, commit, merge só
após aprovação, deletar a branch (local e origin). Depois, bump do ponteiro no
branch de trabalho do pai sobre a `v2` do pai e merge na `v2` do pai.

O plugin é server-only V2 (hook `prompt` do contract 2.6): a `main` do
submodule **é** a linha corrente (como `threads`, que nasceu no Rune) — não
há branch `v2`.
