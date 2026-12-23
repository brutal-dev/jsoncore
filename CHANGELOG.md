# Changelog — JSONCore (plugin OpenCode V2)

Formato inspirado em Keep a Changelog. Todas as entradas em PT-BR.

## [1.6.1] — 2026-12-19

**Promoção aprovada pelo usuário (2026-12-19: "promova 161")**. Validação: gate **130/130** (engine
byte-idêntico à 1.6.0); battery 161 **39/40** zero timeouts/corrupções/regressões do candidato
(única falha P7 A rep1 diagnosticada por run-dir = variância do modelo no braço NÃO modificado +
probe done frouxo — `../live161/RELATORIO-CANDIDATO-161.md`); peso canônico **1.213 tok (−24 vs
1.6.0, abaixo do baseline 1.5.0 de 1.216)** / métrica real Basalt **1.479 tok (−26)**.

Candidato futuro registrado ("encurtar a description do json_patch se o peso +21 tok incomodar" —
§4 do relatório 160), instrução do usuário 2026-12-19: "encurtar a description do json_patch vamos
testar em sandbox e ver o diferencial". Base = 1.6.0 (deployada no vivo). Mudança: **somente a
description** (`server.js`) — engine inalterado (`core/patch.mjs` byte-idêntico à 1.6.0, `8FF2CE94`).

- **Encurtamento da description do `json_patch`** (otimização de peso, −96 chars): removida a lista de
  ops `(add, remove, replace, move, copy, test)` (redundante — o enum `items.op` do schema já as
  lista); clause de repair/rejeição comprimida (os detalhes do que é malformado vivem no erro
  runtime — que orienta com sugestão — e no schema do `path` — que ensina os escapes);
  micro-compressões ("target is unclear", "text preserved", "schema-violating patches").
  **Todos os fatos operacionais preservados**: preferir sobre tools genéricas, dry_run default true,
  eficiência de call única, não re-verificar, preservação byte a byte do JSONC, schema gate,
  write_policy, backup atômico + undo.
- **Diferencial medido**: canônico 1.6.0 = 4.948 chars ≈ 1.237 tok → 1.6.1 = **4.852 chars ≈
  1.213 tok** (−96 chars / −24 tok; **abaixo** do baseline 1.5.0 de 1.216 tok, com a precisão da
  1.6.0 mantida); métrica real Basalt 1.6.0 = 1.505 → 1.6.1 = **1.479 tok** (−26; json_patch desc
  959 → 863 chars, 740 → 714 tok). Gate **130/130** (engine inalterado).

## [1.6.0] — 2026-12-19

**Promoção aprovada pelo usuário (2026-12-19: "confirmo a promoção de 160 no vivo") e deployada no
vivo.** Validação: gate **130/130**; diferencial legado-vs-candidato **1.746/0**; sonda caminho-real
**41/41** (`../live160/probe-nonrfc-160.mjs` — regressões 1.4.0+1.5.0 intactas + superfície `%`);
battery 160 **40/40** zero timeouts/corrupções/regressões (`../live160/RELATORIO-CANDIDATO-160.md`;
primeira battery com server.js diferente entre braços — sync da description). Peso canônico
**1.237 tok (+21 vs 1.5.0)** / métrica real Basalt **1.505 (+20)** — primeira promoção desde 1.2.0
com aumento de peso, registrado explicitamente.

Candidato futuro registrado ("rejeição RFC-consistente de `%` (exige decoding — mudança de
contrato maior)"), instrução do usuário 2026-12-19: "siga com os candidatos futuros, excluindo o
housekeeping das sandboxes". Base = 1.5.0 (deployada no vivo). Mudanças:

- **(engine, `core/patch.mjs`) `%` RFC-consistente** — RFC 6901 exige `%` seguido de exatamente dois
  dígitos hex; `%` literal deve ser `%25`. `parsePointer` passa a: (a) rejeitar `%` em forma inválida
  (`%zz`, `%2`, `%` solto) com erro acionável + sugestão (`/100%` → `did you mean "/100%25"?`);
  (b) decodificar `%xx` **single-pass** (exemplo RFC: `/M%2Emeors` → `M.Meors`; `%2541` → `%41`
  literal, sem re-decode). Decodificação acontece **após** `~0`/`~1` (semântica 1.4.0/1.5.0 preservada
  byte a byte). `escapeToken`/`buildPointer` passam a codificar `%` → `%25` (round-trip: chave `100%`
  ↔ `/100%25`). Tradeoff registrado: chaves com `%` literal só são endereçáveis via `%25` (RFC);
  **undo não é afetado** (modo `text` restaura o texto original verbatim — não repassa pointers por
  `parsePointer`; entradas modo `ops` são pré-fatia 1.1.0, caso praticamente inexistente).
