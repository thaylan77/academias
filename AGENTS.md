# Honor Team SaaS — instruções para agentes

Este arquivo vale para todos os agentes (Claude Code, Codex, Antigravity, Jules).
Quem escreve no repositório é o Claude; o Jules só dentro do escopo estreito
descrito em "Divisão entre agentes".
Responda, comente código e escreva mensagens de commit em **português**.

## Produto

SaaS multi-academia de gestão para academias de artes marciais: alunos,
matrícula online, turmas, frequência (check-in), graduações (faixas e graus)
e financeiro. Cada academia é um tenant (tabela `academias`).

Usuários:
- **Equipe**: dono, admin, professor, recepção (painel).
- **Alunos / responsáveis**: portal do aluno (check-in, graduação, pagamentos).
- **Visitante anônimo**: página pública de matrícula `/{slug}/matricula`.

## Stack

- Supabase: Postgres 15+, Auth, Storage, Edge Functions (Deno).
- Front: React + Vite + TypeScript + Tailwind + shadcn/ui. *(ajuste se mudar)*
- Pagamentos: gateway (Asaas, Efí ou Mercado Pago) via Edge Function + webhook.
- WhatsApp: Cloud API oficial via Edge Function.

## Comandos

```bash
# CLI do Supabase sempre na versão fixada no CI (a saída de gen types varia):
npx supabase@2.119.0 migration new <nome>   # nova migration
npm run dev | npm run build | npm run lint | npm test

# Só com Docker (não é o caso da máquina principal do projeto):
supabase start                      # sobe o banco local
supabase db reset                   # recria o banco local (migrations + seed)
supabase test db                    # roda os testes pgTAP no banco local
```

Edge Functions (`supabase/functions/`, Deno na versão fixa do CI, 2.5.6; imports
fixados em `supabase/functions/deno.json` e no `deno.lock`):

```bash
cd supabase/functions
deno fmt --check && deno lint
deno test --frozen --no-prompt tests/*_test.ts   # Auth simulado
# A integração (tests/integracao/, com INTEGRACAO=1) só roda contra o Supabase
# local do CI; nunca contra o honorteam-dev.
```

## Ambientes de banco

- **CI é o "verde" oficial.** O workflow `Banco` (`.github/workflows/banco.yml`)
  tem quatro jobs a cada push e pull request: `testes` aplica todas as
  migrations do zero, confere os tipos e roda os testes pgTAP; `funcoes`
  formata, faz o lint, confere os tipos e testa as Edge Functions com o Auth
  simulado; `integracao` sobe o Supabase local (banco, Auth, API e Mailpit) e
  testa as funções contra o Auth real; `front` roda `npm ci`, lint, testes e
  build. Validação feita de outro jeito (PGlite, Postgres temporário)
  ajuda a desenvolver, mas não conta como verde: diga no PR o que rodou onde.
- **Não há Supabase local na máquina principal** (sem Docker). Não tente
  `supabase start`, `supabase db reset` nem `supabase test db` nela.
- **`honorteam-dev`** é o projeto Supabase de dev compartilhado: ref
  `eugtoifaryynoqwozgcc`, região São Paulo (`sa-east-1`), Postgres 17,
  `https://eugtoifaryynoqwozgcc.supabase.co`. Lá só entra `main`, via
  `supabase db push`, depois do merge. Nunca aplique branch de feature nem
  rode `db reset` nele.
- Depois de cada merge que traga migration, na pasta original (`academias`,
  em `main`, já linkada ao projeto): `npx supabase@2.119.0 db push`.
  Precisa de `supabase login` na máquina.
- A configuração do Auth (`supabase/config.toml`, por exemplo a confirmação
  de e-mail) não vai com o `db push`: depois do merge que a mudar, rode também
  `npx supabase@2.119.0 config push` na mesma pasta e confira no painel do
  Auth do projeto que "Confirm email" está ligado. **Veja o diff antes**
  (`echo n | npx supabase@2.119.0 config push` mostra e recusa): o
  `config.toml` é o do ambiente local e sobrescreveria `site_url`, MFA e
  outros ajustes do projeto. Aplique só o que o PR mudou, pelo painel se for
  preciso. O convite da equipe e o
  vínculo do portal do aluno dependem disso. Um cadastro novo de teste só pode
  ficar confirmado depois de abrir o link.
