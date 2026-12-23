# JSONCore — plugin OpenCode V2 (v1.6.1)

Edição JSON-nativa para OpenCode V2: cinco tools que tornam toda edição de arquivos
`.json` do agente validada, reversível e auditável — com o motor RFC 6902 próprio
(zero dependências em runtime — `Plugin.define` é função-identidade, verificado no SDK 2.6.1;
o plugin não carrega a árvore do SDK).

## Tools

| Tool | O que faz |
|---|---|
| `json_inspect` | Outline estrutural do arquivo (chaves/tipos/comprimento, profundidade 2) ou subtree em um pointer JSON. Substitui ler o arquivo inteiro em context. |
| `json_patch` | Aplica operações RFC 6902 (`add/remove/replace/move/copy/test`) em ordem: valida cada op com erro preciso por índice, **repara pointers com `/` não escapado** (chave tipo `@ui/*`; desde 1.5.0/1.6.0, `~` solto, segmento vazio e `%` inválido são **rejeitados com sugestão** — RFC 6901; `%` literal = `%25`, `%xx` com dois dígitos hex é decodificado), grava atômico + backup `.jsoncore.bak`, registra undo. **`dry_run` default `true`** — preview sem escrever; `dry_run: false` aplica. **JSONC (comentários/trailing commas) é editado cirurgicamente no texto** — tudo fora do span editado é preservado byte a byte. Opcional: `schema`/`schema_path` — patch que viola o schema é **rejeitado antes de escrever**. Opcional: `write_policy` — normaliza eol/whitespace antes de escrever (`normalize_eol`, `trim_trailing_whitespace`, `ensure_final_newline`); o undo continua restaurando o texto original verbatim. |
| `json_undo` | Reverte o `json_patch` mais recente do arquivo (stack por arquivo — undos sucessivos voltam na ordem inversa dos patches): patches em JSON puro reaplicam as operações inversas registradas; patches cirúrgicos em JSONC restauram o texto original verbatim. |
| `json_validate` | Valida um arquivo (ou subtree em pointer) contra um JSON Schema inline ou de arquivo; read-only, reporta cada violação com pointer JSON (cap 20). |
| `json_query` | Consulta **read-only** sobre arrays JSON: predicado (`campo op valor`: `= != > >= < <=`), projeção de campos (`fields`), `limit` (default 50, cap 1000) e `total_matched`. Evita ler arquivos grandes inteiros em context. |

## Caso de uso ideal

Onde o JSONCore entrega mais valor:

- **Arquivos JSON grandes ou críticos** (configs, manifests, catálogos de dados): `json_inspect`
  dá o outline estrutural e `json_query` filtra arrays por predicado — o agente não precisa ler
  o arquivo inteiro para o context.
- **Arquivos com comentários (JSONC)** — `opencode.json`, `tsconfig.json` e afins: a edição é
  cirúrgica no texto e comentários/trailing commas sobrevivem byte a byte.
- **Escritas que exigem garantia**: schema gate (patch que viola o schema é rejeitado antes de
  escrever), escrita atômica + backup de uma geração, undo por arquivo e audit log — toda edição
  é validada, reversível e auditável.
- **Resultados medidos** (seção "Validação empírica" abaixo): 100% de edições válidas de
  primeira em documentos pequenos; 96,7% em documentos grandes (100% após 1 retry).

Quando ele **não** é a melhor ferramenta: JSON pequeno e simples (a tool genérica `edit` resolve
com o mesmo custo) e arquivos que não são JSON/JSONC.

## Instalado em

`~/.config/opencode/plugins/jsoncore/` (descoberta global automática do OpenCode V2).
Não requer entrada em `opencode.json`.

## Instalação

Requisitos: OpenCode V2 (validado no SDK 2.6.1 e 2.6.4) e Node.js (apenas para rodar os testes;
o plugin tem zero dependências em runtime).

```powershell
# Windows (PowerShell)
git clone https://github.com/brutal-dev/jsoncore.git $env:TEMP\jsoncore
Copy-Item $env:TEMP\jsoncore "$env:USERPROFILE\.config\opencode\plugins\jsoncore" -Recurse
```

```sh
# Linux/macOS
git clone https://github.com/brutal-dev/jsoncore.git /tmp/jsoncore
mkdir -p ~/.config/opencode/plugins
cp -r /tmp/jsoncore ~/.config/opencode/plugins/jsoncore
```

A descoberta global do OpenCode V2 carrega o plugin sem entrada em `opencode.json`.
Verifique com `opencode plugin list` (ou reinicie o OpenCode).

### Opções (opcionais)

Via `opencode.json` — forma de objeto:

```json
{ "plugins": [{ "package": "~/.config/opencode/plugins/jsoncore", "options": { "guide": true } }] }
```

ou por variáveis de ambiente:

| Variável/opção | Default | Efeito |
|---|---|---|
| `JSONCORE_GUIDE=1` / `options.guide=true` | OFF | Guia proativo das 5 tools + contrato `dry_run` no system prompt (~130–177 tok/prompt) |
| `JSONCORE_BYPASS=0` / `options.bypass=false` | ON | Desliga a observabilidade de bypass no audit log |
| `JSONCORE_CONTAIN=1` | OFF | Confina todos os paths ao diretório da sessão (rejeita escapes) |

### Testes

```sh
cd <repo>
npm test   # node --test test/ (130 testes)
```

## Hooks de runtime (melhorias 2.6.4)

Verificados no runtime OpenCode **2.6.4** (probe ao vivo + docs oficiais). Registros fail-safe:
runtime sem o hook → loga `hook-register-failed` e segue.

- **Observabilidade de bypass** (default **ON**, custo zero de prompt): tool genérica de edição
  (`write`/`edit`/`patch`) atuando sobre `.json`/`.jsonc` registra evento `bypass` no audit log.
  Opt-out: `options.bypass=false` ou `JSONCORE_BYPASS=0`.
- **Guia proativo por contexto** (default **OFF** — opt-in): injeta guia das 5 tools + contrato
  `dry_run` no system prompt antes do dispatch (`session.hook("context")`). Custo: ~130–177
  tok/prompt. Opt-in: `options.guide=true` ou `JSONCORE_GUIDE=1`.
- **Opções** (`ctx.options`): forma de objeto em `opencode.json` —
  `{"plugins": [{"package": "<caminho>", "options": {"guide": true}}]}`; `{}` quando não
  configurado (descoberta automática segue funcionando sem options).

## Segurança

- Escrita só após `ctx.permission.assert` (action `edit`, resource = caminho do arquivo)
  → as regras de permissão existentes do OpenCode se aplicam; negações propagam como `Tool.Error`.
- All-or-nothing: o patch aplica num clone; o arquivo só é gravado se TODAS as ops passarem.
- **Schema**: com `schema`/`schema_path`, o resultado é validado contra o JSON Schema
  antes de qualquer escrita — violação rejeita o patch inteiro (erro por violação com
  pointer), sem backup nem undo registrados.
- Escrita atômica (tmp + fsync + rename) + backup de uma geração antes de cada escrita.
- Log de auditoria JSONL em `~/.jsoncore/plugin-log.jsonl` (toda chamada de tool, com ok/erro/ms).
- **Contain (opt-in)**: com `JSONCORE_CONTAIN=1`, todo path é confinado ao diretório da
  sessão; caminhos que escapam do root são rejeitados. Default **OFF** (regressão zero).

## Limitações conhecidas

- **Formatação**: indentação/trailing newline são preservados; em **JSONC** (comentários
  `//` e `/* */`, trailing commas) a edição é cirúrgica no texto e comentários/linhas
  vazias fora do span editado sobrevivem byte a byte. Ressalvas: comentário órfão pode
  sobrar ao remover o membro que ele descrevia; remover o último membro pode deixar
  trailing comma (válido em JSONC); features JSON5 (aspas simples, chaves sem aspas) são
  rejeitadas com erro claro.
- **Pointer relativo**: caminhos relativos são resolvidos best-effort contra o diretório
  da sessão (fallback: cwd); prefira caminhos absolutos.
- **Undo**: stack por arquivo (chave `undo:<absPath>` no storage do plugin, profundidade
  máx. 10 — entradas mais antigas são descartadas primeiro); JSONC restaura o texto gravado,
  JSON puro reaplica as inversões; `json_undo` desempilha a entrada mais recente (campo
  `remaining` na resposta indica quantas sobram); undos sucessivos voltam na ordem inversa
  dos patches. Entradas legadas (objeto único, pré-stack) são migradas automaticamente.
- **Repairs de escape**: heurística determinística (absorção trailing primeiro); o campo
  `repairs` na resposta indica quantas ops foram reparadas — revise quando > 0. **Desde 1.5.0**:
  `~` solto (RFC 6901 só permite `~0`/`~1`) e segmento vazio (`//`, `/a/`, `/`) são rejeitados com
  erro acionável + sugestão; o repair cobre `/` não escapado (ex.: `/ui/path` → chave `ui/path`).
  Guard de typo de ponto (`.` não é separador JSON-Pointer) sugere o caminho correto — inclusive no
  último token. Tradeoffs: chaves de string vazia não são endereçáveis via pointer; `%` é validado e
  decodificado (RFC 6901): `%` literal deve ser `%25`; `%xx` (dois dígitos hex) é decodificado
  single-pass (desde 1.6.0).