- **(prompt, `server.js`) sync da description do `json_patch`** — a description dizia "repairs
  pointers whose keys contain unescaped '/' or '~'"; desde 1.5.0 o `~` solto é **rejeitado** (não
  reparado). Novo texto: `repairs pointers whose keys contain unescaped "/" (a bare "~", empty
  segment or invalid "%" is rejected with a suggestion)`. Schema do `path` agora ensina `%` → `%25`.
  **Custo honesto**: peso do json_patch sobe (medição na validação abaixo); peso total do plugin
  medido antes/depois.
- **+1 teste** (gate total registrado na validação). Não regredido: repair de `/` sem escape, chaves
  pontuadas legítimas, raiz `""`, `/-`, `~01`/`~11`, guard de typo de ponto (1.4.0/1.5.0), rejeições
  1.5.0 (`~` solto, segmento vazio).

## [1.5.0] — 2026-12-19

**Promoção aprovada pelo usuário (2026-12-19: "vamos promover 1.5.0, confirmação explícita") e
deployada no vivo.** Validação: gate **129/129**; diferencial legado-vs-candidato **1.746/0**;
sonda caminho-real **28/28** (`../live140/probe-nonrfc-150.mjs` — regressão 13/13 do guard 1.4.0 +
15 checks novos); battery 150 **40/40** zero timeouts/corrupções/regressões
(`../live150/RELATORIO-CANDIDATO-150.md`; falha única P4 B rep1 diagnosticada por run-dir =
previews sem apply + undo de pilha vazia + probe done frouxo; re-execução passou); peso
**1.216 tok (= 1.4.0)**. Candidato futuro registrado: sync da description do `json_patch`
("repairs ... '/' or '~'") com a rejeição nova — exige mudança em server.js (peso/battery
re-medição), feita separadamente.

Candidato futuro registrado ("rejeição ampla de pointers não-RFC além do typo de ponto"),
implementado por instrução direta do usuário (2026-12-19: "rejeição ampla de pointers não-RFC,
implemente"). Base = 1.4.0 (deployada no vivo). Mudanças em `core/patch.mjs` (sem mudança em
`server.js` — as tools herdam a validação pelo chokepoint `parsePointer`):

- **Rejeição de `~` solto** — RFC 6901 só permite `~` dentro dos escapes `~0` (~) e `~1` (/).
  Pointer com `~` solto (ex.: `/a~b`, `/a~`) agora é rejeitado com erro acionável e sugestão da
  forma corrigida (`did you mean "/a~0b"?`) em vez de passar como literal silencioso. Escapes
  válidos (`~01` → `~1`, `~11` → `/1`) mantidos. Tradeoff registrado: chave com `~` literal
  só é endereçável via `~0` (comportamento RFC).
- **Rejeição de segmento vazio** — `//` (dupla barra), `/a/` (barra final) e `/` (que referiria
  chave de string vazia) são rejeitados com mensagem clara; `/` sugere `""` para a raiz.
  Tradeoff registrado: chaves de string vazia deixam de ser endereçáveis via pointer (caso
  patológico, aceito — typo de barra dupla é classe real).
- **`%` FORA de escopo (decisão registrada)** — o engine não decodifica pct-encoding; rejeitar
  `%` solto falso-positiva chaves legítimas ("100%") e sugerir `%25` quebraria (não decodificado).
  Rejeição RFC-consistente de `%` exigiria implementar decoding (mudança de contrato maior,
  candidata futura separada).
- **Guard de pointer-typo estendido ao último token** — o loop 1.4.0 parava em `len-2`; um typo
  de ponto no último token (ex.: `/servers/0/logging.outputs` com `logging/outputs` existente)
  caía em "path not found" sem sugestão. Agora também sugere (`did you mean
  "/servers/0/logging/outputs/-"?`). Mesma heurística estreita + mesmo formato de mensagem
  (compatível com a sonda 13/13 do 1.4.0).
- **Não regredido (prova por teste)**: repair de barra sem escape (`/ui/path` → chave `ui/path`),
  chaves pontuadas legítimas (resolvem → sem rejeição), raiz `""`, append `/-`, decodificação
  `~01`/`~11`, `validateOperations` rejeitando pointer não-RFC em `path` e `from`
  (chokepoint consistente em todas as tools). +4 testes (gate total **129/129**).

## [1.4.0] — 2026-12-19

**Promoção aprovada pelo usuário ("1(a) promover/finalizar o 1.4.0" + "deploy antes, comparação em
seguida", 2026-12-19) e deployada no vivo.** Validação: gate **125/125**; battery 140 (40 runs,
`live140/RELATORIO-CANDIDATO-140.md`) zero timeouts/corrupções/regressões; sonda determinística do
guard **13/13** (`live140/probe-guard.mjs`); critério P7 any-ok do harness validado
(`live140/validate-p7-criterion.mjs`). Peso **1.216 tok (= 1.3.0)**.