- O convite da equipe também depende do Auth do projeto na **v2.198.0 ou
  mais nova** (o login reconfere a senha sob trava antes de criar a sessão;
  sem isso, um login com a senha antiga pode terminar depois do aceite).
  Antes do `db push` que trouxer o convite, confira a versão em
  `GET /auth/v1/health` (com a chave publishable). Versão mais antiga: não
  aplique e avise o dono do projeto.
- **Ordem da publicação:** migrations (`db push`) e Edge Functions
  (`functions deploy`) antes de publicar o front que depende delas. Antes de
  liberar o front, confira que as RPCs novas respondem pelo PostgREST (uma
  chamada com a chave publishable que não devolva `PGRST202`) e abra o
  painel com um login de vínculo anterior ao PR. Sem
  `sessao_precisa_renovar` no banco, o painel não abre (fica em "Atualizar"):
  a ordem é obrigatória. Só a falta de `vinculo_espera_prova` é tolerada
  (a tela de convites segue sem o atalho da senha nova).
- Edge Functions: depois do merge que as mudar, na mesma pasta,
  `npx supabase@2.119.0 functions deploy convidar-membro concluir-senha`. A
  `convidar-membro` precisa do segredo `SITE_URL` (a URL pública do painel,
  base do link do convite): `npx supabase@2.119.0 secrets set SITE_URL=...`.
  `SUPABASE_URL`, `SUPABASE_ANON_KEY` e `SUPABASE_SERVICE_ROLE_KEY` o projeto
  já fornece. Inclua `SITE_URL/painel/convites` nas Redirect URLs do Auth
  do projeto: fora da lista, o Auth manda o convidado para o `site_url` sem
  avisar.
- O front de dev aponta para o `honorteam-dev` só com a URL e a chave
  `anon`/publishable. A `service_role` desse projeto não vai para `.env`
  de front nem para o repositório.
- **Testes pgTAP nunca rodam contra o `honorteam-dev`** (nada de
  `supabase test db --linked` nem `--db-url` apontando para ele).
- **Os tipos (`src/types/database.ts`) saem do CI**, nunca do
  `honorteam-dev`. O workflow `Banco` roda
  `supabase gen types typescript --local`, publica o resultado como artifact
  `database-types` e **falha se ele diferir do arquivo commitado**.
  PR que muda o schema: espere o CI falhar nesse passo, baixe o artifact
  daquela execução (`gh run download <run> -n database-types`) e commite como
  `src/types/database.ts` na própria branch. Não edite o arquivo à mão nem
  gere com `--linked`: a saída tem outro formato e o CI recusa.
- A versão da CLI é fixa (`2.119.0`) no workflow e no `npx` dos agentes.
  Para trocar, mude os dois no mesmo PR e regenere os tipos.

## Estrutura

```
supabase/migrations/   SQL versionado. NUNCA editar migration já aplicada: crie outra.
supabase/functions/    Edge Functions (únicas que podem usar service_role)
supabase/seed.sql      dados de exemplo para dev local
src/                   front-end
src/types/database.ts  tipos gerados do banco (não editar à mão)
```

## Regras multi-tenant (não negociáveis)

1. Toda tabela de negócio tem `academia_id uuid not null`, RLS ligado e
   políticas usando as funções helper abaixo. Nunca desligue RLS "para testar".
   Também tem o trigger `<tabela>_academia_imutavel`
   (`before update of academia_id`, função `bloqueia_troca_academia`):
   nenhum registro muda de academia.
2. Tabela que é referenciada por outras tem `unique (academia_id, id)`.
3. Toda referência entre tabelas é FK composta:
   `foreign key (academia_id, x_id) references x (academia_id, id)`.
   Isso impede ligar registro de uma academia a outra, mesmo sabendo o UUID.
4. `service_role` nunca vai para o front. Só Edge Functions usam.
5. O front sempre filtra por `academia_id` da academia selecionada (um
   usuário pode ser membro de várias academias; o RLS protege, o filtro
   evita misturar dados na tela).
6. Fluxo com regra de negócio ou acesso anônimo = função RPC
   `security definer` com `set search_path = ''`, nomes qualificados
   (`public.tabela`), `revoke execute ... from public, anon` e grant explícito.
7. Views sempre `with (security_invoker = true)`.
8. Política RLS que chama `auth.uid()` direto usa `(select auth.uid())`.

## Papéis e permissões

