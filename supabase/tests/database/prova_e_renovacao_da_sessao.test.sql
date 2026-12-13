-- minha_prova_de_senha e sessao_precisa_renovar: o front decide pelo banco
-- se a prova de senha da sessão vale e se renovar o token muda algum vínculo.
begin;
create extension if not exists pgtap with schema extensions;
select plan(17);

insert into public.academias (id, nome, slug, status) values
  ('e8a00000-0000-4000-8000-00000000000a', 'Prova da sessão', 'prova-da-sessao', 'ativa'),
  ('e8a00000-0000-4000-8000-00000000000b', 'Prova da sessão B', 'prova-da-sessao-b', 'ativa');
insert into auth.users (id, email, email_confirmed_at, encrypted_password, raw_app_meta_data) values
  ('e8a00000-0000-4000-8000-0000000000b1', 'prova@sessao.test', now(),
   extensions.crypt('senha-comprovada', extensions.gen_salt('bf', 4)), '{}');
update auth.users
   set raw_app_meta_data = jsonb_build_object('senha_comprovada', md5(encrypted_password),
                                              'senha_redefinida_sessao', 'e8a00000-0000-4000-8000-0000000006b1',
                                              'senha_redefinida_em', 1,
                                              'senha_operacao', 'op-da-sessao')
 where id = 'e8a00000-0000-4000-8000-0000000000b1';
-- Sessão do link (s1) e uma sessão mais antiga que o marco (s0).
insert into auth.sessions (id, user_id, created_at, aal) values
  ('e8a00000-0000-4000-8000-0000000006b1', 'e8a00000-0000-4000-8000-0000000000b1', now(), 'aal1'),
  ('e8a00000-0000-4000-8000-0000000006b0', 'e8a00000-0000-4000-8000-0000000000b1', now() - interval '1 hour', 'aal1');
-- Vínculo aceito pela sessão s1, com o marco agora.
insert into public.membros_academia (academia_id, user_id, papel, vale_a_partir, sessao_do_aceite) values
  ('e8a00000-0000-4000-8000-00000000000a', 'e8a00000-0000-4000-8000-0000000000b1', 'professor', now(),
   'e8a00000-0000-4000-8000-0000000006b1');

create function pg_temp.como(p_sessao text, p_iat bigint) returns void language sql as $$
  select set_config('request.jwt.claims',
                    json_build_object('sub', 'e8a00000-0000-4000-8000-0000000000b1', 'role', 'authenticated',
                                      'session_id', p_sessao, 'iat', p_iat)::text, true);
$$;
create temp table __t (antes bigint, depois bigint) on commit drop;
insert into __t select floor(extract(epoch from now()))::bigint - 10, ceil(extract(epoch from now()))::bigint + 10;
grant select on __t to authenticated;

select ok(has_function_privilege('authenticated', 'public.minha_prova_de_senha()', 'EXECUTE')
          and not has_function_privilege('anon', 'public.minha_prova_de_senha()', 'EXECUTE')
          and has_function_privilege('authenticated', 'public.sessao_precisa_renovar()', 'EXECUTE')
          and not has_function_privilege('anon', 'public.sessao_precisa_renovar()', 'EXECUTE'),
  'só o login chama as duas leituras');

-- minha_prova_de_senha
select pg_temp.como('e8a00000-0000-4000-8000-0000000006b1', (select depois from __t));
set local role authenticated;
select is((select row(valida, operacao, sessao)::text from public.minha_prova_de_senha()),
  '(t,op-da-sessao,e8a00000-0000-4000-8000-0000000006b1)', 'prova desta sessão valendo: válida, com a operação e a sessão do token');
reset role;
select pg_temp.como('e8a00000-0000-4000-8000-0000000006b0', (select depois from __t));
set local role authenticated;
select is((select row(valida, operacao, sessao)::text from public.minha_prova_de_senha()),
  '(f,,e8a00000-0000-4000-8000-0000000006b0)', 'prova de outra sessão: não vale, sem operação, com a sessão do token');
reset role;

-- sessao_precisa_renovar
select pg_temp.como('e8a00000-0000-4000-8000-0000000006b1', (select antes from __t));
set local role authenticated;
select ok(public.sessao_precisa_renovar(), 'token de antes do marco, na sessão do aceite: precisa renovar');
reset role;
select pg_temp.como('e8a00000-0000-4000-8000-0000000006b1', (select depois from __t));
set local role authenticated;
select ok(not public.sessao_precisa_renovar(), 'token de depois do marco: nada a renovar');
reset role;
select pg_temp.como('e8a00000-0000-4000-8000-0000000006b0', (select antes from __t));
set local role authenticated;
select ok(not public.sessao_precisa_renovar(),
  'sessão anterior ao marco e que não fez o aceite: renovar não ativa o vínculo');