Implementa os candidatos futuros registrados (aprovação do usuário 2026-12-19: "implementar os
candidatos futuros no 1.4.0 e rodar novamente os testes"):

- **Guard de pointer-typo (gap P3)** — `core/patch.mjs/resolveTarget`: quando um segmento
  intermediário do pointer contém `.` e não resolve, mas o split por `.` resolve para um caminho
  existente, é tratado como typo de `/` → erro claro e acionável (`did you mean "/logging/outputs/-"?`)
  em vez de o repair fundir os tokens numa chave literal raiz silenciosa (comportamento anterior,
  evidenciado na P3 das batteries 110/120/130). Heurística estreita: só dispara com sinal forte de
  typo; chaves legítimas com `.` (que resolvem) e o escape-repair de `/` (segmentos sem `.`) não são
  afetados. +5 testes. **Mudança de comportamento do engine** (intencional): o engine passa a divergir
  do de 1.3.0 exatamente neste caso (typo de ponto), fechando o gap de corrupção silenciosa.
- **Observabilidade do `json_query`** — o audit log registra `where` (predicado) e `fields`
  (projeção) nos eventos de sucesso **e** erro (o de erro também passa a gravar `pointer`). Fecha o
  gap de diagnóstico da P7 (batteries 120/130: predicado truncado `"port"` exigiu inferência porque o
  audit não gravava o predicado). Verificado ao vivo na battery 140 (side effect de log, sem teste
  unitário).

## [1.3.0] — 2026-12-19

**Validação ao vivo (battery 130, 40 runs, `live130/RELATORIO-CANDIDATO-130.md`)**: bypass
observável 2/2 + guia proativo 2/2 + `$ref` local 2/2 (gate enforcement real); regressões P0–P8
sem regressão do candidato (divergências diagnosticadas = variância do modelo/critério estrito);
**peso = 1.2.0 (1.216 tok)** — hooks/$ref sem peso de tools; guia é custo opt-in.
**Promoção aprovada pelo usuário ("Aprovada a stack 1.3.0", 2026-12-19) e deployada no vivo.**

Melhorias **2.6.4** (aprovação do usuário 2026-12-18) sobre o candidato 1.2.0. APIs verificadas
**no runtime real** (probe264 ao vivo: `session.hook`/`tool.hook`/`ctx.options` funcionais no
OpenCode 2.6.4) + docs oficiais (Context7):

- **Observabilidade de bypass** (`tool.hook("execute.after")`, default **ON** — custo zero de
  prompt): tool genérica de edição (`write`/`edit`/`patch`) atuando sobre `.json`/`.jsonc` registra
  evento `bypass` no audit log (tool observada, path, status, session). Opt-out: `options.bypass=false`
  ou `JSONCORE_BYPASS=0`.
- **Guia proativo por contexto** (`session.hook("context")`, default **OFF** — opt-in): injeta guia
  das 5 tools + contrato dry_run no `event.system` antes do dispatch. Custo: ~130–177 tok/prompt.
  Opt-in: `options.guide=true` ou `JSONCORE_GUIDE=1`. Endereça a limitação "plugin é reativo" (fatia 2).
- **`ctx.options`**: opções do plugin via forma de objeto em `opencode.json` (`plugins: [{package, options}]`);
  `{}` quando não configurado (runtimes sem options seguem funcionando — fail-safe).
- **Instalação**: `install-jsoncore.ps1` verifica `opencode plugin list` pós-install e avisa quando
  dirs de backup dentro de `plugins/` são listados como plugins (higiene de descoberta).
- Registros de hook são **fail-safe** (try/catch + log `hook-register-failed`); dispose no unload.
- **`$ref` entre arquivos locais** (escopo aprovado: "2.6.4 e $ref local"): `core/schema.mjs`
  resolve `$ref` de arquivo relativo ao diretório base do schema (`schema_path`), com pointer
  `#/...` opcional. Fronteiras de segurança: URLs/schemes absolutos **rejeitados** (SSRF),
  traversal fora do base **rejeitado**, cap de tamanho (default 1 MB, `maxRefBytes`),
  **ciclos entre arquivos rejeitados** (recursão no mesmo doc via `#/...` segue funcionando),
  cache por execução, JSONC aceito no arquivo referenciado. Schema inline sem `baseDir` →
  erro claro (não quebra silenciosamente). Novos: `test/schemaref.test.mjs` (11 testes).
  Gate: 109 → 120.
- Novos: `core/hooks.mjs` (helpers puros) + `test/hooks.test.mjs` (7 testes). Gate: 102 → 109.

## [1.2.0] — candidato (não deployado separadamente — absorvido pela 1.3.0)

Adoção das melhorias #1 e #4 (aprovação ampla do usuário, 2026-12-18) sobre a base 1.1.0:

- **#1 — `json_query` (5ª tool)**: consulta read-only sobre arrays JSON com predicado
  (`campo op valor`: `= != > >= < <=`), projeção de campos (`fields`), `limit` (default 50,
  cap 1000) e `total_matched`. Evita ler arquivos grandes inteiros em context (ganho medido
  na rodada comparativa T4). Custo: ~+310 tok/request (peso do set de tools 964 → ~1.274 tok).
- **#4 — `write_policy` (opcional em `json_patch`)**: normalização de texto antes da escrita
  (`normalize_eol` crlf/lf, `trim_trailing_whitespace`, `ensure_final_newline`); ordem
  determinística EOL → trim → newline final (bug de ordem trim→EOL corrigido na rodada 1).
  O undo continua restaurando o texto ORIGINAL verbatim (política não entra no estado de
  undo). Custo: ~+101 tok de descrição.

Base 1.1.0 intacta (#3 dry_run default, #5 contain opt-in); core existente byte-idêntico;
novos módulos `core/query.mjs` + `core/writepolicy.mjs` e testes `query` (5) + `writepolicy` (7)
originários de `jsoncore-improved` (102/102 na origem). Gate do candidato: a confirmar.

## [1.1.0] — 2026-12-19

Melhorias aprovadas pelo usuário e verificadas **ao vivo** (battery A/B contra o baseline,
26 runs, modelo real `opencode run --standalone`):

- **#3 — `dry_run` default invertido (preview por padrão)**: `json_patch` previewa sem
  escrever por default; aplica com `dry_run=false` explícito. Mudança de contrato aprovada
  explicitamente. Ao vivo: em tarefas de apply o modelo passou `dry_run=false` direto —
  **zero round-trips extras** (P1 4/4); em tarefas de preview, previewou naturalmente (P2 4/4).
- **#5 — contain (opt-in, default OFF)**: `JSONCORE_CONTAIN=1` confina todo path ao workspace
  root e rejeita escapes (`../`). Default **OFF** = regressão zero; proteção opt-in. Ao vivo:
  rejeitou o escape do workspace nas 2 reps (P6 4/4), arquivo parent intacto.

**Sem regressões**: undo (P4) e schema gate (P5) 4/4 idênticos ao baseline; core files
byte-idênticos (SHA256); peso +12 tok (+1,3%, 4 tools mantidas).

## [1.0.0] — 2026-12-18

Primeira versão estável. Estado **validado ao vivo**: 90/90 unit tests rodando no
diretório deployado + battery end-to-end das 4 tools via OpenCode real (17 steps,
26/26 byte-checks, zero falhas) + audit log confirmando as chamadas.

### Contém (linha do tempo do engine/plugin)

- **Engine v3** — edição cirúrgica RFC 6902/6901 baseline (JSON puro e JSONC).
- **Undo stack por arquivo** — `core/undo.mjs` (cap 10, migração legada de entradas
  de objeto único); `server.js` empilha/desempilha; a entry só sai após o restore
  (campo `remaining` na resposta).
- **Shim de dependências** — `Plugin.define` é função-identidade (verificado no SDK);
  o plugin não carrega a árvore do SDK. Deploy **115,4 MB → 120 KB**; import a frio
  **598 → 5,2 ms**; supply-chain **209 pacotes externos → 0**.
- **Fatia 1 — roteamento cirúrgico universal** — todo patch (JSON puro **e** JSONC)
  passa pelo engine cirúrgico (`applySurgical`, incondicional); save e undo sempre em
  text-mode. JSON puro ganha spans via `parseJsonc` (superset). Preserva CRLF, blank
  lines, comentários e trailing commas **byte a byte**. O caminho `applyPatch`/
  `saveJsonFile` antigo sobrevive só para undo de entradas legadas (modo `ops`).
- **Fatia 2 — geração guiada condicional por esquema** — `json_patch` inclui
  `schema_constraints` no response **só quando há esquema** (zero overhead sem esquema).
  Gate: patch que viola `schema`/`schema_path` é rejeitado antes de escrever.

### Tools (4 registradas)

`json_inspect`, `json_patch`, `json_undo`, `json_validate`.

### Compatibilidade

- Validado/testado no OpenCode SDK **2.6.1**; recarregado no **2.6.4** (o plugin não
  depende do SDK — shim — portanto funciona entre versões).
- Zero dependências em runtime (`dependencies: {}`).

## [0.1.0] — MVP inicial

- Ferramentas JSON-native iniciais (inspect/patch/undo) + validate; engine cirúrgico.