| Papel     | Lê                                         | Escreve                                      |
|-----------|--------------------------------------------|----------------------------------------------|
| dono      | tudo da academia                           | tudo; único que cria/altera outro dono       |
| admin     | tudo da academia                           | catálogo, equipe, alunos, matrículas, financeiro |
| professor | alunos, matrículas, presenças, graduações, catálogo | presenças, graduações (sem financeiro) |
| recepcao  | alunos, matrículas, presenças, cobranças, graduações, catálogo | alunos, matrículas, presenças, cobranças |
| aluno     | próprio cadastro (ou dos filhos), catálogo | só via RPC (check-in)                        |
| totem     | só o próprio vínculo                       | nada; só as RPCs do QR de check-in           |

A coluna "Lê" é o que o RLS deixa ler (catálogo = modalidades, faixas,
professores, turmas, horários e planos, que qualquer membro lê). A tela pode
mostrar menos: o menu do painel esconde Matrículas do professor.

Helpers SQL:
- `tem_papel(academia_id, papeis[])`: leitura. Sem lista de papéis vale para
  qualquer membro, **menos o `totem`**, que só entra quando a lista o cita.
  Vínculo com `vale_a_partir` (gravado no aceite do convite) só vale para
  tokens emitidos depois dele (`iat` do JWT) e de uma sessão viva do usuário
  que é a do aceite (`sessao_do_aceite`) ou foi criada depois do marco.
- `pode_gerir(academia_id, papeis[])`: escrita; exige também assinatura do
  SaaS em dia. Academia suspensa ou com trial vencido lê, mas não altera.
- `academia_ativa(academia_id)`: assinatura ativa ou trial válido.
- `sou_o_aluno(aluno_id)`: o login é o aluno ou o responsável dele.
- `hoje_academia(academia_id)`: data de hoje no fuso da academia. Use no lugar
  de `current_date` em qualquer regra de negócio.

Gatilho `membros_academia_ultimo_dono`: nenhuma alteração pela API deixa a
academia sem dono ativo (`hint = ultimo_dono`), e a perda de poder de um dono
ou admin trava a academia, como as funções de convite. Conta só outro dono
com acesso (vínculo por convite exige a prova de senha válida), com a conta
dele travada durante a saída. Se esse dono trocar a senha fora do fluxo
depois, ele mesmo recupera o acesso refazendo a prova pela `concluir-senha`.
Refazer a prova derruba as outras sessões da conta e move o marco do vínculo
(`vale_a_partir`) para depois dela: o front renova a sessão em seguida. Exclusão lógica de conta
no Auth (`deleted_at`) é proibida: o gatilho `auth_users_exclusao_logica`
recusa para todos (`exclusao_logica_bloqueada`); conta se apaga de verdade,
e o delete em cascata leva os vínculos.

Entrada na equipe só pelo convite (`aceitar_convite`) ou por `criar_academia`:
`authenticated` não insere em `membros_academia` e só atualiza `papel` e
`ativo` (trocar o titular do vínculo é só para o `service_role`). Nenhum
update pela API leva um vínculo de aluno ou totem para a equipe (gatilho
`membros_academia_sem_atalho`). Toda alteração direta de um vínculo pela API
trava a academia e reconfere o papel e a assinatura de quem altera.

**Única exceção** à regra "suspensa lê, mas não altera": `anonimizar_aluno`
usa `tem_papel` (dono, admin) sem checar a assinatura, porque pedido de
titular (LGPD) não depende de pagamento. Coberta por
`supabase/tests/financeiro/permissoes.test.sql`. Não crie outra exceção sem
aprovação.

Plano, status e slug da academia só mudam via `service_role` (billing do SaaS).

## RPCs e views existentes