- **Schema (subset draft 2020-12)**: suporta type (uniões), const, enum,
  properties/required/additionalProperties, items, anyOf/allOf/oneOf/not, `$ref` local
  mesmo documento (`#/...`, `#`) **e entre arquivos locais** (relativos ao diretório base do
  schema via `schema_path`; fronteiras: sem URLs/caminhos absolutos — SSRF; sem traversal fora
  do base; cap 1 MB por arquivo; ciclos entre arquivos rejeitados), constraints de string/número,
  unevaluatedProperties. **Não suporta**: `$ref` remoto e `items` tupla (erro claro quando
  usados); siblings de `$ref` não são avaliados.

## Testes

```sh
npm test   # node --test test/  (130 testes: patch/store/inspect/schema/schemaref/jsonc/surgical/undo/query/writepolicy/hooks)
```

Cobrem: RFC 6901 round-trip, 6 ops, undo round-trip (incl. composto), all-or-nothing,
reparo de escape (replace e add), scanner de parse com linha/coluna exata (independente
do formato de mensagem do runtime), detecção de formato, escrita atômica + backup,
validador de schema (keywords, branches, `$ref` local, cap de erros) **incluindo o schema
real do Basalt** (`basalt_config.schema.json` × `basalt_config.json`), parser JSONC
(comentários, trailing commas, spans, erros com linha/coluna) e edição cirúrgica
(preservação byte a byte, limpeza de vírgulas, layout multiline/single-line, move/copy).

## Validação empírica (pré-MVP, neste ambiente)

- 52 tarefas em docs pequenos: **100%** válidos de primeira contra o Basalt local
  (Qwen4-35B-A3B, temp 0), decode ~229 tok/s; `json_schema` estrito sem custo mensurável.
- 30 tarefas em docs grandes (86–242 linhas) + instruções indiretas/compostas:
  **96,7%** de primeira (100% após 1 retry); única falha = escape de pointer
  (`@ui/*`), exatamente o modo que o `json_patch` repara.

## Estrutura

```
server.js          plugin OpenCode V2 (Plugin.define; tools; permissão; storage; log; hooks 2.6.4)
core/patch.mjs     RFC 6901/6902: validação, apply, repair de escape, inversos (undo)
core/store.mjs     parse estrito + fallback JSONC, formato, escrita atômica (valor e texto)
core/inspect.mjs   outline estrutural para json_inspect
core/schema.mjs    validador JSON Schema (subset draft 2020-12), zero dependências
core/jsonc.mjs     parser comment-aware com spans de origem (pointer → range de texto)
core/surgical.mjs  edição cirúrgica no texto: preserva comentários/formatação fora do span
core/undo.mjs      stack de undo por arquivo (cap 10, migração legada)
core/query.mjs     consulta read-only por predicado (json_query)
core/writepolicy.mjs normalização de texto pré-escrita (normalize_eol/trim/final-newline)
core/hooks.mjs     helpers puros dos hooks 2.6.4 (bypass, guia, options)
test/              130 testes (node --test)
```

## Referências — papers e especificações (EN · PT)

O motor do JSONCore é construído sobre estas especificações. As RFCs não têm tradução oficial
em português; os links em PT-BR são explicações de referência verificados.

| Documento | English | Português |
|---|---|---|
| RFC 6901 — JSON Pointer (endereçamento de valores) | [datatracker.ietf.org/doc/html/rfc6901](https://datatracker.ietf.org/doc/html/rfc6901) | [promovaweb.com/glossario/ponteiro-json](https://promovaweb.com/glossario/ponteiro-json) |
| RFC 6902 — JSON Patch (as 6 operações) | [datatracker.ietf.org/doc/html/rfc6902](https://datatracker.ietf.org/doc/html/rfc6902) | [learn.microsoft.com/pt-br — JsonPatch na API Web](https://learn.microsoft.com/pt-br/aspnet/core/web-api/jsonpatch) |
| RFC 8259 / ECMA-404 — JSON (o formato de troca de dados) | [datatracker.ietf.org/doc/html/rfc8259](https://datatracker.ietf.org/doc/html/rfc8259) | [json.org/json-pt.html](https://www.json.org/json-pt.html) |
| JSON Schema draft 2020-12 (validação) | [json-schema.org/draft/2020-12](https://json-schema.org/draft/2020-12) | [lets00.github.io — validando arquivos JSON com JSON Schema](https://lets00.github.io/validando-arquivos-json-atraves-do-json-schema) |