reset role;

-- Aluno e vínculo sem marco não contam.
insert into public.membros_academia (academia_id, user_id, papel, vale_a_partir, sessao_do_aceite) values
  ('e8a00000-0000-4000-8000-00000000000b', 'e8a00000-0000-4000-8000-0000000000b1', 'aluno', now(),
   'e8a00000-0000-4000-8000-0000000006b1');
update public.membros_academia set ativo = false
 where academia_id = 'e8a00000-0000-4000-8000-00000000000a' and user_id = 'e8a00000-0000-4000-8000-0000000000b1';
select pg_temp.como('e8a00000-0000-4000-8000-0000000006b1', (select antes from __t));
set local role authenticated;
select ok(not public.sessao_precisa_renovar(), 'vínculo de equipe inativo e vínculo de aluno: nada a renovar');
reset role;
delete from public.membros_academia
 where academia_id = 'e8a00000-0000-4000-8000-00000000000b' and user_id = 'e8a00000-0000-4000-8000-0000000000b1';
update public.membros_academia set ativo = true, vale_a_partir = null
 where academia_id = 'e8a00000-0000-4000-8000-00000000000a' and user_id = 'e8a00000-0000-4000-8000-0000000000b1';
set local role authenticated;
select ok(not public.sessao_precisa_renovar(), 'vínculo sem marco (já vale): nada a renovar');
reset role;
update public.membros_academia set vale_a_partir = now()
 where academia_id = 'e8a00000-0000-4000-8000-00000000000a' and user_id = 'e8a00000-0000-4000-8000-0000000000b1';
set local role authenticated;
select ok(public.sessao_precisa_renovar(), 'de volta com o marco: precisa renovar');
reset role;

-- Senha trocada fora do fluxo: a prova deixa de valer (o app_metadata fica
-- igual), e renovar não ativa o vínculo.
update auth.users set encrypted_password = extensions.crypt('senha-de-fora', extensions.gen_salt('bf', 4))
 where id = 'e8a00000-0000-4000-8000-0000000000b1';
select pg_temp.como('e8a00000-0000-4000-8000-0000000006b1', (select antes from __t));
set local role authenticated;
select is((select row(valida, operacao)::text from public.minha_prova_de_senha()),
  '(f,)', 'senha trocada fora do fluxo: a prova não vale, mesmo com o app_metadata da sessão');
select ok(not public.sessao_precisa_renovar(), 'prova invalidada: renovar não ativa o vínculo');
reset role;
select is((select raw_app_meta_data ->> 'senha_redefinida_sessao' from auth.users where id = 'e8a00000-0000-4000-8000-0000000000b1'),
  'e8a00000-0000-4000-8000-0000000006b1', 'o app_metadata ainda aponta a sessão (só o hash desmente)');

-- Prova refeita e marca definir_senha presente: não vale.
update auth.users
   set raw_app_meta_data = raw_app_meta_data || jsonb_build_object('senha_comprovada', md5(encrypted_password), 'definir_senha', true)
 where id = 'e8a00000-0000-4000-8000-0000000000b1';
set local role authenticated;
select is((select valida from public.minha_prova_de_senha()), false, 'marca definir_senha presente: a prova não vale');
reset role;
update auth.users set raw_app_meta_data = raw_app_meta_data - 'definir_senha' - 'senha_operacao'
 where id = 'e8a00000-0000-4000-8000-0000000000b1';
set local role authenticated;
select is((select row(valida, operacao)::text from public.minha_prova_de_senha()),
  '(t,)', 'prova gravada sem operação: válida, sem operação');
reset role;

-- Sem sessão no token, ou sem login: nada.
select set_config('request.jwt.claims',
                  json_build_object('sub', 'e8a00000-0000-4000-8000-0000000000b1', 'role', 'authenticated')::text, true);
set local role authenticated;
select is((select valida from public.minha_prova_de_senha()), false, 'token sem session_id: a prova não vale');
select ok(not public.sessao_precisa_renovar(), 'token sem session_id: nada a renovar');
reset role;
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
set local role authenticated;
select is((select count(*)::int from public.minha_prova_de_senha() where valida), 0, 'sem login: nenhuma prova');
reset role;

select * from finish();
rollback;