| Nome                                   | Quem chama   | Faz                                                        |
|----------------------------------------|--------------|------------------------------------------------------------|
| `criar_academia(nome, slug)`           | logado       | onboarding: cria academia em trial e vira dono; recusa slug reservado (`painel`, `portal`, `api`, `admin`, `entrar`, `assets`, `convites`) |
| `academia_publica(slug)`               | anon         | dados públicos para a página de matrícula                  |
| `matricula_online(slug, dados)`        | anon         | cria aluno + matrícula `pendente` (recepção aprova)        |
| `vincular_meu_cadastro_aluno()`        | logado       | liga login (e-mail confirmado) aos alunos ativos           |
| `fazer_checkin(turma_id, token, aluno_id?)` | aluno   | check-in por QR com token rotativo, dentro do horário da aula; bloqueia atraso > `dias_tolerancia` |
| `emitir_token_checkin(turma_id)`       | equipe, totem | token do QR da turma (janela atual)                       |
| `totem_turmas_agora(academia_id)`      | equipe, totem | turmas com check-in aberto agora                          |
| `rotacionar_segredo_checkin(academia_id)` | dono, admin | invalida todos os QR em uso                              |
| `baixar_cobranca_manual(cobranca_id, ...)` | secretaria   | baixa de cobrança não emitida no gateway (`baixa_por`, `baixa_em`) |
| `cancelar_cobranca(cobranca_id)`       | secretaria   | cancela cobrança não emitida; cobrança nunca é apagada     |
| `gerar_cobrancas_matricula(matricula_id)` | secretaria | gera na hora as cobranças recorrentes da matrícula         |
| `gerar_cobrancas_agendado()` (procedure) | job pg_cron (service_role) | todo dia às 06:00 UTC gera as cobranças das academias ativas, uma por vez (`gerar_cobrancas_da_academia`, com commit e erro isolado); registra em `cobrancas_geracao_log` (dono e admin leem; 180 dias) |
| `criar_matricula(academia_id, dados)`  | secretaria   | matrícula `ativa` e turmas numa transação, `cobrar_a_partir` opcional; com plano, exige dia de vencimento; não gera cobrança |
| `aprovar_matricula(matricula_id, dia_vencimento?)` | secretaria | aprova matrícula `pendente` (da matrícula online), com início e cobrança a partir da aprovação; ativa o aluno |
| `encerrar_matricula(matricula_id, data_fim)` | secretaria | define ou corrige o fim (não antes do início; pode ser no passado); devolve quantas pendentes vencem depois dele, sem cancelar |
| `trancar_matricula(matricula_id)` / `destrancar_matricula(matricula_id)` | secretaria | trancada não gera cobrança nem aceita check-in, mas ocupa a turma; trancar devolve as pendentes de hoje em diante; destrancar (só a trancada em andamento) reativa o aluno |
| `salvar_turma(academia_id, dados, turma_id?)` | dono, admin | turma e horários numa transação; turma com presença não troca de modalidade |
| `anonimizar_aluno(aluno_id)`           | dono, admin  | LGPD: substitui o delete de aluno                          |
| `criar_convite_interna(user_id, academia_id, email, papel)` | Edge Function `convidar-membro` (service_role) | convite da equipe por e-mail (dono convida até dono; admin, até admin), um pendente por e-mail e academia, 7 dias; devolve o estado da conta só para a função; limite de reenvio e diário |
| `reenviar_convite_interna(user_id, academia_id, convite_id, papel_esperado)` | Edge Function `convidar-membro` (service_role), quando o pedido traz `convite_id` | reenvio de um convite visto na lista: sob as travas, confere que ele é da academia, está pendente e tem o papel esperado (senão `convite_mudou`) e segue por `criar_convite_interna` com o e-mail do próprio convite |
| `confirmar_envio_convite_interna(envio_id)` / `liberar_envio_convite_interna(envio_id)` | Edge Function `convidar-membro` (service_role) | confirma a reserva de envio quando o provedor aceita (o intervalo conta dali) ou a tira da cota quando ele recusa de vez |
| `definir_senha_comprovada_interna(user_id, sessao, senha, aal?, operacao?)` | Edge Function `concluir-senha` (service_role) | grava a senha nova (bcrypt) e a prova (horário, sessão, hash dessa senha e a operação do envio) na mesma operação, com a conta travada; o aceite e o vínculo por convite exigem a prova; uma prova da mesma sessão que ainda vale não é substituída: outra operação, chamada sem operação ou a mesma operação com outra senha recebem `senha_ja_definida` (a repetição idêntica, `senha_repetida`) |
| `neutralizar_conta_nao_confirmada_interna(user_id)` | Edge Function `convidar-membro` (service_role) | conta com o e-mail do convidado ainda não confirmada: com a conta travada, derruba a senha, as sessões e os tokens de uso único e marca `definir_senha`; conta já confirmada não é tocada (devolve false) |
| `conta_nao_confirmada_por_email_interna(email)` | Edge Function `convidar-membro` (service_role) | id da conta não confirmada do endereço (o cadastro que surgiu no meio do convite), ou null |
| `registrar_tentativa_senha_interna(user_id, sessao, aal)` | Edge Function `concluir-senha` (service_role) | registra a tentativa de definir a senha (transação própria, antes do bcrypt); confere antes a sessão e, com MFA, o aal (sem debitar); `limite` a partir da sexta em 15 minutos |
| `conferir_envio_convite_interna(envio_id)` | Edge Function `convidar-membro` (service_role) | antes de qualquer chamada ao Auth: reserva em aberto e convite pendente e no prazo; senão libera a reserva e devolve false |
| `assumir_envio_convite_interna(envio_id)` / `liberar_reservas_abandonadas_interna(idade?)` | Edge Function `convidar-membro` / job pg_cron a cada minuto (service_role) | o worker assume a reserva logo antes de chamar o Auth (`tentativa_em`); o job libera a reserva que ninguém assumiu em 2 minutos |
| `expurgar_convites_envios(lote?)` | job pg_cron (06:30 UTC) | apaga de `convites_envios` os registros fora das janelas da C10 (mais de 3 dias), em lotes |
| `cancelar_convite(convite_id, papel_esperado?)` | dono, admin | cancela convite pendente (admin não cancela o de dono); com `papel_esperado` (o front sempre manda), `convite_mudou` se o convite foi reenviado com outro papel |
| `meus_convites()` / `aceitar_convite(convite_id, papel_esperado?)` / `recusar_convite(convite_id, papel_esperado?)` | logado | convites pendentes do e-mail confirmado do login, com `academia_ativa` (suspensa: aceite e recusa recusados); o aceite grava em `membros_academia` (novo, reativação ou troca do papel `aluno`); com `papel_esperado` (o front sempre manda o papel mostrado), recusa com `convite_mudou` se o convite foi reenviado com outro papel; a recusa com `papel_esperado` confere o mesmo |
| `equipe_da_academia(academia_id)` | dono, admin | membros da equipe e o totem, sem o papel `aluno`; e-mail só de vínculo verificado (`membros_academia.verificado`: convite aceito, criação da academia ou `service_role`; os anteriores ao convite ficam sem e-mail até um aceite) |
| `convites_pendentes_da_academia(academia_id)` | dono, admin | convites com status pendente (os vencidos também) e `de_quem_pode`, calculado no servidor (`convite_de_quem_pode` não é executável por `authenticated`) |
| `meu_convite_aceito(convite_id)` | logado | o convite (pelo id) foi aceito por este login; a tela consulta depois de repetir um aceite com a resposta perdida (a repetição espera a tentativa em andamento) |
| `minha_prova_de_senha()`               | logado       | a prova de senha da sessão do token vale (desta sessão, senha atual comprovada, sem `definir_senha`), a operação que a gravou e a sessão do token lido; a tela consulta depois de uma resposta perdida da `concluir-senha` |
| `vinculo_espera_prova()`               | logado       | algum vínculo de equipe ativo, aceito por convite, só não vale porque a senha atual não é a comprovada (trocada fora da `concluir-senha`); `/painel/convites` oferece a senha nova mesmo sem convite |
| `sessao_precisa_renovar()`             | logado       | algum vínculo de equipe ativo só não vale para o token por ser de antes do marco (renovar o faz valer); o painel consulta antes de listar as academias |
| `registrar_graduacao(academia_id, dados)` | dono, admin, professor | graduação com data no dia da academia (nunca no futuro) e grau dentro da faixa |
| `vw_graduacao_atual`                   | equipe/aluno | faixa e grau atuais por modalidade                         |
| `vw_progresso_graduacao`               | equipe/aluno | aulas e meses desde a última graduação, campo `apto`       |
| `vw_inadimplentes`                     | secretaria   | alunos com cobrança pendente vencida                       |

