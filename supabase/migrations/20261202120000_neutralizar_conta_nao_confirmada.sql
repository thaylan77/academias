-- Convite de membros (docs/specs/convite-membros.md, 4.4): conta com o
-- e-mail do convidado que nunca foi confirmada. Quem a criou pode não ser o
-- dono do e-mail. A Edge Function convidar-membro chama esta função só
-- depois de o Auth aceitar o link do convite (que já limpa a senha da conta
-- não confirmada ao ser emitido).
--
-- Com a conta travada e só se o e-mail continuar não confirmado (quem
-- confirmou o cadastro no meio-tempo não é tocado):
--   * as credenciais sensíveis caem sempre: sessões, tokens de recuperação,
--     de troca de e-mail e de reautenticação, e os de uso único desses tipos;
--   * o link de confirmação fica (foi para o próprio endereço, e confirmar
--     a conta não devolve senha nenhuma);
--   * uma senha que ainda exista (de quem criou a conta) é trocada por uma
--     aleatória que ninguém recebe, e o hash dela fica em
--     app_metadata.neutralizada: enquanto continuar essa, uma nova chamada
--     não troca a senha de novo. Sem senha (já limpa pelo Auth), nada a
--     trocar;
--   * a conta fica marcada para definir senha, se a senha nova ainda não
--     foi gravada pela concluir-senha.

