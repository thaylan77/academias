-- definir_senha_comprovada_interna recebe a operação (p_operacao, um uuid
-- que o front gera a cada envio da concluir-senha) e a grava com a prova
-- (app_metadata.senha_operacao). Com a resposta perdida, o front só dá a
-- senha por gravada se a prova for da sua operação: duas abas da mesma
-- sessão com senhas diferentes não confundem uma a outra (revisão do Codex,
-- PR 103). Sob a trava da conta, uma prova da mesma sessão que ainda vale
-- só é refeita pela operação que a gravou: outra operação, ou uma chamada
-- sem operação, recebe o hint senha_ja_definida.
--
-- A versão de 4 parâmetros sai; a de 5 aceita a chamada antiga (p_operacao
-- null, sem guardar operação).
drop function public.definir_senha_comprovada_interna(uuid, uuid, text, text);

create or replace function public.definir_senha_comprovada_interna(p_user_id uuid, p_sessao uuid, p_senha text,
                                                                   p_aal text default null,
                                                                   p_operacao uuid default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hash  text;
  v_atual text;
  v_aal   text;
  v_meta  jsonb;
  v_outra_prova boolean;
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
  select u.encrypted_password, coalesce(u.raw_app_meta_data, '{}'::jsonb) into v_atual, v_meta
    from auth.users u where u.id = p_user_id for update;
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

  -- Uma prova desta mesma sessão que ainda vale (a senha atual é a
  -- comprovada) só é refeita pela operação que a gravou. Outra operação
  -- (outra aba, com outra senha) ou uma chamada sem operação (a versão
  -- anterior da concluir-senha) a substituiria sem a aba que a gravou saber.
  -- Conferida antes da senha repetida, que reescreve v_atual, e recusada
  -- depois dela: a senha atual continua com o hint senha_repetida.
  v_outra_prova := v_meta ->> 'senha_redefinida_sessao' = p_sessao::text
                   and v_meta ->> 'senha_comprovada' = md5(coalesce(v_atual, ''))
                   and not coalesce(p_operacao is not null
                                    and v_meta ->> 'senha_operacao' = p_operacao::text, false);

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

  if coalesce(v_outra_prova, false) then
    raise exception 'A senha desta sessão já foi criada em outra aba. Use a senha criada lá.'
      using hint = 'senha_ja_definida';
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
                                 'senha_comprovada', md5(v_hash))
           || jsonb_strip_nulls(jsonb_build_object('senha_operacao', p_operacao::text)))
           - 'definir_senha'
           - case when p_operacao is null then 'senha_operacao' else '' end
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

revoke execute on function public.definir_senha_comprovada_interna(uuid, uuid, text, text, uuid) from public, anon, authenticated;
grant execute on function public.definir_senha_comprovada_interna(uuid, uuid, text, text, uuid) to service_role;