## Convenções

- Banco em português, `snake_case`, tabelas no plural.
- Status como `text` + `check` (não usar enum: é difícil de alterar depois).
- Dinheiro em `numeric(10,2)`. Data de negócio é `date` no fuso da academia
  (`academias.fuso`), não em UTC.
- CPF e telefone só com dígitos; telefone no formato E.164 (55 + DDD + número).
- Um aluno não tem duas matrículas não canceladas com períodos sobrepostos
  na mesma turma: o banco recusa com `hint = matricula_duplicada`. Troca de
  plano = encerrar a antiga na véspera e abrir a nova
  (`docs/specs/matricula-duplicada.md`).
- Mensagens de erro exibidas ao usuário em português. Erro de RPC que o
  front precisa tratar leva um **código estável no `hint`**
  (`raise exception '...' using hint = 'checkin_token_invalido'`); o front
  decide por `error.hint`, nunca pelo texto. Lista em
  `docs/specs/checkin-seguranca.md`.
- Commits no padrão Conventional Commits: `feat(checkin): ...`, `fix(rls): ...`.

## Divisão entre agentes

- **Claude**: escreve no repositório e é o único que mescla. Schema, RLS,
  specs, Edge Functions, front, testes, PRs e merge.
- **Codex**: revisão final de todo PR que muda código que roda (ver
  "Revisão proporcional ao risco"), via plugin do Codex no Claude Code
  (`adversarial-review` com foco), no head final. É dele a linha de
  decisão. Não commita nem abre PR. Sem cota do Codex, o PR espera.
