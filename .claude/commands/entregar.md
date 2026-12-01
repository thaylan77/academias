---
description: Entrega uma issue de ponta a ponta — branch, implementação, PR, revisão (Gemini e Codex), CI e merge
argument-hint: '<número da issue>'
---

Entregue a issue `$ARGUMENTS` do começo ao merge em `main`, seguindo o
`AGENTS.md`. Trabalhe no worktree `../honorteam-claude`; a pasta `academias`
fica parada em `main`.

Se `$ARGUMENTS` não for o número de uma issue aberta do repositório, pare e
avise.

## 1. Ler a issue e as dependências

- Leia a issue, os comentários e as specs que ela cita (`docs/specs/`).
- Liste as dependências (issues ou PRs citados como pré-requisito). Se alguma
  ainda não estiver em `main`, **pare e avise** qual falta. Não comece por cima
  de branch de feature.
- Escopo ou caminho em aberto: use as skills `brainstorming` e
  `writing-plans` do superpowers para fechar o plano antes do código. O
  plano fica na sessão ou na descrição do PR, nunca commitado (`CLAUDE.md`,
  "Plugins e skills").

## 2. Branch

- `git fetch origin` e crie `claude/<número-da-issue>` a partir de
  `origin/main` atualizado.

## 3. Implementar

- Siga o `AGENTS.md`: regras multi-tenant, papéis e permissões, convenções e
  códigos estáveis no `hint`.
- Toda mudança vem com teste: pgTAP para banco e RLS (com 2 academias),
  Vitest para o front. Escreva o teste antes (skill `test-driven-development`
  do superpowers) e, diante de bug ou teste que falha sem motivo claro, use a
  `systematic-debugging` antes de mexer no código.
- Tela nova ou redesenho: comece pela skill `frontend-design`. Apresente ao
  dono do projeto o plano visual (paleta, tipografia, layout e o que corrige
  de comportamento) e **espere aprovação antes do código**. Ajuste pequeno de
  tela que já existe não precisa.
- Mudança de schema: o plano vai na descrição do PR. Apresente o plano e
  **espere aprovação antes de escrever a migration** só nos três casos do
  `CLAUDE.md`: perda ou alteração irreversível de dados existentes; mudança
  em RLS, papéis ou vínculo de login; fluxo de dinheiro (cobrança, baixa,
  gateway).
- Migration nova com `npx supabase@2.119.0 migration new <nome>`. Nunca edite
  migration já aplicada.

## 4. Rodar localmente o que der

- pgTAP em PGlite (não há Docker nem Supabase local nesta máquina).
- `npm test`, `npm run lint` e `npm run build`.
- Isso ajuda a desenvolver, mas não conta como verde: o verde oficial é o CI.
  Diga no PR o que rodou onde.
- Antes de dizer que terminou, siga a skill `verification-before-completion`
  do superpowers: só conta como feito o que você rodou e viu passar nesta
  sessão.
- **`/security-review`** antes de abrir o PR quando a branch muda
  `supabase/` (migrations, RPCs, RLS, Edge Functions), login ou papéis,
  dinheiro, `.github/` ou `.claude/`. Ele lê as categorias do projeto de
  `.github/seguranca/categorias-do-projeto.txt` (no `origin/main`). Corrija
  o que proceder antes do PR e registre no PR que rodou e o resultado.

## 5. Atualizar com `main`, abrir o PR e revisar

