# Honor Team SaaS

Gestão para academias de artes marciais: alunos, matrícula online, turmas,
frequência por check-in, graduações (faixas e graus) e financeiro. Cada
academia é um tenant isolado no mesmo banco.

![Painel da equipe: lista de turmas por modalidade e catálogo](docs/imagens/painel-turmas.png)

## Estado atual

O que já existe em `main`:

- **Banco** (Supabase, Postgres): schema multi-tenant com RLS em todas as
  tabelas, papéis da equipe (dono, admin, professor, recepção, totem),
  matrícula online, check-in por QR com token rotativo, graduações,
  financeiro (cobranças, recorrência, baixa manual, inadimplência) e
  convite de membros da equipe. Duas matrículas não canceladas do mesmo
  aluno, na mesma turma e com períodos sobrepostos, são recusadas pelo
  banco; turma e horários são gravados numa transação só.
- **Convite da equipe** (banco e Edge Functions): o dono ou o admin
  convida pelo e-mail, com um papel (o admin não convida dono). O convite
  vale 7 dias e tem limite de reenvio; o aceite exige o e-mail confirmado
  e a senha definida no fluxo do convite. Nenhuma alteração pela API deixa
  a academia sem dono ativo. As telas ainda não estão em `main` (ver
  [Próximos passos](#próximos-passos)).
- **Edge Functions** (Deno): `convidar-membro`, que cria o convite e manda
  o e-mail pelo Supabase Auth, e `concluir-senha`, que grava a senha do
  convidado junto com a prova que o aceite exige. São as únicas que usam
  a `service_role`.
- **Testes**: pgTAP de RLS, check-in, matrícula, turmas, financeiro,
  portal e convites, incluindo cenários de isolamento entre academias e de
  concorrência; Deno para as Edge Functions, com o Auth simulado e, no CI,
  contra o Auth local; Vitest para o front.
- **Front** (React + Vite + TypeScript + Tailwind):
  - páginas públicas: matrícula online, check-in do aluno e totem com o QR
    da turma;
  - **painel da equipe**: login e escolha de academia, alunos (lista,
    ficha, cadastro, edição e anonimização), turmas (horários,
    matriculados, check-ins da aula, modalidades e professores),
    matrículas (aprovação das pendentes da matrícula online, matrícula
    feita no painel, encerramento e trancamento), cobranças (lista,
    inadimplentes, baixa manual, cancelamento, geração na hora e resultado
    da geração automática) e graduações (progresso, registro e catálogo de
    faixas), com cada papel vendo só o que pode;
  - **portal do aluno** (`/portal`): o aluno ou o responsável entra por
    link mágico (o mesmo acesso da tela de check-in) e vê a graduação e o
    histórico de presenças dos próprios cadastros, ou dos filhos, ligados
    ao e-mail com que entrou.
- **Geração diária de cobranças** das academias ativas pelo `pg_cron`,
  com registro de cada execução e das falhas por academia.

## Próximos passos

Os itens com número são issues abertas; a lista completa está nas
[issues](https://github.com/thaylan77/academias/issues).

**Em andamento**

- Telas Equipe e `/painel/convites`
  ([#102](https://github.com/thaylan77/academias/issues/102)). O banco e
  as Edge Functions já estão em `main`.
- Novo design da matrícula pública
  ([#93](https://github.com/thaylan77/academias/issues/93)).

**Cadastro e assinatura das academias**

- Cadastro de academia nova em `/comecar`
  ([#104](https://github.com/thaylan77/academias/issues/104)).
- Assinatura do SaaS no Stripe: planos, checkout, webhook e limite de
  alunos ([#105](https://github.com/thaylan77/academias/issues/105)).
- Termos de uso, com a regra de encerramento e retenção revisada por
  advogado ([#31](https://github.com/thaylan77/academias/issues/31),
  aguardando decisão).

**Pagamento dos alunos**

- Edge Functions do gateway de pagamento e do webhook
  ([#17](https://github.com/thaylan77/academias/issues/17)). Schema e RLS
  já existem; o desenho está
  [na spec](docs/specs/financeiro-gateway-webhook.md).
- Minhas cobranças no portal do aluno, com link de pagamento
  ([#75](https://github.com/thaylan77/academias/issues/75)).

**Segurança**

- Captcha na matrícula online, com Edge Function e Turnstile
  ([#42](https://github.com/thaylan77/academias/issues/42)).
- Telefone da matrícula online validado no servidor
  ([#97](https://github.com/thaylan77/academias/issues/97)).
- Escritas de negócio exigindo sessão viva no Auth
  ([#83](https://github.com/thaylan77/academias/issues/83)).
- Pareamento do totem por código de uso único
  ([#15](https://github.com/thaylan77/academias/issues/15)).

**Depois**

- Encerramento de academia
  ([#19](https://github.com/thaylan77/academias/issues/19)).
- Login do aluno por WhatsApp
  ([#32](https://github.com/thaylan77/academias/issues/32), aguardando
  decisão).
- Lembretes no WhatsApp e fotos dos alunos (backlog do
  [AGENTS.md](AGENTS.md)).

## Telas

As imagens foram tiradas do front rodando localmente, com dados de
demonstração (nomes e números fictícios).

### Matrícula online

Página pública da academia, para o visitante pedir a matrícula. O pedido
chega à recepção como matrícula pendente.

<p>
  <img src="docs/imagens/matricula-online.png" alt="Matrícula online no computador: turmas, horários e planos da academia" width="68%">
  <img src="docs/imagens/matricula-online-celular.png" alt="Matrícula online no celular" width="28%">
</p>

### Painel da equipe

Login com e-mail e senha. Quem é da equipe de mais de uma academia escolhe
em qual entrar. Academia com assinatura suspensa abre só para consulta; a
única alteração que continua valendo é a anonimização de aluno (LGPD), que
não depende de pagamento.

![Login do painel da equipe](docs/imagens/painel-login.png)

**Alunos**: busca por nome ou CPF, filtro por situação e ficha com dados,
matrículas e situação financeira. Dono, admin e recepção cadastram e
editam; professor só consulta; anonimização (LGPD) só para dono e admin.

![Lista de alunos com busca e situação](docs/imagens/painel-alunos.png)

![Ficha do aluno com dados, matrículas e situação financeira](docs/imagens/painel-aluno-ficha.png)

**Turmas**: agrupadas por modalidade, com professor, público, capacidade e
horários no fuso da academia. Turma sem horário avisa que não aceita
check-in por QR. A ficha mostra os horários, os alunos com matrícula
vigente e os check-ins da aula. Modalidades e professores (o catálogo que
as turmas usam) ficam na mesma seção. Só dono e admin cadastram e
editam; professor e recepção consultam.

![Ficha da turma com horários e alunos matriculados](docs/imagens/painel-turma-ficha.png)

**Matrículas**: pedidos pendentes da matrícula online para aprovar,
matrícula feita no painel (turmas e plano numa transação só, com dia de
vencimento quando há plano), encerramento e trancamento. Dono, admin e
recepção operam; o professor não acessa a seção (as matrículas do aluno
aparecem para ele na ficha do aluno).

**Cobranças**: inadimplentes, lista das cobranças com baixa manual e
cancelamento, e geração na hora das cobranças de uma matrícula. Dono,
admin e recepção operam; professor não acessa o financeiro. Só dono e
admin veem o resultado da última geração automática e as falhas.

**Graduações**: progresso de cada aluno desde a última graduação (aulas,
meses e se está apto), registro de graduação e catálogo de faixas por
modalidade. Dono, admin e professor registram; só dono e admin editam as
faixas; recepção consulta.

### Portal do aluno

Em `/portal`, o aluno ou o responsável pede o link mágico pelo e-mail (o
mesmo acesso da tela de check-in) e vê, dos próprios cadastros ou dos
filhos ligados a esse e-mail, a faixa e o grau atuais e o histórico de
presenças, da mais recente para a mais antiga, com a turma e como cada
uma foi registrada (QR, recepção ou professor). Quem tem cadastro em mais
de uma academia vê os de todas elas.

### Totem de presença

Tela do aparelho que fica na academia e projeta o QR de check-in da turma.
Exige o login de alguém da equipe ou de um usuário com o papel `totem`,
criado só para o aparelho (ele não altera nada; só gera o QR).

![Acesso ao totem de presença](docs/imagens/totem.png)

## Rodando o front

Requer Node 24.13.0 (a mesma versão do CI, fixada no `.nvmrc`).

```bash
npm ci
npm run dev
```

O servidor de desenvolvimento sobe em HTTPS com certificado autoassinado
(a câmera do check-in exige HTTPS). Sem `.env.local`, as páginas públicas
rodam com dados simulados e a academia de demonstração `honor-demo-a`, e o
painel entra (com qualquer e-mail e senha) em duas academias de
demonstração, ainda sem alunos nem turmas. Para o painel com dados, aponte
para um projeto Supabase.

Para apontar para um projeto Supabase, crie `.env.local`:

```bash
VITE_SUPABASE_URL=https://<ref>.supabase.co
VITE_SUPABASE_ANON_KEY=<chave anon/publishable>
```

Só a chave `anon` entra aqui. A `service_role` nunca vai para o front nem
para o repositório.

Rotas:

| Endereço                     | Tela                                       |
|------------------------------|--------------------------------------------|
| `/{slug}/matricula`          | matrícula online (visitante anônimo)       |
| `/{slug}/checkin`            | check-in do aluno pelo QR da turma         |
| `/{slug}/totem`              | totem da academia (login da equipe ou do papel `totem`) |
| `/painel`                    | painel da equipe: login e escolha de academia |
| `/painel/{slug}/{seção}`     | seções do painel (`alunos`, `turmas`, `matriculas`, `cobrancas`, `graduacoes`) |
| `/painel/{slug}/{seção}/{id}`| registro aberto (ou `novo`) em `alunos` e `turmas` |
| `/portal`                    | portal do aluno (login por link mágico)    |

`painel` é um slug reservado: nenhuma academia pode usá-lo (nem `portal`,
`api`, `admin`, `entrar` e `assets`).

## Comandos

```bash
npm run dev      # servidor de desenvolvimento
npm run lint     # checagem de tipos (tsc --noEmit)
npm test         # testes do front (Vitest)
npm run build    # build de produção

npx supabase@2.119.0 migration new <nome>   # nova migration
```

A CLI do Supabase é fixa na versão `2.119.0`, a mesma do CI.

Edge Functions (Deno 2.5.6, a versão do CI):

```bash
cd supabase/functions
deno fmt --check && deno lint
deno test --frozen --no-prompt tests/*_test.ts   # com o Auth simulado
```

Os testes de integração (`tests/integracao/`) rodam só no CI, contra o
Supabase local dele.

## Banco e testes

- As migrations ficam em `supabase/migrations/`. Migration já aplicada não
  se edita: cria-se outra.
- O workflow [Banco](.github/workflows/banco.yml) é o verde oficial. A cada
  push e pull request ele aplica as migrations do zero, roda os testes
  pgTAP, confere se `src/types/database.ts` bate com o banco, testa as
  Edge Functions (com o Auth simulado e contra o Auth local) e roda lint,
  testes e build do front.
- O workflow [Segurança](.github/workflows/seguranca.yml) faz uma revisão
  de segurança automática nos PRs do dono do repositório. É só
  informativa: comenta no PR, não é check exigido e não substitui a
  revisão do Codex.
- `src/types/database.ts` é gerado pelo CI (artifact `database-types`). Não
  edite à mão.
- O projeto Supabase de desenvolvimento compartilhado só recebe `main`, por
  `supabase db push`, depois do merge. Testes nunca rodam contra ele. As
  Edge Functions vão para ele por `functions deploy`, também depois do
  merge; os passos e os segredos estão no [AGENTS.md](AGENTS.md).

Detalhes do seed e das suítes: [supabase/tests/README.md](supabase/tests/README.md).

## Estrutura

```
supabase/migrations/   SQL versionado
supabase/tests/        testes pgTAP
supabase/functions/    Edge Functions (Deno) e os testes delas
supabase/seed.sql      dados de exemplo (duas academias de demonstração)
src/                   front-end
src/pages/painel/      painel da equipe
src/types/database.ts  tipos gerados do banco
docs/specs/            specs de módulo
docs/imagens/          capturas de tela do README
```

## Documentação

- [AGENTS.md](AGENTS.md): regras multi-tenant, papéis e permissões, RPCs e
  views, convenções, fluxo de revisão e merge. Leia antes de contribuir.
- [docs/specs/checkin-seguranca.md](docs/specs/checkin-seguranca.md):
  check-in com token rotativo, papel totem e a lista de códigos de erro
  (`hint`) das RPCs.
- [docs/specs/matricula-duplicada.md](docs/specs/matricula-duplicada.md):
  regra que impede duas matrículas não canceladas do mesmo aluno na mesma
  turma com períodos sobrepostos.
- [docs/specs/financeiro-gateway-webhook.md](docs/specs/financeiro-gateway-webhook.md):
  gateway de pagamento e webhook (schema e RLS prontos; faltam as Edge
  Functions, o webhook e as telas).
- [docs/specs/convite-membros.md](docs/specs/convite-membros.md): convite
  da equipe por e-mail, aceite, prova de senha e a trava do último dono.

## Como contribuir

Nada entra em `main` por commit direto: tudo por pull request, com o CI
`Banco` verde e a revisão que o PR exige. As regras completas estão no
[AGENTS.md](AGENTS.md), seções "Revisão proporcional ao risco", "Revisão e
merge" e "Checklist antes de abrir PR".
