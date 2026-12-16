# Spec — Convite de membros da equipe

Status: **rascunho, aguardando aprovação do dono do projeto.** Cai em dois
casos de aprovação prévia do `CLAUDE.md`: muda papéis e o vínculo de login.
Não cria exceção à regra "academia suspensa lê, mas não altera".
Base: `supabase/migrations/20261005000000_schema_inicial.sql`
(`membros_academia` e as políticas `membros_*`).

## 1. Escopo

O dono ou o admin convida uma pessoa pelo e-mail para a equipe da academia,
com um papel. A pessoa recebe o e-mail, entra e aceita, e passa a ser membro.

Entra:

- tabela de convites e as RPCs de listar, cancelar, aceitar e recusar;
- Edge Function que cria o convite e manda o e-mail;
- seção **Equipe** no painel: membros, convites, troca de papel e desativação;
- trava do **último dono** (hoje o banco deixa a academia sem dono).

Fica de fora:

- convite de **aluno**: aluno entra pelo link mágico com o e-mail do
  cadastro (`vincular_meu_cadastro_aluno`);
- convite de **totem**: o login do aparelho continua como hoje. Um fluxo
  próprio (login e senha criados pelo painel) fica para depois;
- e-mail com modelo próprio da academia: usa os modelos do Supabase Auth;
- transferência de propriedade como fluxo à parte: dá para convidar outro
  dono e depois sair.

## 2. Como é hoje

- `membros_academia (academia_id, user_id, papel, ativo)`, chave
  `(academia_id, user_id)`: **um papel por pessoa por academia**.
- RLS: dono e admin leem e escrevem a equipe. A escrita passa por
  `pode_gerir`, que exige assinatura em dia. Só o dono cria, altera ou
  remove outro dono.
- Não existe tela nem fluxo para pôr alguém na equipe. Só existem
  `criar_academia` (quem cria vira dono) e o `insert` direto.
- Nada impede o único dono de se rebaixar, se desativar ou se apagar.
- O cadastro público está ligado (`enable_signup = true`): qualquer pessoa
  cria uma conta com qualquer e-mail, sem confirmá-lo.

## 3. Decisões (para aprovar)