A revisão é proporcional ao risco (`AGENTS.md`, "Revisão proporcional ao
risco"). Antes de pedir revisão, classifique o PR pelo `git diff --name-only
origin/main...HEAD`:

- **Muda código que roda** (basta um arquivo): `src/` fora de testes,
  `supabase/` fora de `supabase/tests/`, `.github/`, `AGENTS.md`, `CLAUDE.md`,
  `.claude/`, `scripts/`, `package.json`, `package-lock.json` ou arquivo de
  configuração. **Gemini primeiro**, se for front ou risco, e **Codex por
  último**, no head final. A decisão é **só a linha do Codex**.
- **Só testes ou só documentação** (`README.md`, `docs/`): Gemini (5.3,
  obrigatório aqui) e a sua revisão (5.6). Não gaste rodada do Codex.

Na dúvida, vale o primeiro caso.

**Mudança que enfraquece uma trava** (revisão, CI, proteção do `main`, regra
de aprovação prévia): além do Codex, diga no PR e na sessão qual trava muda
e como, e **só mescle depois do ok explícito do dono do projeto**.

### 5.1 Preparar, nesta ordem

1. Traga `main` para a branch (merge, não rebase).
2. Commit e push da branch, **ainda sem PR**.
3. Se a branch muda o schema: espere o CI de push falhar no passo de tipos,
   baixe o artifact `database-types` daquela execução, commite como
   `src/types/database.ts` e faça push de novo.
4. Espere o CI `Banco` de **push** ficar verde no último commit.
5. Confira o "Checklist antes de abrir PR" do `AGENTS.md` e só então abra o
   PR com base `main` (`Closes #<número>`). É nele que as rodadas de revisão
   são publicadas.

As revisões rodam no head do PR, que já tem os tipos e o CI de push verde.

### 5.2 Como toda revisão externa roda

**Sempre por `scripts/revisao-externa.sh`**, sem exceção. Nunca chame os
plugins direto no worktree de trabalho. O script garante:

1. **Worktree descartável** (`../honorteam-revisao-<sha>`), criado no head já
   publicado e removido no fim. O revisor vê só o que está commitado: nada de
   `.env`, arquivo ignorado ou alteração solta.
2. **Ambiente por lista de permissão**: o processo do revisor recebe só
   `PATH`, `PATHEXT`, `SYSTEMROOT`, `COMSPEC`, `USERPROFILE`, `HOME`,
   `APPDATA`, `LOCALAPPDATA`, `TEMP` e `TMP`. Nenhuma outra variável passa,
   tenha ou não nome de segredo (`SUPABASE_DB_PASSWORD`,
   `SUPABASE_ACCESS_TOKEN`, `GH_PAT`...). Codex e `agy` autenticam por arquivo
   e pelo Gerenciador de Credenciais, não por variável.
3. **Versões fixas dos plugins.** A do Antigravity é a auditada; não
   atualize sem nova auditoria.

O sha tem de ser o head publicado do PR. Depois de rodar, confira que
`git worktree list` não mostra mais a pasta de revisão. O worktree
descartável não tem `node_modules`: a revisão é estática, e quem roda lint,
testes e build é você (passo 4) e o CI. Para mudar a lista de variáveis ou
as versões, mude o script por PR.

Não gaste rodada de revisor com teste de ambiente ou de ferramenta.

### 5.3 Primeira revisão: Gemini (plugin do Antigravity)

Em PR de **front**, em PR de **risco** (financeiro, segurança/RLS) e em
**todo PR só de testes ou só de documentação**. Nos demais, vá direto ao 5.3.1.

```bash
scripts/revisao-externa.sh gemini "$(git rev-parse HEAD)" "<saída>" "<foco>"
```

Sempre em modo só leitura; nunca `delegate`. O Gemini só enxerga o diff que
vai no prompt, então o **foco** leva o contexto que falta:

- o que a issue pede;
- um **resumo do `AGENTS.md`** no que toca o PR (regras multi-tenant, papéis
  e permissões, `error.hint`, convenções relevantes);
- a **seção da spec** que o PR implementa ou altera (`docs/specs/`), copiada
  ou resumida, com o que o banco já garante (RPCs, hints, RLS);
- a instrução de responder em português, **só com base no prompt, sem usar
  ferramentas nem executar comandos** (no modo só leitura o comando é negado
  e a resposta volta vazia);
- o pedido de classificar cada achado como **"possível problema"**, com
  arquivo, linha e o motivo. Ele não decide o que bloqueia: quem faz a
  triagem é você.

**Tamanho**: foco e diff vão juntos na linha de comando, que no Windows não
aceita mais que ~32 mil caracteres; acima disso o plugin volta vazio em
segundos. Mantenha o foco enxuto e, se não couber, divida por grupo de
arquivos (uma chamada por parte, mantendo juntos os arquivos que se
explicam):

```bash
scripts/revisao-externa.sh gemini "$SHA" "<saída-1>" "<foco, parte 1 de N>" src/a.tsx src/b.ts
scripts/revisao-externa.sh gemini "$SHA" "<saída-2>" "<foco, parte 2 de N>" src/c.ts
```

Depois:

- Publique a saída do Gemini no PR **sem editar** (uma por parte) e registre
  se foi em partes e quais arquivos ficaram em cada uma.
- **Triagem**, num comentário seu: cada achado com fundamento é corrigido
  agora ou vira issue; cada achado sem fundamento leva **uma linha** dizendo
  por que não procede.
- Erro 503 do serviço é passageiro: repita. Se a revisão voltar vazia ou com
  erro (cota, login, tempo esgotado), diga isso no PR, não trate como
  revisão limpa e siga para o Codex.
- Se o diff de **um só arquivo** passa do limite da linha de comando, a parte
  dele volta vazia e repetir não adianta. Diga no PR qual arquivo ficou sem o
  Gemini e peça no foco do Codex que revise esse arquivo inteiro.

### 5.3.1 Comentários da Action "Segurança"

Vale para **todo PR**, com ou sem Gemini. O workflow `Segurança`
(`.github/workflows/seguranca.yml`) roda a cada push de PR aberto pelo dono
do repositório e comenta sozinho os achados. É informativo: não é check
exigido e **não decide nada**.

- Faça a triagem dos comentários dele no mesmo formato da do Gemini (e no
  mesmo comentário, quando houver Gemini): cada achado com fundamento é
  corrigido ou vira issue; cada um sem fundamento leva uma linha dizendo por
  que não procede.
- Como ela roda de novo a cada push, a triagem não é de uma vez só: **antes
  do merge** (passo 7), confira a execução do `Segurança` no head atual e
  inclua na triagem os comentários que chegaram depois da última.
- **Regra da conferência** (a mesma do passo 7). O workflow dispara em
  todo `pull_request`, então **todo head de PR tem uma execução esperada**
  (quando a análise não cabe, o que fica pulado é o job ou a etapa, não a
  execução). Ache a execução **deste PR e do head atual** e leia a etapa da
  Action, não o resultado do workflow, que fica verde mesmo quando a análise
  é pulada. O sha sozinho não basta: outro PR pode ter o mesmo head, e a
  Action publica os achados pelo número do PR.

  **PR de fork** (`gh pr view <n> --json isCrossRepository` dá `true`): o
  workflow nunca analisa PR de fork (o job exige branch do próprio
  repositório), e o GitHub pode não associar a execução ao PR. Não procure
  a execução: registre no PR "PR de fork: a Action Segurança não roda" e
  siga, mantendo a triagem de qualquer comentário que a Action tenha
  publicado. Os casos abaixo valem para PR de branch do próprio repositório.

  ```bash
  # execuções do head atual vindas da branch do PR
  gh run list --workflow "Segurança" --event pull_request \
    --branch <branch do PR> --commit <sha do head> --json databaseId,status --jq '.[]'
  # para cada id: tem de ser deste PR e deste sha
  gh api repos/{owner}/{repo}/actions/runs/<id> \
    --jq '{head_sha, prs: [.pull_requests[].number]}'
  gh run view <id> --json status,headSha,jobs \
    --jq '.status, .headSha, (.jobs[].steps[] | select(.name | startswith("Run anthropics/claude-code-security-review")) | .conclusion)'
  ```

  Só valem as execuções cujo `head_sha` é o head atual **e** cujo
  `pull_requests` contém o número deste PR. Pode haver mais de uma (por
  exemplo, PR reaberto sem mudar o head): **todas** precisam estar
  `completed`, e quem decide o caso é a **mais recente** (maior
  `databaseId`), com a etapa dela.

  1. **Nenhuma execução que confirme o PR e o sha, consulta que falhou, ou
     qualquer uma delas com `status` diferente de `completed`** (na fila ou
     rodando): **não mescle**. Espere
     (`gh run watch <id>` quando houver id) e confira de novo; a análise pode
     publicar achados depois. Ausência não é "não rodou".
  2. **Todas terminadas, etapa da mais recente com `success`:** os comentários dela entram
     na triagem.
  3. **Todas terminadas, etapa da mais recente `skipped`, `failure` ou `cancelled`, ou job
     pulado** (PR de outro autor): registre no PR que a análise não rodou e
     por quê (segredo ausente, branch andou durante a análise, PR de outro
     autor, falha); não trate como revisão limpa. Com o registro feito, pode
     seguir.

  Em qualquer caso, **todo comentário que a Action publicou no PR**, de
  qualquer execução, está na triagem antes do merge: o caso da mais recente
  diz se a análise do head atual rodou, mas não dispensa a triagem do que
  execuções anteriores publicaram.

  O resultado da análise nunca bloqueia o merge; a conferência incompleta
  (caso 1) e comentário da Action sem triagem, sim.
- O `requesting-code-review` do superpowers não substitui nem o Gemini, nem a
  Action, nem o Codex.

### 5.4 Revisão final: Codex

Em todo PR que muda código que roda. Roda **uma vez, no head final**, depois
das correções vindas do Gemini:

```bash
scripts/revisao-externa.sh codex "$(git rev-parse HEAD)" "<saída>" "<foco>"
```

O foco diz o que a issue pede, cita o arquivo que ficou sem o Gemini (se
houver), manda seguir o `AGENTS.md`, responder em português e terminar com
uma única linha final:
`APROVADO: <sha completo do head>` ou `MUDANÇAS: <sha completo do head>`.
O plugin devolve essa linha como último item da lista "Next steps"
(`- APROVADO: <sha>`): vale assim, desde que seja a última linha, o sha seja
o head e o campo `Verdict` do Codex concorde (`approve`).

- Publique a saída de **cada rodada** no PR, **sem editar**. Nunca escreva
  nem corrija a linha de decisão você mesmo.
- `MUDANÇAS`: corrija os bloqueadores, commit, push e repita o Codex no head
  novo. Não repita o Gemini por causa disso.
- **Codex sem cota ou fora do ar: o PR espera.** O Gemini nunca decide no
  lugar dele, nem em PR de documentação.

### 5.5 O Gemini acrescentou algo?

Em todo PR que teve revisão do Gemini, depois da rodada do Codex, registre
no PR uma linha:

`Gemini acrescentou algo além do Codex: sim — <achado>` ou
`Gemini acrescentou algo além do Codex: não`.

Conta como "sim" um achado com fundamento (corrigido ou transformado em
issue) que o Codex não levantou. Antes de registrar, veja as linhas dos dois
PRs anteriores que tiveram Gemini: com **três "não" seguidos**, avise o
usuário para decidir se desinstala o plugin.

### 5.6 PR só de testes ou só de documentação: sua revisão

No lugar do Codex. Depois da triagem do Gemini, releia o diff inteiro no
head final e publique um comentário "Revisão do Claude" com:

- o head revisado (sha completo) e a lista de arquivos, mostrando que
  nenhum é código que roda;
- o que conferiu: em teste, se cada um falha quando o comportamento testado
  quebra (rode contra o código alterado de propósito, quando der); em
  documentação, se cada afirmação bate com o repositório;
- o que ficou de fora.

Commit depois desse comentário pede novo comentário no head novo. Se o
Gemini estiver fora do ar ou sem cota, o PR espera ou vai para o Codex:
você não aprova sozinho.

## 6. CI verde

- Espere o CI `Banco` (banco e front) ficar verde no head, no push e no pull
  request.
- Commit seu depois da aprovação (inclusive de tipos) troca o conteúdo
  aprovado e pede nova rodada do Codex. A única exceção é o merge de `main`
  do passo 7.

## 7. Merge com squash

Mescle (squash) só se **todos** valerem, conferidos pela API nesta ordem:

1. o PR está aberto;
2. a revisão exigida está feita no head atual:
   - PR com código que roda: a última linha da revisão do Codex é
     `APROVADO: <sha>` e esse sha é o head atual do PR, ou vale o
     reaproveitamento abaixo;
   - PR só de testes ou só de documentação: saída do Gemini e triagem
     publicadas, e o comentário "Revisão do Claude" (5.6) no head atual;
3. a base é `main`;
4. o CI `Banco` (`testes` e `front`) está verde no head atual, no push e
   no pull request;
5. a branch está atualizada com `main` (a trava do `main` recusa o merge se
   não estiver);
6. se o PR enfraquece uma trava, o dono do projeto deu o ok explícito na
   sessão;
7. as execuções do `Segurança` **deste PR** (número do PR em
   `pull_requests`) **e do head atual** foram conferidas pela "Regra da
   conferência" da 5.3.1: existem, **todas** estão `completed`, o caso 2
   ou o caso 3 da **mais recente** foi cumprido, e **todo comentário que a
   Action publicou no PR**, de qualquer execução, está na triagem. Nenhuma
   execução que confirme o PR e o sha, consulta falhando, alguma ainda em
   andamento (caso 1) ou comentário da Action sem triagem impede o merge.
   PR de fork (`isCrossRepository`) não procura execução: basta o registro
   "PR de fork: a Action Segurança não roda" e a triagem dos comentários.

Se qualquer item falhar, não mescle e avise.

### Reaproveitamento da aprovação quando `main` anda

Se depois do `APROVADO` a branch precisar receber `main`:

1. Guarde o diff aprovado **antes** de atualizar:
   `git diff origin/main...<sha aprovado> > aprovado.diff` (com `origin/main`
   ainda no ponto em que a revisão rodou; se já andou, use a base antiga:
   `git diff <merge-base antigo> <sha aprovado>`).
2. Faça merge de `main` na branch (não rebase).
3. **Sem conflito** e `git diff origin/main...HEAD` **idêntico** a
   `aprovado.diff`: registre a verificação no PR (sha aprovado, sha novo, que
   o merge não teve conflito e que os diffs são iguais), espere o CI no head
   novo e mescle **sem nova rodada do Codex**.
4. **Com conflito resolvido**, ou diff diferente em qualquer linha: Codex de
   novo no head novo.

## 8. Depois do merge

- Se o PR trouxe migration: na pasta `academias`, `git pull origin main`
  (ela não se atualiza sozinha com o merge pela API), confira que a migration
  está lá e só então `npx supabase@2.119.0 db push` no `honorteam-dev`.
- Confira que a issue fechou e diga o que foi entregue e o que rodou onde.

## 9. Quando parar e perguntar

Siga sem perguntar, exceto:

- decisão de produto (regra de negócio que a issue ou a spec não define);
- plano de schema que cai num dos três casos de aprovação prévia (passo 3);
- plano visual de tela nova ou redesenho (passo 3);
- risco que só o dono pode aceitar (por exemplo, um achado de segurança que
  a correção possível só reduz): mostre o risco que fica e as opções;
- o PR enfraquece uma trava (passo 5): espere o ok explícito antes do merge;
- você e o Codex discordarem **duas vezes no mesmo ponto**: pare, mostre as
  duas posições e espere a decisão;
- dependência fora de `main` (passo 1).