- **Antigravity**: testes visuais manuais no navegador. Não commita nem abre
  PR; o que encontrar vira issue.
- **Gemini** (plugin do Antigravity no Claude Code): primeira revisão, só
  leitura, apenas em PR de front e em PR de risco (financeiro,
  segurança/RLS). Aponta "possíveis problemas"; o Claude faz a triagem e
  responde no PR. **Nunca decide o merge**, nem quando o Codex está sem
  cota. O plugin fica fixo na versão auditada (`v0.3.0`); não atualizar sem
  nova auditoria, e nunca usar `delegate` nem o stop-review-gate.
- **Jules**: só trabalha em issue com a label `jules`, **uma por vez**, e
  só em **testes e ajustes de front sem regra de negócio**.
  - Nada de PR sem issue. PR dele sem issue com a label é fechado.
  - Fora do escopo dele: `supabase/migrations/`, `supabase/functions/`,
    `.github/`, `AGENTS.md`, `CLAUDE.md`, `.claude/`, `package.json`,
    `package-lock.json` e qualquer coisa de RLS, papéis, login ou dinheiro.
    PR que toque nisso é fechado, mesmo que o resto sirva.
  - Todo PR dele passa pelo controle normal, conforme "Revisão
    proporcional ao risco": CI `Banco` verde e a revisão exigida para o
    que ele muda. O Jules não mescla; só o Claude mescla.
- Quem escreveu o PR não é quem revisa: o Claude ou o Jules escrevem, o
  Codex decide a aprovação.
- Uma branch por issue. As do Claude são `claude/<número-da-issue>`; as do
  Jules têm o nome que a ferramenta dele gera. O Claude trabalha só no
  worktree `../honorteam-claude`. A pasta original (`academias`) fica parada
  em `main`: ninguém edita, commita nem troca de branch nela.
- O fluxo completo de uma issue está no comando `/entregar <número>`
  (`.claude/commands/entregar.md`).
- Só para quem tiver Docker: existe **um só** Supabase local. Nunca suba um
  segundo, e confirme com quem coordena antes de `supabase db reset`.

## Revisão proporcional ao risco

| O PR muda | Revisão exigida | Quem libera o merge |
|---|---|---|
| **Código que roda** (lista abaixo) | Codex, sempre. Antes dele, Gemini se for front ou risco (financeiro, segurança/RLS) | linha `APROVADO: <sha>` do Codex |
| **Só testes** (`src/test/`, `supabase/tests/`) **ou só documentação** (`README.md`, `docs/`) | Gemini e revisão do Claude, registradas no PR | o Claude, com CI verde |

Conta como **código que roda**:

- `src/` fora de testes, `supabase/` (menos `supabase/tests/`) e `.github/`;
- **as regras que os agentes executam**: `AGENTS.md`, `CLAUDE.md` e `.claude/`;
- `scripts/`, `package.json`, `package-lock.json` e arquivos de
  configuração (`vite.config.ts`, `tsconfig.json`, `tailwind.config.js`,
  `.nvmrc`, `.gitattributes` e semelhantes).

- Basta um arquivo de código que roda para o PR inteiro cair na primeira
  linha. PR misto não é dividido para escapar do Codex.