create or replace function public.neutralizar_conta_nao_confirmada_interna(p_user_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_confirmada timestamptz;
  v_hash       text;
  v_meta       jsonb;
  v_nova       text;
begin
  select u.email_confirmed_at, u.encrypted_password, coalesce(u.raw_app_meta_data, '{}'::jsonb)
    into v_confirmada, v_hash, v_meta
    from auth.users u where u.id = p_user_id for update;
  if not found or v_confirmada is not null then
    return false;
  end if;

  -- A senha de quem criou a conta, se ainda houver uma que não seja a que
  -- esta função já gravou.
  if coalesce(v_hash, '') <> '' and coalesce(v_meta ->> 'neutralizada', '') <> md5(v_hash) then
    v_nova := extensions.crypt(encode(extensions.gen_random_bytes(32), 'hex'), extensions.gen_salt('bf', 10));
    v_meta := (v_meta || jsonb_build_object('neutralizada', md5(v_nova)))
                - 'senha_comprovada' - 'senha_redefinida_em' - 'senha_redefinida_sessao';
    update auth.users u set encrypted_password = v_nova where u.id = p_user_id;
  end if;

  if not (v_meta ? 'senha_comprovada') then
    v_meta := v_meta || jsonb_build_object('definir_senha', true);
  end if;

  update auth.users u
     set recovery_token = '',
         recovery_sent_at = null,
         reauthentication_token = '',
         email_change_token_new = '',
         email_change_token_current = '',
         raw_app_meta_data = v_meta
   where u.id = p_user_id;
  delete from auth.sessions s where s.user_id = p_user_id;
  delete from auth.one_time_tokens o
   where o.user_id = p_user_id
     and o.token_type::text <> 'confirmation_token';
  return true;
end
$$;

revoke execute on function public.neutralizar_conta_nao_confirmada_interna(uuid) from public, anon, authenticated;
grant execute on function public.neutralizar_conta_nao_confirmada_interna(uuid) to service_role;

-- Conta não confirmada com o e-mail do convite, para a convidar-membro: quando
-- ela tenta criar a conta de um endereço que não tinha conta e o Auth recusa
-- porque alguém se cadastrou nesse meio-tempo, usa esta conta (e a
-- neutraliza antes do link). Null se a conta já foi confirmada ou não existe.
create or replace function public.conta_nao_confirmada_por_email_interna(p_email text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select u.id
    from auth.users u
   where lower(btrim(u.email)) = lower(btrim(p_email))
     and u.email_confirmed_at is null
     and u.deleted_at is null
   order by u.created_at
   limit 1
$$;

revoke execute on function public.conta_nao_confirmada_por_email_interna(text) from public, anon, authenticated;
grant execute on function public.conta_nao_confirmada_por_email_interna(text) to service_role;

-- definir_senha_comprovada_interna (do convite) passa a exigir o fluxo do
-- convite: convite pendente e válido para o e-mail confirmado, ou vínculo já
-- aceito por convite. Antes, qualquer conta com sessão aberta por link podia
-- trocar a senha por aqui, sem as regras do Auth (revisão do Codex, PR 84).
--
-- Recebe também o aal do JWT que a Edge Function conferiu: com MFA, o token
-- apresentado e a sessão viva precisam estar em aal2. A versão de 3
-- parâmetros sai (não pode sobrar um caminho sem o aal do token).
drop function public.definir_senha_comprovada_interna(uuid, uuid, text);

create or replace function public.definir_senha_comprovada_interna(p_user_id uuid, p_sessao uuid, p_senha text,
                                                                   p_aal text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hash  text;
  v_atual text;
  v_aal   text;
begin
  if p_senha is null or length(p_senha) < 8 or octet_length(p_senha) > 72 then
    raise exception 'A senha precisa ter de 8 a 72 caracteres.'
      using hint = 'dados_invalidos';
  end if;
  -- Os vínculos aceitos por convite antes da conta, na mesma ordem do aceite
  -- (vínculo, academia, conta).
  perform 1 from public.membros_academia m
   where m.user_id = p_user_id and m.vale_a_partir is not null
     for update;
  select u.encrypted_password into v_atual from auth.users u where u.id = p_user_id for update;
  select s.aal::text into v_aal from auth.sessions s where s.id = p_sessao and s.user_id = p_user_id for share;
  if not found then
    raise exception 'Abra o link enviado ao seu e-mail para definir a senha.'
      using hint = 'convite_exige_link';
  end if;

  -- Como a troca de senha do Auth: conta com fator MFA verificado só troca a
  -- senha com um token aal2, de uma sessão que continua em aal2. Um token aal1
  -- anterior da mesma sessão, ainda válido, não serve.
  if exists (select 1 from auth.mfa_factors f where f.user_id = p_user_id and f.status = 'verified')
     and (coalesce(v_aal, 'aal1') <> 'aal2' or coalesce(p_aal, 'aal1') <> 'aal2') then
    raise exception 'Confirme o segundo fator de autenticação para definir a senha.'
      using hint = 'mfa_necessario';
  end if;

  -- Só no fluxo do convite: um convite pendente e válido para o e-mail
  -- confirmado da conta, ou um vínculo já aceito por convite (refazer a prova
  -- depois de uma troca de senha fora do fluxo). Uma conta comum, mesmo
  -- entrando por link, troca a senha pelo Auth, não por aqui.
  if not exists (select 1 from public.membros_academia m
                  where m.user_id = p_user_id and m.vale_a_partir is not null)
     and not exists (select 1
                       from auth.users u
                       join public.convites_equipe c on c.email = lower(btrim(u.email))
                      where u.id = p_user_id
                        and u.email_confirmed_at is not null
                        and c.status = 'pendente'
                        and c.expira_em > clock_timestamp()) then
    raise exception 'Não há convite da equipe para esta conta.'
      using hint = 'convite_invalido';
  end if;

  -- A senha nova não pode ser a atual: quem já a conhecia (a conta pode ter
  -- sido criada com a confirmação de e-mail desligada) entraria de novo.
  -- O Auth grava bcrypt. O pgcrypto só confere o prefixo $2a$; $2b$ e $2y$
  -- calculam o mesmo hash para senhas de até 72 bytes (o limite acima), então
  -- são conferidos trocando o prefixo. Outro formato não dá para conferir e
  -- é recusado.
  if coalesce(v_atual, '') <> '' then
    if v_atual !~ '^\$2[abxy]\$[0-9]{2}\$[./A-Za-z0-9]{53}$' then
      raise exception 'Não foi possível conferir a senha atual desta conta. Use "esqueci a senha".'
        using hint = 'senha_nao_verificavel';
    end if;
    v_atual := '$2a' || substr(v_atual, 4);
    if extensions.crypt(p_senha, v_atual) = v_atual then
      raise exception 'Escolha uma senha diferente da atual.'
        using hint = 'senha_repetida';
    end if;
  end if;

  -- Custo 10, o mesmo do Auth (o padrão do gen_salt('bf') é 6).
  v_hash := extensions.crypt(p_senha, extensions.gen_salt('bf', 10));
  -- Como a troca de senha do Auth: tokens de uso único emitidos antes
  -- (recuperação, troca de e-mail, reautenticação) deixam de valer.
  update auth.users u
     set encrypted_password = v_hash,
         recovery_token = '',
         recovery_sent_at = null,
         reauthentication_token = '',
         email_change_token_new = '',
         email_change_token_current = '',
         raw_app_meta_data = (coalesce(u.raw_app_meta_data, '{}'::jsonb)
           || jsonb_build_object('senha_redefinida_em', floor(extract(epoch from clock_timestamp()))::bigint,
                                 'senha_redefinida_sessao', p_sessao::text,
                                 'senha_comprovada', md5(v_hash)))
           - 'definir_senha'
   where u.id = p_user_id;
  delete from auth.one_time_tokens o where o.user_id = p_user_id;
  -- Como a troca de senha do Auth, as outras sessões caem. E os vínculos já
  -- aceitos por convite passam a valer só a partir desta prova: tokens
  -- posteriores desta sessão ou de sessões novas. Uma sessão aberta com uma
  -- senha anterior (por exemplo, durante uma suspensão) não volta a valer.
  delete from auth.sessions s where s.user_id = p_user_id and s.id <> p_sessao;
  update public.membros_academia m
     set vale_a_partir = date_trunc('second', clock_timestamp()) + interval '1 second',
         sessao_do_aceite = p_sessao
   where m.user_id = p_user_id
     and m.vale_a_partir is not null;
end
$$;

revoke execute on function public.definir_senha_comprovada_interna(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.definir_senha_comprovada_interna(uuid, uuid, text, text) to service_role;

-- Reserva de envio abandonada (revisão do Codex, PR 84): a convidar-membro
-- responde antes de enviar (EdgeRuntime.waitUntil). Se o worker cair entre a
-- reserva e a chamada ao Auth, nenhum e-mail saiu, mas a reserva sem
-- resultado seguraria o endereço em todas as academias até o expurgo.
-- tentativa_em marca, de forma durável, o momento em que o worker vai chamar
-- o Auth: antes dele, uma reserva com mais de 2 minutos é abandonada e o job
-- a libera; depois dele, o e-mail pode ter saído e a reserva fica (lado
-- seguro contra spam), como antes.
alter table public.convites_envios add column tentativa_em timestamptz;

-- O worker assume a reserva logo antes de chamar o Auth. Devolve false (e o
-- worker não envia) se ela já foi resolvida ou liberada como abandonada, ou se
-- o convite dela perdeu a validade entre a criação e este passo: cancelado,
-- respondido, vencido ou apagado com a academia. Nesse último caso a reserva
-- é liberada aqui: nenhum e-mail saiu.
--
-- Travas na ordem de criar_convite_interna: o convite (for share, serializa
-- com o cancelamento, que o trava for update), depois o endereço.
create or replace function public.assumir_envio_convite_interna(p_envio_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reserva  public.convites_envios;
  v_academia uuid;
  v_status   text;
  v_expira   timestamptz;
  v_valido   boolean;
begin
  select v.* into v_reserva from public.convites_envios v where v.id = p_envio_id;
  if v_reserva.id is null then
    return false;
  end if;

  -- Travas na ordem de criar_convite_interna: academia, convite, endereço.
  -- A da academia (for share) serializa com a troca de status da assinatura.
  select c.academia_id into v_academia from public.convites_equipe c where c.id = v_reserva.convite_id;
  perform 1 from public.academias a where a.id = v_academia for share;
  select c.status, c.expira_em into v_status, v_expira
    from public.convites_equipe c where c.id = v_reserva.convite_id
     for share;
  perform pg_advisory_xact_lock(hashtextextended('convite_email:' || v_reserva.email, 0));
  -- Prazo e assinatura com o relógio depois das esperas: o convite pode vencer
  -- e o trial pode acabar enquanto esta chamada espera. Academia suspensa
  -- não convida (C6): o worker não toca no Auth.
  v_valido := v_status = 'pendente' and v_expira > clock_timestamp()
              and public.academia_ativa_agora(v_academia);

  if not coalesce(v_valido, false) then
    update public.convites_envios v
       set liberado_em = clock_timestamp()
     where v.id = p_envio_id
       and v.enviado_em is null
       and v.liberado_em is null
       and v.tentativa_em is null;
    return false;
  end if;

  update public.convites_envios v
     set tentativa_em = clock_timestamp()
   where v.id = p_envio_id
     and v.enviado_em is null
     and v.liberado_em is null
     and v.tentativa_em is null;
  return found;
end
$$;

revoke execute on function public.assumir_envio_convite_interna(uuid) from public, anon, authenticated;
grant execute on function public.assumir_envio_convite_interna(uuid) to service_role;

-- Libera as reservas que nenhum worker assumiu em 2 minutos (o worker caiu
-- antes de chamar o Auth). Roda a cada minuto pelo pg_cron.
create or replace function public.liberar_reservas_abandonadas_interna(p_idade interval default interval '2 minutes')
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n integer;
begin
  if p_idade is null or p_idade < interval '1 minute' then
    raise exception 'Idade mínima de 1 minuto.' using hint = 'dados_invalidos';
  end if;
  update public.convites_envios v
     set liberado_em = clock_timestamp()
   where v.enviado_em is null
     and v.liberado_em is null
     and v.tentativa_em is null
     and v.reservado_em < clock_timestamp() - p_idade;
  get diagnostics v_n = row_count;
  return v_n;
end
$$;

revoke execute on function public.liberar_reservas_abandonadas_interna(interval) from public, anon, authenticated;
grant execute on function public.liberar_reservas_abandonadas_interna(interval) to service_role;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron with schema pg_catalog;
    perform cron.schedule('liberar-reservas-convite-abandonadas', '* * * * *',
                          'select public.liberar_reservas_abandonadas_interna()');
  else
    raise notice 'pg_cron indisponível neste banco: o job liberar-reservas-convite-abandonadas não foi agendado';
  end if;
end
$$;

-- Limite de tentativas da concluir-senha (revisão do Codex, PR 84): cada
-- tentativa custa um bcrypt e trava a conta. A Edge Function registra a
-- tentativa aqui, numa transação própria (a recusa da senha não a desfaz),
-- antes de chamar definir_senha_comprovada_interna: no máximo 5 por conta em
-- 15 minutos. Sem academia_id: é do login, não de uma academia.
create table public.convites_senha_tentativas (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references auth.users (id) on delete cascade,
  tentado_em timestamptz not null default clock_timestamp()
);
create index convites_senha_tentativas_user_idx on public.convites_senha_tentativas (user_id, tentado_em);
alter table public.convites_senha_tentativas enable row level security;
revoke all on public.convites_senha_tentativas from anon, authenticated;

-- Antes de debitar, confere o que não custa bcrypt: a sessão do token é
-- deste usuário e, com MFA, o token e a sessão estão em aal2. Um token aal1
-- antigo não gasta a cota de quem concluiu o segundo fator. Devolve 'ok',
-- 'limite', 'mfa_necessario' ou 'convite_exige_link'.
create or replace function public.registrar_tentativa_senha_interna(p_user_id uuid, p_sessao uuid, p_aal text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_aal text;
begin
  select s.aal::text into v_aal from auth.sessions s where s.id = p_sessao and s.user_id = p_user_id;
  if not found then
    return 'convite_exige_link';
  end if;
  if exists (select 1 from auth.mfa_factors f where f.user_id = p_user_id and f.status = 'verified')
     and (coalesce(v_aal, 'aal1') <> 'aal2' or coalesce(p_aal, 'aal1') <> 'aal2') then
    return 'mfa_necessario';
  end if;

  -- Uma trava curta por conta (sem bcrypt): tentativas concorrentes entram
  -- em fila aqui e são contadas uma a uma.
  perform pg_advisory_xact_lock(hashtextextended('senha_tentativa:' || p_user_id::text, 0));
  delete from public.convites_senha_tentativas t
   where t.user_id = p_user_id and t.tentado_em < clock_timestamp() - interval '1 day';
  if (select count(*) from public.convites_senha_tentativas t
       where t.user_id = p_user_id and t.tentado_em > clock_timestamp() - interval '15 minutes') >= 5 then
    return 'limite';
  end if;
  insert into public.convites_senha_tentativas (user_id) values (p_user_id);
  return 'ok';
end
$$;

revoke execute on function public.registrar_tentativa_senha_interna(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.registrar_tentativa_senha_interna(uuid, uuid, text) to service_role;

-- Conferência antes de qualquer chamada ao Auth (revisão do Codex, PR 84):
-- o worker só cria a conta nova se a reserva ainda estiver em aberto e o
-- convite dela continuar pendente e no prazo. Convite cancelado, respondido,
-- vencido ou apagado com a academia: libera a reserva e devolve false, e o
-- worker não toca no Auth. Não assume a reserva (isso continua logo antes do
-- link, em assumir_envio_convite_interna, que confere de novo).
create or replace function public.conferir_envio_convite_interna(p_envio_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reserva  public.convites_envios;
  v_academia uuid;
  v_status   text;
  v_expira   timestamptz;
  v_valido   boolean;
begin
  select v.* into v_reserva from public.convites_envios v where v.id = p_envio_id;
  if v_reserva.id is null then
    return false;
  end if;
  -- Travas na ordem de criar_convite_interna: academia, convite, endereço.
  -- A da academia (for share) serializa com a troca de status da assinatura.
  select c.academia_id into v_academia from public.convites_equipe c where c.id = v_reserva.convite_id;
  perform 1 from public.academias a where a.id = v_academia for share;
  select c.status, c.expira_em into v_status, v_expira
    from public.convites_equipe c where c.id = v_reserva.convite_id
     for share;
  perform pg_advisory_xact_lock(hashtextextended('convite_email:' || v_reserva.email, 0));
  -- Prazo e assinatura com o relógio depois das esperas: o convite pode vencer
  -- e o trial pode acabar enquanto esta chamada espera. Academia suspensa
  -- não convida (C6): o worker não toca no Auth.
  v_valido := v_status = 'pendente' and v_expira > clock_timestamp()
              and public.academia_ativa_agora(v_academia);

  if not coalesce(v_valido, false) then
    update public.convites_envios v
       set liberado_em = clock_timestamp()
     where v.id = p_envio_id
       and v.enviado_em is null
       and v.liberado_em is null
       and v.tentativa_em is null;
    return false;
  end if;
  return exists (select 1 from public.convites_envios v
                  where v.id = p_envio_id
                    and v.enviado_em is null and v.liberado_em is null and v.tentativa_em is null);
end
$$;

revoke execute on function public.conferir_envio_convite_interna(uuid) from public, anon, authenticated;
grant execute on function public.conferir_envio_convite_interna(uuid) to service_role;
