-- Duas leituras para o front decidir pelo banco, e não pelo app_metadata do
-- token (revisão do Codex, PR 103, rodada 32):
--
-- minha_prova_de_senha(): a prova de senha da sessão do token vale (é desta
-- sessão, a senha atual é a comprovada e a marca definir_senha saiu)? Com a
-- operação que a gravou e a sessão do token lido (o front confere que é a
-- sessão do envio: o login pode ter mudado em outra aba). Uma troca de
-- senha fora do fluxo invalida a prova sem limpar o app_metadata; só o
-- banco confere o hash.
--
-- sessao_precisa_renovar(): algum vínculo de equipe ativo deste login só
-- não vale para o token por causa do horário dele (token emitido antes do
-- marco vale_a_partir)? Então renovar o token o faz valer. Um vínculo que
-- esta sessão não pode ativar (aceito numa sessão mais nova, ou com a prova
-- de senha invalidada) não conta: renovar não muda nada.
--
-- Só leitura, e só do próprio login.

create function public.minha_prova_de_senha()
returns table (valida boolean, operacao text, sessao uuid)
language sql
stable
security definer
set search_path = ''
as $$
  with p as (
    select coalesce(u.raw_app_meta_data ->> 'senha_redefinida_sessao' = public.jwt_sessao()::text
                    and u.raw_app_meta_data ->> 'senha_comprovada' = md5(coalesce(u.encrypted_password, ''))
                    and coalesce(u.raw_app_meta_data ->> 'definir_senha', '') <> 'true', false) as valida,
           u.raw_app_meta_data ->> 'senha_operacao' as operacao
      from (select 1) x
      left join auth.users u on u.id = auth.uid()
  )
  select p.valida, case when p.valida then p.operacao end, public.jwt_sessao() from p
$$;

revoke execute on function public.minha_prova_de_senha() from public, anon;
grant execute on function public.minha_prova_de_senha() to authenticated;

create function public.sessao_precisa_renovar()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.membros_academia m
     where m.user_id = auth.uid()
       and m.ativo
       and m.papel in ('dono', 'admin', 'professor', 'recepcao')
       and not public.sessao_elegivel(auth.uid(), public.jwt_sessao(), public.jwt_iat(),
                                      m.vale_a_partir, m.sessao_do_aceite)
       -- Com um token novo (horário depois de qualquer marco), valeria.
       and public.sessao_elegivel(auth.uid(), public.jwt_sessao(), 9223372036854775807,
                                  m.vale_a_partir, m.sessao_do_aceite)
  )
$$;

revoke execute on function public.sessao_precisa_renovar() from public, anon;
grant execute on function public.sessao_precisa_renovar() to authenticated;