- Na dúvida sobre em qual linha um arquivo cai, vale a primeira.
- **Mudança que enfraquece uma trava** precisa, além do Codex, do **ok
  explícito do dono do projeto na sessão, antes do merge**. Travas: a
  revisão (quem revisa, quando o Codex é exigido, a linha de aprovação), o
  CI (jobs, passos, versões fixas, checks exigidos), a proteção do `main`
  (ruleset) e as regras de aprovação prévia do `CLAUDE.md`. O Claude diz no
  PR e na sessão qual trava muda e como, e espera a resposta. Apertar uma
  trava não precisa desse ok.
- No PR só de testes ou só de documentação, o Gemini é obrigatório (não
  depende de ser front ou risco). Se ele estiver fora do ar ou sem cota, o
  PR espera ou vai para o Codex; o Claude não aprova sozinho.
- Nos dois casos o CI `Banco` (`testes` e `front`) precisa estar verde no
  head, e a trava do `main` exige PR e branch atualizada.

## Revisão e merge

- **Nada entra em `main` por commit direto**, nem mudança de regra neste
  arquivo, nem workflow, nem tipos: tudo por PR, com a branch atualizada.
- **Só o Claude mescla PRs em `main`**, com squash, depois da revisão
  exigida para aquele PR ("Revisão proporcional ao risco").
- O Claude roda a revisão do Codex pelo plugin, com a branch já atualizada
  com `main`, e publica a saída de cada rodada no PR **sem editar**. A linha
  de decisão é escrita pelo Codex, nunca pelo Claude.
- Toda revisão externa roda por `scripts/revisao-externa.sh`: worktree
  descartável no head publicado e ambiente por lista de permissão (o revisor
  não herda variável de senha, token ou chave).
- No PR que exige Codex, **aprovação = última linha do comentário de revisão**, com o sha completo
  do head revisado (o plugin a devolve como item de lista, `- APROVADO:
  <sha>`; vale assim):
  - `APROVADO: <sha>` aprova aquele commit, e só ele;
  - `MUDANÇAS: <sha>` pede correção; não é aprovação, mesmo "sem bloqueadores".
- Push depois da aprovação invalida a aprovação: o head novo precisa de
  nova revisão. Rebase também troca o sha. A única exceção é o merge de
  `main` descrito abaixo.
- Se `main` andar depois da aprovação: merge de `main` na branch (não
  rebase). Sem conflito e com `git diff main...head` idêntico ao diff
  aprovado, o Claude registra a verificação no PR e mescla sem nova rodada
  do Codex. Com conflito resolvido ou diff diferente, Codex de novo.
- Antes de mesclar, o Claude confere pela API, nesta ordem:
  1. o PR está **aberto** (não fechado nem já mesclado);
  2. o head do PR é exatamente o sha da linha `APROVADO:` (ou um merge de
     `main` sobre ele, verificado como acima); no PR só de testes ou só de
     documentação, no lugar disso: saída do Gemini e triagem publicadas, e
     revisão do Claude registrada no head atual;
  3. a base do PR é a esperada e não mudou desde a revisão de um jeito que
     altere o que foi aprovado;
  4. o CI `Banco` está verde nesse head, no push e no pull request.
  Se qualquer item falhar, não mescla e avisa.

## Checklist antes de abrir PR

- [ ] CI `Banco` verde no último commit (migrations do zero + pgTAP)
- [ ] Tabela nova: `academia_id` + RLS + políticas + FK composta + trigger
      de academia imutável
- [ ] Testado com 2 academias: usuário de A não lê nem altera nada de B
- [ ] Tipos: `src/types/database.ts` igual ao artifact `database-types` do
      CI da própria branch (o passo de conferência do CI passa)
- [ ] `npm run lint`, `npm test` e `npm run build` passando (o job `front`
      do CI roda os três com Node 24.13.0, a versão do `.nvmrc`)

## Backlog conhecido

- Matrícula online atrás de Edge Function com captcha (Cloudflare Turnstile);
  depois revogar `matricula_online` de `anon`.
- Financeiro: Edge Functions do gateway e do webhook e emissão automática
  das cobranças geradas pelo job diário (spec em `docs/specs/financeiro-gateway-webhook.md`;
  funções `*_interna` e `gateway_*` são só para `service_role`).
- Lembretes no WhatsApp: vencimento, aluno sumido há X dias, apto a graduar.
- Storage de fotos dos alunos: bucket privado, caminho `{academia_id}/{aluno_id}.jpg`.
- Testes de RLS com pgTAP (`supabase test db`).
- `seed.sql` com faixas padrão por modalidade.