| # | Decisão | Proposta | Por quê |
|---|---------|----------|---------|
| C1 | Quem convida quem | O dono convida `dono`, `admin`, `professor` e `recepcao`. O admin convida `admin`, `professor` e `recepcao`. Ninguém convida `aluno` nem `totem`. | É a regra que o RLS de `membros_academia` já aplica. Totem e aluno têm entrada própria (seção 1). |
| C2 | Validade | 7 dias. Reenviar renova a validade e manda o e-mail de novo. | Curto o bastante para um e-mail esquecido não virar porta aberta. |
| C3 | Como o convite prova quem aceita | Pelo **e-mail confirmado do login**: aceita quem entrou com o mesmo e-mail do convite (`auth.users.email_confirmed_at` preenchido). O link não carrega token. Na implementação, o aceite também exige que a sessão tenha sido aberta por um link enviado ao e-mail (`amr` do JWT: link mágico, OTP, convite, recuperação ou confirmação de cadastro; `hint = convite_exige_link`), e a confirmação de e-mail fica ligada no Auth (`enable_confirmations`): o e-mail confirmado sozinho não prova a posse se o Auth estiver configurado sem confirmação. | Mesmo critério de `vincular_meu_cadastro_aluno`. Um link encaminhado não serve para outra pessoa, e não há segredo para guardar nem vazar. |
| C4 | E-mail com conta confirmada | Recebe um link mágico para `/painel/convites`. Ao aceitar, o vínculo vai para a conta que já existe; nenhuma conta nova é criada. | Uma pessoa, um login, várias academias: é o modelo atual do painel. |
| C5 | E-mail sem conta, ou com conta **não confirmada** | Sem conta: a função cria a conta (sem senha) e segue como a não confirmada (implementação, 4.4). Conta não confirmada: a função troca a senha dela por uma aleatória que ninguém conhece e manda o link mágico. Nos dois casos, a conta é marcada para definir senha (4.4), e o painel pede a senha antes do aceite. | A conta não confirmada pode ter sido criada por outra pessoa, com uma senha que ela conhece (4.4, passo 2). |
| C6 | Academia suspensa | Não convida, não reenvia, não cancela, não aceita e não recusa (`hint = academia_suspensa`). | "Suspensa lê, mas não altera", sem exceção nova. Um convite parado não abre acesso, porque o aceite também está bloqueado. |
| C7 | Quem já é da academia | Membro ativo da equipe (papel diferente de `aluno`): o convite é recusado (`ja_membro`), no criar e no aceitar; troca de papel é na seção Equipe. Membro **inativo**: o aceite reativa com o papel do convite. Quem só tem o papel `aluno`: o aceite troca para o papel da equipe, e o acesso de aluno continua (vem de `alunos.user_id`, por `sou_o_aluno`). | A chave `(academia_id, user_id)` só cabe um papel. O de equipe prevalece, como já acontece em `vincular_meu_cadastro_aluno` (`on conflict do nothing`). Sem totem no convite, nenhum aluno vira totem e perde o catálogo. |
| C8 | Último dono | Gatilho em `membros_academia`: recusa o update ou delete que deixe a academia sem **nenhum dono ativo** (`hint = ultimo_dono`). Vale também para o dono que altera a própria linha. Só passa o `service_role`, ou o delete em cascata de uma academia que está sendo apagada (4.5). | Uma academia sem dono fica sem ninguém que possa alterar outro dono. |
| C9 | Convite duplicado | Um convite pendente por e-mail e academia. Convidar de novo o mesmo e-mail atualiza o papel, a validade e o `convidado_por` do pendente, se quem convida pode convidar **o papel novo e o papel do pendente**. | Evita dois convites com papéis diferentes para a mesma pessoa, e impede que um admin rebaixe o convite de um dono. |
| C10 | Limite de envio | No máximo 1 e-mail para o mesmo endereço a cada 60 segundos e 5 em 24 horas, contando todas as academias e os convites cancelados e recusados; e 30 convites criados ou com envio por academia em 24 horas (`limite_convites`). Pelo histórico da própria academia (tentativas, com e-mail ou sem), o erro é explícito (`convite_reenvio_cedo`, `limite_convites`); pelos envios reais de outras, o convite e a tentativa são gravados como num envio, mas o e-mail não sai (`enviar = false`). A resposta ao front, as colunas que a academia lê e os próximos limites ficam iguais nos dois casos; os envios reais ficam em `convites_envios`, tabela do projeto todo que `authenticated` não lê e que não some quando uma academia é apagada. Assim nada revela a atividade de outro tenant. Os limites por endereço valem no projeto todo (decisão do dono do projeto na revisão do PR #82): uma academia em trial não usa outras para mandar spam ao mesmo endereço. | Qualquer login cria uma academia em trial. Sem limite, uma conta abusiva gasta a cota de SMTP de todo o SaaS. |

## 4. Schema e banco

### 4.1 `convites_equipe`

```sql
create table public.convites_equipe (
  id             uuid primary key default gen_random_uuid(),
  academia_id    uuid not null references public.academias (id) on delete cascade,
  email          text not null,
  papel          text not null
                 check (papel in ('dono', 'admin', 'professor', 'recepcao')),
  status         text not null default 'pendente'
                 check (status in ('pendente', 'aceito', 'cancelado', 'recusado')),
  convidado_por  uuid references auth.users (id) on delete set null,
  expira_em      timestamptz not null,
  ultimo_envio_em timestamptz,
  aceito_por     uuid references auth.users (id) on delete set null,
  aceito_em      timestamptz,
  encerrado_por  uuid references auth.users (id) on delete set null,  -- quem cancelou ou recusou
  encerrado_em   timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (academia_id, id),
  check (email = lower(btrim(email))
         and email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  check ((status = 'aceito') = (aceito_em is not null)),
  check ((status in ('cancelado', 'recusado')) = (encerrado_em is not null))
);

create unique index convites_equipe_pendente_uidx
  on public.convites_equipe (academia_id, email) where status = 'pendente';
create index convites_equipe_email_idx
  on public.convites_equipe (email) where status = 'pendente';
```

- Gatilhos `convites_equipe_academia_imutavel` (`bloqueia_troca_academia`)
  e `convites_equipe_updated_at` (`set_updated_at`).
- **Expirado não é um status gravado**: é `status = 'pendente' and expira_em <= now()`.
  Assim nenhum job precisa varrer a tabela. O convite vencido continua
  pendente: pode ser reenviado (o que renova a validade) ou cancelado, e
  nunca pode ser aceito.
- As referências a `auth.users` usam `on delete set null`. O convite fica
  como histórico e não impede apagar a conta. A checagem de
  `aceito_por is not null` fica de fora do `check` por isso.
- `convidado_por` nulo (conta de quem convidou apagada) torna o convite
  inaceitável (4.3, aceite, passo 5).

### 4.2 RLS

- `select`: dono e admin da academia (`tem_papel(academia_id, '{dono,admin}')`).
  O convidado **não** lê pela tabela: vê os próprios convites pela RPC
  `meus_convites()`.
- Nenhuma política de `insert`, `update` ou `delete` para `authenticated`.
  Tudo passa pelas RPCs e pela Edge Function.

### 4.3 Funções

Todas são `security definer` com `set search_path = ''`, usam nomes
qualificados, levam `revoke execute ... from public, anon` e têm `grant`
explícito: para `authenticated` nas RPCs do front, e só para `service_role`
nas `*_interna`.

| Função | Quem chama | Faz |
|--------|-----------|-----|
| `criar_convite_interna(p_user_id, p_academia_id, p_email, p_papel)` | Edge Function (`service_role`) | Ver abaixo. Devolve `{convite_id, email, conta}`, com `conta` igual a `nenhuma`, `nao_confirmada` ou `confirmada`, mais o `user_id` da conta. |
| `equipe_da_academia(p_academia_id)` | dono, admin | Membros com papel diferente de `aluno`: `user_id`, e-mail (de `auth.users`), papel, ativo, `created_at`. O e-mail vem só de vínculo verificado (`membros_academia.verificado`); vínculos gravados antes do convite, sem o aceite da conta, vêm com e-mail nulo até um aceite. |
| `cancelar_convite(p_convite_id)` | dono, admin | Ver abaixo. |
| `meus_convites()` | logado | Convites pendentes e não vencidos para o e-mail confirmado do login, com o nome da academia, o papel e a validade. Com e-mail não confirmado, devolve a lista vazia. |
| `aceitar_convite(p_convite_id)` | logado | Ver abaixo. |
| `recusar_convite(p_convite_id)` | logado | Passos 1, 3, 4 e 6 do aceite (e-mail confirmado, travas, convite válido, academia ativa). Não exige a senha definida. Marca `recusado`, com `encerrado_por` e `encerrado_em`. |

O front **não cria convites**: não existe uma RPC de criação para
`authenticated`. A Edge Function confere o JWT e chama
`criar_convite_interna` com o `user_id` dele. A função interna reconfere o
papel (como `reservar_emissao_interna` faz no financeiro), e a existência de
uma conta com o e-mail só volta para a Edge Function, nunca para o front.

**`criar_convite_interna`**, em ordem:

1. Normaliza o e-mail (`lower(btrim(...))`) e valida o e-mail e o papel. Se
   falhar, devolve `dados_invalidos`.
2. `membro_pode_gerir(p_user_id, p_academia_id, '{dono,admin}')`. Se falhar,
   devolve `sem_permissao` quando o usuário é membro ativo da academia e
   `academia_suspensa` quando é a assinatura que falta. Quem não é membro
   recebe `sem_permissao`, sem saber se a academia existe.
3. `p_papel = 'dono'` e quem chama não é dono: devolve `sem_permissao`.
4. Trava a academia (`select ... from academias where id = ... for update`).
   Isso serializa a criação e o aceite dos convites dessa academia.
5. Se o e-mail pertence a um membro ativo com papel diferente de `aluno`,
   devolve `ja_membro`. Se pertence a um membro **inativo** com papel `dono`
   e quem chama não é dono, devolve `sem_permissao`.
6. Já existe pendente para o e-mail:
   - o pendente é `dono` e quem chama não é dono: `sem_permissao`;
   - `ultimo_envio_em` foi há menos de 60 segundos: `convite_reenvio_cedo`;
   - senão, atualiza o papel, `expira_em = now() + 7 dias`,
     `convidado_por` e `ultimo_envio_em`.
7. Não existe pendente: se a academia já criou 30 convites nas últimas 24
   horas, devolve `limite_convites`. Senão, insere.

**`cancelar_convite`**, em ordem:

1. Trava o convite. Se ele não existe, ou se a academia dele não é uma em
   que quem chama é dono ou admin ativo, devolve `convite_invalido`.
2. Convite não pendente: `convite_invalido`.
3. Quem chama é admin e o convite é `dono`: `sem_permissao`.
4. `pode_gerir` falha: `academia_suspensa`.
5. Marca `cancelado`, com `encerrado_por` e `encerrado_em`.

**`aceitar_convite`**, em ordem. A ordem existe para não revelar nada a
quem não é o convidado:

1. Login sem e-mail confirmado: `email_nao_confirmado`.
2. Conta marcada para definir senha (4.4): `senha_pendente`. O painel pede
   a senha e tenta de novo.
3. Trava a academia do convite e depois o convite (mesma ordem de
   `criar_convite_interna`, para não haver deadlock).
4. Convite inexistente, não pendente, vencido ou de outro e-mail:
   `convite_invalido`. É um código só, para não revelar qual dos casos é.
5. `convidado_por` nulo, ou que já não é dono ou admin ativo da academia,
   ou que é admin num convite `dono`: `convite_invalido`. O convite morre
   com o acesso de quem o fez: a revogação (desativar, rebaixar, apagar ou
   trocar o titular do vínculo) já cancela os convites pendentes que a
   pessoa não pode mais conceder, e recuperar o papel não os traz de volta.
6. `academia_ativa` falha: `academia_suspensa`. Na implementação, esta
   checagem roda no fim, depois de todas as esperas, com o relógio de agora
   no fuso da academia (um trial que vence durante a espera não aceita).
7. Quem aceita já é membro ativo com papel diferente de `aluno`:
   `ja_membro`. Isso cobre quem foi reativado pela tela Equipe depois do
   convite.
8. A linha existente é `dono` inativo, o convite é de outro papel e
   `convidado_por` não é dono: `convite_invalido`.
9. Grava em `membros_academia` (insert, reativação ou troca do papel
   `aluno`) e marca `aceito`, com `aceito_por` e `aceito_em`.

**Corrida entre o criar e o aceite.** Os dois travam primeiro a linha da
academia. Por isso um convite novo nunca nasce para quem acabou de virar
membro, nem o contrário.

**Códigos de erro**, para a lista de `docs/specs/checkin-seguranca.md`:

| Código | Onde | Quando |
|--------|------|--------|
| `sem_permissao` (existente) | `criar_convite_interna`, `cancelar_convite`, `equipe_da_academia` | quem chama não é dono nem admin; admin mexendo com convite ou membro `dono` |
| `academia_suspensa` (existente) | `criar_convite_interna`, `cancelar_convite`, `aceitar_convite`, `recusar_convite` | assinatura vencida |
| `dados_invalidos` (existente) | `criar_convite_interna` | e-mail malformado, papel fora da lista |
| `email_nao_confirmado` (existente) | `aceitar_convite`, `recusar_convite` | login sem e-mail confirmado |
| `ja_membro` | `criar_convite_interna`, `aceitar_convite` | o e-mail já é membro ativo da equipe nesta academia |
| `convite_invalido` | `cancelar_convite`, `aceitar_convite`, `recusar_convite` | inexistente, de outra academia, não pendente, vencido (no aceite), de outro e-mail, ou de quem perdeu o acesso |
| `convite_reenvio_cedo` | `criar_convite_interna` | menos de 60 segundos desde o último envio |
| `convite_mudou` | `reenviar_convite_interna`, e `aceitar_convite`, `recusar_convite` e `cancelar_convite` com `papel_esperado` | o convite reenviado pela lista não está mais pendente, é de outra academia ou mudou de papel (HTTP 409 na `convidar-membro`); no aceite, o papel do convite não é o que a tela mostrou |
| `limite_convites` | `criar_convite_interna` | 30 convites novos na academia nas últimas 24 horas |
| `senha_pendente` | `aceitar_convite` | conta criada ou protegida pelo convite e ainda sem senha definida |
| `ultimo_dono` | gatilho de `membros_academia` | a alteração deixaria a academia sem dono ativo |

### 4.4 Edge Function `convidar-membro`

A entrada é `{ academia_id, email, papel }`, com o JWT de quem convida.

1. Valida o JWT e chama
   `criar_convite_interna(user_id do JWT, academia_id, email, papel)`. Se der
   erro, devolve o `hint` ao front e não faz mais nada.
2. Com `service_role`, segundo a `conta` devolvida:
   - `nenhuma`: cria a conta com `auth.admin.createUser` (sem senha, e-mail
     não confirmado, sem e-mail enviado) e segue como a `nao_confirmada`. Se
     alguém se cadastrou com o endereço no meio-tempo, o Auth recusa a
     criação e a função usa essa conta
     (`conta_nao_confirmada_por_email_interna`);
   - `nao_confirmada`: manda o link mágico (`signInWithOtp`), que o próprio
     Auth emite limpando a senha da conta não confirmada. **Só com o link
     aceito pelo Auth**, chama `neutralizar_conta_nao_confirmada_interna`,
     que, com a conta travada e só se o e-mail continuar não confirmado,
     troca a senha por uma aleatória que ninguém recebe, derruba as sessões
     e os tokens de uso único (menos o de confirmação do cadastro, que foi
     para o próprio endereço) e marca `app_metadata.definir_senha = true`.
     Um convite que não entrega e-mail (envio suprimido, reserva liberada,
     recusa do Auth) não mexe na conta, que é de todas as academias: a senha
     de um cadastro legítimo fica (revisão do Codex no PR 84). A
     neutralização sempre revoga as sessões e os tokens sensíveis; a senha
     só é trocada quando ainda existe uma que não seja a que ela mesma gravou
     (hash em `app_metadata.neutralizada`), e numa conta sem senha (já limpa
     pelo Auth) não há senha a trocar; a neutralização é defesa extra: o acesso à
     equipe só vem depois da prova de senha (`definir_senha_comprovada_interna`),
     que revoga as outras sessões e todos os tokens de uso único antes de
     gravar a senha. Por isso uma falha da neutralização depois do envio (a
     função tenta duas vezes e registra no log) ou um clique no link antes
     dela não abre acesso;
   - `confirmada`: manda o link mágico (`signInWithOtp`,
     `shouldCreateUser: false`).

   Se `criar_convite_interna` devolve `enviar = false` (limite por endereço
   estourado pelo histórico de outra academia), a função não manda e-mail e
   responde ao front exatamente como num envio: o front não distingue os
   dois casos.

   O `redirectTo` é `SITE_URL + "/painel/convites"`, com `SITE_URL` vindo de
   variável de ambiente da função, nunca do pedido. O e-mail usado é o
   **normalizado**, devolvido pela função interna.
3. Se o e-mail não sair, o convite fica pendente e a falha fica no log da
   função. A resposta não diz se o e-mail saiu (revisão do Codex no PR 84):
   a tela mostra "Convite criado. Se o e-mail não chegar em alguns minutos,
   reenvie."
   Para cada envio liberado (`enviar = true`), o `envio_id` devolvido é
   uma reserva: com o provedor aceitando, a função chama
   `confirmar_envio_convite_interna(envio_id)`, e o intervalo de
   60 segundos passa a contar dali; com o provedor recusando de vez, chama
   `liberar_envio_convite_interna(envio_id)`, e o envio sai da
   cota do endereço no projeto todo, para a falha não suprimir convites de
   outras academias. Enquanto a reserva não tem resultado, ela bloqueia o
   intervalo de 60 segundos e conta no teto de 5. A função deve resolver cada
   reserva logo; se cair antes de saber o resultado, o endereço fica seguro
   até o expurgo diário apagar a reserva, depois de 3 dias (lado seguro
   contra spam).

Reenviar é chamar a mesma função com o mesmo e-mail (C9 e C10). No
reenvio, a conta criada pelo primeiro convite aparece como `nao_confirmada`
(ou `confirmada`, se a pessoa já clicou) e continua marcada para definir
senha. A pessoa não fica sem senha.

Para aceitar, toda conta (nova ou antiga) define uma senha nova na sessão
aberta pelo link do convite: a `concluir-senha` grava
`app_metadata.senha_redefinida_em` (epoch) e `senha_redefinida_sessao` (o
`session_id` do JWT), e o aceite exige que a troca seja posterior ao login
pelo link e tenha sido feita na mesma sessão, que precisa existir no Auth. O aceite também apaga as outras sessões da
conta, e o vínculo só vale para tokens emitidos depois dele
((`membros_academia.vale_a_partir`, o primeiro segundo inteiro depois do aceite,
comparado com o `iat` inteiro do JWT): o front renova a sessão a partir desse
segundo e, se o token novo ainda vier com `iat` menor, renova de novo.
Isso protege contas criadas enquanto a confirmação de e-mail estava
desligada (a senha antiga pode estar com outra pessoa). A `concluir-senha` grava a
senha e a prova numa só operação, chamando
`definir_senha_comprovada_interna(user_id, session_id, senha)` com a conta
travada (nenhuma troca concorrente fica entre a senha e a prova), e guarda
também o hash da senha comprovada: o vínculo aceito por convite só
vale enquanto a senha atual for essa, e uma troca fora desse fluxo suspende o
acesso da equipe até uma nova prova. A
`criar_convite_interna` recebe o `iat` do token que a Edge Function conferiu.

`app_metadata` só é gravado com `service_role`, então o usuário não
consegue apagar a marca sozinho. Quem tira a marca é uma segunda Edge
Function, `concluir-senha`: o painel manda a senha nova para ela (não usa
`auth.updateUser`), e ela confere o JWT e chama
`definir_senha_comprovada_interna`, que grava a senha e remove
`definir_senha`. A função `aceitar_convite` lê a marca em
`auth.users.raw_app_meta_data`.

A função não grava em tabela de negócio fora de `criar_convite_interna`. O
`service_role` serve só para o Auth. O log não leva o e-mail completo.

**Contrato implementado** (`supabase/functions/`, PR 2):

- Antes de qualquer chamada ao Auth (inclusive a criação da conta nova), o
  worker confere a reserva, o convite e a assinatura da academia
  (`conferir_envio_convite_interna`, de novo na tomada da reserva, com o
  relógio depois das travas): convite sem validade ou academia suspensa
  libera a reserva e nada é criado nem enviado. **Envio já assumido está em
  andamento** (decisão do dono do projeto na revisão do PR 84): entre a
  tomada da reserva e a chamada ao Auth não há trava possível (são duas
  requisições), então um cancelamento ou uma suspensão nesse instante não
  impede o link. Ele não dá acesso: o convite cancelado sai da lista e o
  aceite é recusado (`convite_invalido` ou `academia_suspensa`). O mesmo vale para a
  criação da conta nova, autorizada pela conferência: um cancelamento ou
  uma suspensão entre a conferência e a criação deixa, no pior caso, uma
  conta não confirmada, sem senha e sem e-mail (como um cadastro
  abandonado); a tomada da reserva, depois, impede o link.
- A resposta sai logo depois de `criar_convite_interna`: a neutralização da
  conta, o envio e a resolução da reserva rodam depois dela
  (`EdgeRuntime.waitUntil`), para o tempo de resposta também não revelar a
  conta nem a cota usada por outra academia. Depois de preparar a conta e
  logo antes de pedir o link ao Auth, o worker assume a reserva (o
  convite ainda precisa estar pendente e no prazo, conferido sob a trava do
  convite; cancelado, respondido, vencido ou apagado com a academia, a
  reserva é liberada e nada é enviado) (`assumir_envio_convite_interna`, que grava
  `convites_envios.tentativa_em`); se ela já foi liberada, não envia. Uma
  reserva que nenhum worker assumiu em 2 minutos (o worker caiu antes do
  Auth) é liberada pelo job `liberar-reservas-convite-abandonadas`, a cada
  minuto. A assumida e sem resultado segura o endereço até o expurgo, porque
  o e-mail pode ter saído.
- Resposta de sucesso da `convidar-membro`: `{ convite_id }`, igual para o
  envio que saiu, o suprimido (`enviar = false`) e o que falhou no Auth. O
  resultado do Auth revelaria se a conta existe e se outra academia convidou
  o mesmo endereço; ele fica só no log e no tratamento da reserva. Em todos
  os casos o convite fica pendente e pode ser reenviado.
- Erro: `{ erro: <hint> }`, só o código estável, nunca o texto do banco.
  Status 401 para `sem_sessao`, 403 para `sem_permissao`, 429 para
  `limite_convites` e `convite_reenvio_cedo`, 400 para os demais e 500 para
  `erro_interno`.
- Reserva de envio: confirmada quando o Auth aceita o envio; liberada quando
  ele recusa com 4xx (menos 408) ou quando o envio nem chega a ser tentado
  (falha ao criar a conta nova); mantida (até o expurgo)
  quando a falha é 5xx, 408 ou de rede, porque aí não se sabe se o e-mail
  saiu. As RPCs da reserva têm uma nova tentativa e, se falharem de novo,
  ficam no log com o id da reserva e o código do erro.
- Sem envio (`enviar = false`, reserva liberada ou Auth recusando), a conta
  não é tocada.
- Token recusado pelo Auth (4xx) dá `sem_sessao`; falha do próprio Auth
  (5xx, rede) dá `erro_interno`, para o front não encerrar a sessão por
  isso. `SITE_URL` é validada na subida da função (http ou https, sem query
  nem fragmento).
- O link mágico das contas existentes sai pelo endpoint público do Auth
  (`signInWithOtp`), sujeito ao limite por IP do projeto (`sign_in_sign_ups`
  e `max_frequency`): com muitos convites ao mesmo tempo, o envio pode ser
  recusado com 429; o convite fica pendente e a falha, no log. Com SMTP próprio,
  dimensione esses limites no painel do Auth; mandar o link por um provedor
  transacional próprio fica para depois.
- **Limitação aceita do Auth** (decisão do dono do projeto na revisão do PR
  84): ao receber `signInWithOtp` para uma conta não confirmada, o Auth
  (v2.198.0) limpa a senha dela antes de tentar enviar, mesmo que o envio
  depois seja recusado pelo limite. Quem acabou de se cadastrar e é convidado
  logo em seguida pode perder a senha escolhida no cadastro; ainda confirma
  pelo e-mail do cadastro e define outra senha ("esqueci a senha" ou o
  próprio convite). O efeito não é exclusivo do convite: o endpoint é
  público, e qualquer pessoa já o provoca sem passar pela `convidar-membro`.
  Some quando o link sair por `generateLink` e um provedor próprio.
- **Link mais recente vale** (decisão do dono do projeto na revisão do PR
  84): quando o convite chega a uma conta que se cadastrou e ainda não
  confirmou o e-mail, o Auth emite um link de confirmação novo, e o do
  e-mail de cadastro deixa de valer, como em qualquer reenvio de
  confirmação. O e-mail do convite, o mais recente, confirma a conta e leva a
  `/painel/convites`.
- A `concluir-senha` recebe `{ senha }` e só aceita token de sessão aberta
  por link (`amr` com `otp`, `magiclink`, `invite`, `recovery`,
  `email/signup` ou `email_change`, a mesma lista do aceite) e com `session_id`; senão, `convite_exige_link`.
  Só grava para conta com convite pendente e válido para o e-mail
  confirmado ou com vínculo já aceito por convite (refazer a prova); fora
  disso, `convite_invalido`. Conta comum troca a senha pelo Auth. Conta com
  fator MFA verificado só grava com o token apresentado em aal2 (o `aal` do
  JWT vai para o banco) e a sessão viva também em aal2, como a troca de
  senha do Auth; senão, `mfa_necessario`. Antes do bcrypt, cada tentativa é registrada numa
  transação própria (`registrar_tentativa_senha_interna`): no máximo 5 por
  conta em 15 minutos; a partir daí, 429 `limite_tentativas`.
  Sucesso: `{ ok: true }`, e o front renova a sessão.
  Cada envio leva uma operação (uuid gerado pelo front), gravada com a
  prova (`app_metadata.senha_operacao`). Uma prova da mesma sessão que
  ainda vale (a senha atual é a comprovada) não é substituída: outra
  operação (outra aba, com outra senha), uma chamada sem operação (versão
  anterior da função) ou a mesma operação com outra senha recebem
  `senha_ja_definida`, sem gravar. A senha atual repetida (inclusive a
  repetição idêntica da mesma operação) continua `senha_repetida`.
  A senha vai só pela sessão que abriu a tela: o front lê o token e o
  `session_id` juntos, envia com esse token e, se o login mudou em outra
  aba, não envia (a tela pede para recarregar).
  Resposta perdida (sem código): o front pergunta ao banco
  (`minha_prova_de_senha`) se a prova da sessão do token vale (é desta
  sessão, a senha atual é a comprovada e `definir_senha` saiu), de qual
  operação ela é e qual sessão o banco leu. O `app_metadata` sozinho não
  basta: uma troca de senha fora do fluxo invalida a prova sem limpá-lo.
  Sessão lida diferente da do envio (login trocado em outra aba): a tela
  pede para recarregar, sem dar a senha por salva nem apagar a marca.
  Prova desta operação: a senha está salva. Prova de outra operação: outra
  aba criou a senha, e esta tentativa não grava mais (a tela avisa, como
  em `senha_ja_definida`). Sem prova, a tentativa pode ainda chegar ao
  banco, então a sessão não grava outra senha, nem depois de recarregar a
  página: a marca fica no navegador, numa chave por `session_id` e
  operação, gravada antes do envio (abas da mesma sessão e a resposta
  atrasada de uma sessão antiga só mexem na própria chave). A leitura
  decide só pelas chaves da sessão atual e não apaga as de outra sessão, a
  não ser depois de 24 horas. A marca sai com a resposta definitiva
  (sucesso, ou recusa que garante que nada foi gravado); com uma prova da
  sessão valendo, saem todas as da sessão (o banco recusa as outras
  operações enquanto ela vale). `erro_interno` (a função pode ter perdido a resposta do
  banco) e código desconhecido contam como resposta perdida.
  O aceite enviado e ainda sem desfecho fica no `sessionStorage` da aba
  (chave por sessão e convite): sobrevive à recarga, mas cada aba tem o
  seu, e nenhuma apaga o de outra. Sai com a resposta definitiva (sucesso,
  recusa, ou `meu_convite_aceito` depois de `convite_invalido` e
  `ja_membro`). Na carga, o painel e a tela repetem o aceite dessa marca
  antes de seguir (a repetição espera a tentativa em andamento).
  A renovação que falta depois de uma gravação o painel descobre pelo
  banco: antes de listar as academias, pergunta `sessao_precisa_renovar`
  (algum vínculo de equipe ativo só não vale para o token por ser de antes
  do marco) e, se sim, renova e pergunta de novo, até 2 renovações
  (`renovarSeFaltar`). Vínculo que esta sessão não pode ativar (aceito
  numa sessão mais nova, prova de senha invalidada), desativado ou
  removido o banco não conta. Se o banco ainda pede renovação depois
  disso, ou não responde (sem conexão), o painel pede para atualizar a
  sessão antes de abrir: não abre com a lista incompleta.
  Senha gravada nesta sessão (resposta, ou prova achada depois) deixa no
  navegador a marca de renovação pendente da sessão, que só sai com uma
  renovação que dê certo. Na carga, essa marca faz renovar antes da
  pergunta ao banco, mesmo sem vínculo aceito por convite (por exemplo, o
  dono por onboarding no primeiro convite); sem renovar, o painel pede
  para atualizar a sessão.
  Login trocado em outra aba: a tela de convites guarda a sessão com que
  carregou e trava assim que a sessão do navegador muda (saída, ou outro
  login em qualquer aba; a renovação do token não conta), com "Continuar
  com o login atual", que recarrega a página. A trava é definitiva: nenhuma
  ação da sessão anterior começa, e a resposta de uma que estava em
  andamento (aceite, recusa, senha, link) não muda a tela, não recarrega a
  lista nem avisa o painel. O painel também trata outra sessão do mesmo
  login como troca: recarrega pela sessão nova.
  A saída global da senha incerta apaga a sessão guardada sem o signOut
  local do SDK: as outras abas (painel, portal) ouvem a remoção pelo evento
  `storage` e, se a sessão removida for a delas, recarregam e caem no
  login (`saida-entre-abas.ts`); uma sessão nova de outra aba não é tocada.
  O link novo e a saída global da senha incerta (inclusive o Sair do
  cabeçalho, no painel e em `/painel/convites`, onde a tela diz ao
  cabeçalho qual Sair vale: local, global pela sessão da tentativa, ou
  nenhum, com a senha a caminho ou sem saber a sessão; antes de a tela
  conferir a senha, vale a pendência que a carga do painel achou)
  vão presos à sessão da tentativa, guardada junto com o aviso (na tela de
  convites e no painel; na recarga, a da mesma leitura que achou a
  pendência). Sem saber a sessão, nada sai: o aviso pede para recarregar.
  Se outra sessão assume o painel durante a saída, a conclusão da saída
  antiga é descartada (não navega nem derruba a carga nova):
  o link só sai para o e-mail dela, e a revogação usa o token dela
  (`auth.admin.signOut(token, "global")`), nunca o que o navegador tiver
  na hora; com o login já trocado, nada é revogado. Depois da revogação, a
  sessão guardada no navegador só é apagada se ainda for a da tentativa,
  numa leitura e remoção síncronas (sem o `signOut` local do SDK, que
  leria a sessão corrente): um login gravado por outra aba no meio fica.
  Na senha incerta, a tela oferece conferir de novo (consulta a prova, sem
  reenviar a senha; só a prova no banco libera) e pedir um link novo (link
  mágico para `/painel/convites`, sem criar conta, porque o do convite é
  de uso único). O link novo vem **depois** da saída de todos os aparelhos
  pela sessão da tentativa (o e-mail é lido antes): como a função exige a
  sessão viva com trava, a tentativa atrasada termina antes da saída ou é
  recusada, e não apaga o token de uso único do link novo (a gravação da
  senha apaga os da conta). Se a saída revogou e a resposta se perdeu, a
  repetição recebe `session_not_found` (ou, com o token vencido, a
  renovação recebe `refresh_token_not_found`) para a sessão da tentativa:
  conta como saída feita, a sessão guardada sai se ainda for a dela e o
  link segue. Uma saída por vez: até o fim do envio do link, os botões de
  sair ficam desligados e um clique repetido é ignorado (uma revogação e
  um envio). A trava é da sessão que começou a saída: se outra sessão
  assume o painel no meio, o Sair dela funciona na hora, e a conclusão da
  saída antiga não libera a trava da nova. Se o link falhar depois da saída, a tela de
  login avisa e oferece reenviar para o mesmo e-mail (a resposta atrasada
  do reenvio não desfaz um login feito no meio). Sem esse aviso (página
  recarregada ou fechada), o login do painel e a tela sem sessão de
  `/painel/convites` oferecem "Receber um link de acesso": o e-mail
  digitado recebe um link para `/painel/convites`, sem criar conta, e a
  resposta é a mesma com ou sem conta para o endereço (a recusa
  `otp_disabled` do Auth, endereço sem conta, conta como enviado; o limite de
  envios e qualquer outra recusa ou falha aparecem,
  para tentar de novo).

**Dependência de ambiente:** o SMTP padrão do Supabase só entrega para os
e-mails da equipe do projeto e tem limite baixo por hora. Para convidar
gente de fora no `honorteam-dev`, é preciso configurar um SMTP próprio no
projeto. O link mágico do portal do aluno já depende disso.

### 4.5 Gatilho do último dono

`membros_academia_ultimo_dono`, `before update or delete`, por linha. Só
age quando a linha antiga é `dono` ativo e deixa de ser (papel trocado,
`ativo = false` ou delete).

1. Se `auth.role() = 'service_role'`, deixa passar. O critério é o papel da
   requisição, e não o `current_user`: uma função `security definer` roda
   como dona da função e não pode furar a trava por isso.
2. Trava a academia (`for update`). Se ela não existe mais, deixa passar: é
   o delete em cascata de uma academia sendo apagada.
3. Conta os outros donos ativos. Se não houver nenhum, recusa com
   `ultimo_dono`.

Como os dois lados travam a academia antes de contar, dois donos saindo ao
mesmo tempo esperam um pelo outro, e o segundo é recusado.

Apagar no Auth a conta do último dono de uma academia (o delete em cascata
de `auth.users`) também é recusado, porque o Auth não roda como
`service_role`. A exclusão lógica (`deleted_at`) é proibida (decisão do dono do projeto
na revisão do PR #82): um gatilho em `auth.users` a recusa com
`exclusao_logica_bloqueada`, porque uma conta apagada logicamente, com um JWT
emitido antes, continuaria passando pelo RLS em vários pontos. Vale para todos,
inclusive o SQL do projeto. Conta se apaga de verdade, e o delete em cascata
leva os vínculos e solta os cadastros de aluno e professor. A conta só pode ser apagada depois de passar a academia
para outro dono. Pedido de titular (LGPD) com essa conta é tratado
manualmente, pelo SQL do projeto.

## 5. Telas

- **Painel → Equipe**, para dono e admin. Academia suspensa vê, mas não
  altera:
  - membros (`equipe_da_academia`), ativos e inativos, com papel. Permite
    trocar o papel e desativar, pelo RLS que já existe e com o gatilho do
    último dono. O admin não vê as ações sobre `dono`;
  - convites pendentes, vencidos à parte, com reenviar e cancelar;
  - formulário de convite com e-mail e papel. O admin não vê a opção
    `dono`.
- **`/painel/convites`**, para qualquer login: mostra `meus_convites()`,
  com aceitar e recusar. Se a conta está marcada para definir senha, pede a
  senha antes (pela `concluir-senha`). Ao aceitar, vai
  para a escolha de academia.

`convites` precisa entrar na lista de segmentos que o painel reconhece. Não
é slug de academia, porque fica dentro de `/painel`.

Implementado na issue #102:

- **Equipe** é um quadro agrupado por papel (Dono, Administração,
  Professores, Recepção, Totem quando houver, e Fora da equipe para
  inativos e convites vencidos ou sem efeito). O convite pendente aparece no
  grupo do papel dele. "+ Convidar <papel>" fica no fim de cada grupo e abre
  o e-mail na própria linha. O totem aparece só para consulta. Academia
  suspensa mostra o quadro sem nenhuma ação. O papel e a assinatura que
  decidem as ações são relidos do servidor a cada carga do quadro (ao
  entrar e depois de cada ação, inclusive recusada), não os do contexto do
  painel. Falha passageira na releitura: o quadro fica só para leitura.
  Recusa `sem_permissao` do servidor, ou vínculo que não lê mais a equipe
  (ausente, ou papel fora de dono e admin): nenhum dado da equipe fica na
  tela, só o aviso e "Recarregar o painel". As leituras são avaliadas uma a
  uma: a perda de acesso confirmada por qualquer uma vence a falha
  passageira de outra e vale assim que chega, sem esperar as demais
  (respostas tardias são descartadas). Leitura sem resposta em 15 s conta
  como falha passageira. Reenviar e "Convidar de novo"
  chamam a `convidar-membro` com o mesmo e-mail e papel (C9 renova o
  pendente) e com o `convite_id` visto: a função usa
  `reenviar_convite_interna`, que confere, sob as travas, que o convite
  ainda está pendente com o mesmo papel. Se outra sessão o cancelou ou o
  reenviou com outro papel, nada é enviado (`convite_mudou`), a tela avisa
  e recarrega a lista. Uma tela antiga não recria um convite de dono.
  Trocar o papel, desativar e reativar só valem sobre o vínculo como a tela
  o mostrava: o update filtra também pelo papel e pelo estado vistos. Se
  outra sessão mudou o vínculo antes, nada é gravado, a tela avisa e
  recarrega o quadro. Vínculo sem e-mail confirmado (anterior ao convite)
  aparece como "sem e-mail confirmado (conta xxxxxx)", com os seis
  primeiros caracteres do id da conta, para distinguir dois vínculos
  iguais, também nas confirmações. Esse vínculo não sobe a dono nem a admin
  pela troca de papel, e o dono ou admin inativo sem e-mail não é
  reativado por aqui: a tela orienta convidar pelo e-mail, que confirma
  quem é a pessoa.
- **Aceite conferido pelo papel**: `/painel/convites` manda no aceite o
  papel que mostrou (`aceitar_convite(convite_id, papel_esperado)`). Se
  outro dono reenviou o convite com outro papel (o id é o mesmo), o banco
  recusa com `convite_mudou` depois das travas do aceite, nada é gravado, a
  tela recarrega a lista com o papel novo e pede outro clique. As
  repetições do aceite (resposta perdida, recarga da página) usam o papel
  da primeira tentativa, guardado com a marca do aceite na aba; sem ele, o
  aceite não é repetido às cegas. Recusar (nesta tela) e cancelar (na
  Equipe) também mandam o papel mostrado: um convite reenviado com outro
  papel não é encerrado sem ser visto, a lista recarrega e a ação pede
  outra confirmação. Com o aceite de um convite ainda sem desfecho (resposta
  perdida), recusar esse convite fica travado até a tentativa se resolver:
  a repetição do aceite pode chegar depois da recusa e desfazer a última
  intenção da pessoa.
- **Senha trocada fora do fluxo** ("esqueci a senha" do Auth): o vínculo
  aceito por convite fica suspenso até uma prova nova. `/painel/convites`
  consulta `vinculo_espera_prova()` e, mesmo sem convite pendente, mostra
  "Crie uma senha nova" (pela `concluir-senha`, numa sessão aberta pelo
  link de acesso do e-mail; login com senha recebe a orientação de entrar
  pelo link). Depois da senha, a sessão é renovada como no convite e o
  painel volta a abrir a academia. O painel sem equipe aponta esse caminho.
- **Conta com MFA** (TOTP verificado): a `concluir-senha` recusa com
  `mfa_necessario` enquanto a sessão está em `aal1`. A tela guarda a senha
  digitada só na memória, pede "Código do app autenticador", verifica o
  fator na sessão da tela (`challengeAndVerify`; com o login trocado em
  outra aba, nada é verificado) e reenvia a mesma senha. Com mais de
  um app autenticador verificado, a pessoa escolhe qual gerou o código. Se a
  lista não carregou (ou mudou), a verificação devolve a lista atual e a
  tela passa a oferecer as opções, com a senha ainda guardada. Vale para a senha
  do convite e para a senha nova do vínculo suspenso.
- **`/painel/convites`** mostra cada convite como uma frase ("<Academia>
  quer você na equipe como <papel>"). Com `app_metadata.definir_senha`, a
  senha vem como etapa 1 (pela `concluir-senha`) e o aceite fica desligado
  até ela ser salva. `senha_pendente` no aceite traz a etapa de volta.
  Depois da senha e do aceite, o front renova a sessão (marco
  `vale_a_partir`). Após o aceite, o painel abre na academia aceita. Sem
  sessão, a tela pede o link do e-mail e não oferece login com senha
  (`convite_exige_link`).
- Login com sessão e sem academia vê "Você ainda não faz parte de nenhuma
  equipe", com o link para os convites. Antes, essa pessoa voltava ao
  formulário de login. O cabeçalho mostra "Convites (n)" quando há
  pendentes.
- O slug `convites` foi reservado (migration `slug_reservado_convites`,
  check `academias_slug_nao_reservado`). Sem isso, uma academia com esse
  slug teria o painel engolido pela tela dos convites.

## 6. Testes obrigatórios

**pgTAP com 2 academias.** As corridas usam conexões separadas por
`dblink`, como `supabase/tests/matricula/concorrencia.test.sql`.

1. Isolamento: o admin de A não cria convite em B, mesmo sabendo o id, não
   lê `convites_equipe` de B, não cancela convite de B (`convite_invalido`,
   igual ao de um id inexistente) e não lista a equipe de B.
2. Papéis: o admin convida professor; o admin convida dono e recebe
   `sem_permissao`; o dono convida dono. Papel `aluno` ou `totem`, ou
   e-mail malformado, dá `dados_invalidos`.
3. C9: o admin tenta sobrescrever um pendente `dono` e recebe
   `sem_permissao`, com o convite intacto. O dono convida de novo e fica um
   pendente só, com o papel, a validade e o `convidado_por` novos.
4. C10: o reenvio antes de 60 segundos dá `convite_reenvio_cedo`; o 31º
   convite novo em 24 horas dá `limite_convites`.
5. Academia suspensa: criar, cancelar, aceitar e recusar dão
   `academia_suspensa`.
6. Aceite inválido: outro e-mail, vencido, cancelado, recusado ou já
   aceito dão `convite_invalido`; e-mail não confirmado dá
   `email_nao_confirmado`; marca `definir_senha` dá `senha_pendente`.
   Nenhum desses casos grava membro.
7. Aceite depois de perder o acesso: quem convidou é desativado ou
   rebaixado, ou a conta dele é apagada (`convidado_por` nulo), e o aceite
   dá `convite_invalido`.
8. C7: um membro ativo convidado dá `ja_membro` no criar. Um membro
   reativado pela tela depois do convite dá `ja_membro` no aceite. Um
   membro inativo tem o aceite reativando com o papel novo. Quem só tem o
   papel `aluno` passa para o papel da equipe, e `sou_o_aluno` continua
   verdadeiro. Um admin não reativa um `dono` inativo com outro papel.
9. Concorrência (`dblink`): dois aceites do mesmo convite geram um membro e
   um `aceito`. Criar e aceitar ao mesmo tempo para o mesmo e-mail não
   deixa pendente para membro ativo.
10. Último dono: rebaixar, desativar ou apagar o único dono ativo dá
    `ultimo_dono`, inclusive por função `security definer`. Com dois donos,
    um pode sair. Dois donos saindo ao mesmo tempo (`dblink`): sobra um.
    `service_role` passa, e apagar a academia apaga os membros.
11. Acesso: professor, recepção, aluno e totem não leem `convites_equipe`
    nem chamam `equipe_da_academia`. `anon` não executa nenhuma das RPCs.
    `authenticated` não executa `criar_convite_interna`. Nenhum
    `insert`, `update` ou `delete` direto em `convites_equipe` passa. O
    gatilho de academia imutável recusa a troca.
12. `meus_convites()`: só os do e-mail confirmado do login, sem vencidos,
    aceitos, cancelados nem recusados; com e-mail não confirmado, lista
    vazia.

**Edge Functions (Deno test, com o Auth simulado):** os três ramos da
`conta`, a senha trocada na conta não confirmada, o `redirectTo` vindo só
da variável de ambiente, a falha de envio mantendo o pendente, o `hint`
repassado sem texto cru e o log sem o e-mail.

**Front (Vitest):** a seção Equipe por papel (admin sem a opção `dono`), a
tela `/painel/convites` com definição de senha e as mensagens por `hint`.

## 7. Entrega em PRs

1. **Migration e testes pgTAP**: tabela, RLS, funções e o gatilho do último
   dono, mais os tipos gerados pelo CI.
2. **Edge Functions `convidar-membro` e `concluir-senha`**, com os testes em
   Deno. São as primeiras do repositório: o PR cria `supabase/functions/` e
   acrescenta ao CI o passo de checagem e teste delas.
3. **Telas**: Equipe e `/painel/convites`.

## 8. Perguntas em aberto

- **C10:** os números (60 segundos, 30 por dia) são um palpite. Dá para
  ajustar depois sem mudar o desenho.
- **Conta do último dono no Auth (4.5):** a proposta é recusar o delete e
  tratar à mão. A alternativa é deixar o Auth apagar e a academia ficar sem
  dono até o suporte intervir.
