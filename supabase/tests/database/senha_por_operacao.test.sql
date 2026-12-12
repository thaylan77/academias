-- definir_senha_comprovada_interna com a operação (docs/specs/convite-membros.md,
-- 4.4): a prova guarda a operação que a gravou, e a operação de outra aba
-- da mesma sessão não substitui uma prova que ainda vale.
begin;
create extension if not exists pgtap with schema extensions;
select plan(10);

insert into public.academias (id, nome, slug, status) values
  ('e7f00000-0000-4000-8000-00000000000a', 'Senha por operação', 'senha-por-operacao', 'ativa');
insert into auth.users (id, email, email_confirmed_at, encrypted_password, raw_app_meta_data) values
  ('e7f00000-0000-4000-8000-0000000000b1', 'duas-abas@operacao.test', now(), '', '{}');
insert into public.membros_academia (academia_id, user_id, papel, vale_a_partir) values
  ('e7f00000-0000-4000-8000-00000000000a', 'e7f00000-0000-4000-8000-0000000000b1', 'professor', now());
insert into auth.sessions (id, user_id, created_at, aal) values
  ('e7f00000-0000-4000-8000-0000000006b1', 'e7f00000-0000-4000-8000-0000000000b1', now(), 'aal1');

select ok(not has_function_privilege('authenticated', 'public.definir_senha_comprovada_interna(uuid, uuid, text, text, uuid)', 'EXECUTE')
          and not has_function_privilege('anon', 'public.definir_senha_comprovada_interna(uuid, uuid, text, text, uuid)', 'EXECUTE')
          and has_function_privilege('service_role', 'public.definir_senha_comprovada_interna(uuid, uuid, text, text, uuid)', 'EXECUTE'),
  'só service_role executa a versão com a operação');
select hasnt_function('public', 'definir_senha_comprovada_interna', array['uuid', 'uuid', 'text', 'text'],
  'a versão de 4 parâmetros saiu');

-- Aba A grava a senha com a operação A.
set local role service_role;
select lives_ok($$select public.definir_senha_comprovada_interna('e7f00000-0000-4000-8000-0000000000b1',
    'e7f00000-0000-4000-8000-0000000006b1', 'senha-da-aba-a', null, 'e7f00000-0000-4000-8000-00000000aaaa')$$,
  'a primeira operação da sessão grava a senha');
reset role;
select is((select raw_app_meta_data ->> 'senha_operacao' from auth.users where id = 'e7f00000-0000-4000-8000-0000000000b1'),
  'e7f00000-0000-4000-8000-00000000aaaa', 'a prova guarda a operação que a gravou');

-- Aba B, mesma sessão, outra senha: recusa, sem mexer na senha nem na prova.
set local role service_role;
select throws_ok($$select public.definir_senha_comprovada_interna('e7f00000-0000-4000-8000-0000000000b1',
    'e7f00000-0000-4000-8000-0000000006b1', 'senha-da-aba-b', null, 'e7f00000-0000-4000-8000-00000000bbbb')$$, 'P0001',
  'A senha desta sessão já foi criada em outra aba. Use a senha criada lá.',
  'outra operação da mesma sessão não substitui uma prova que ainda vale');
reset role;
select is((select (encrypted_password = extensions.crypt('senha-da-aba-a', encrypted_password))::text
                  || '/' || (raw_app_meta_data ->> 'senha_operacao')
             from auth.users where id = 'e7f00000-0000-4000-8000-0000000000b1'),
  'true/e7f00000-0000-4000-8000-00000000aaaa', 'a recusa mantém a senha e a operação da aba A');

-- A mesma operação repetida segue (aqui recusada só por ser a senha atual).
set local role service_role;
select throws_ok($$select public.definir_senha_comprovada_interna('e7f00000-0000-4000-8000-0000000000b1',
    'e7f00000-0000-4000-8000-0000000006b1', 'senha-da-aba-a', null, 'e7f00000-0000-4000-8000-00000000aaaa')$$, 'P0001',
  'Escolha uma senha diferente da atual.',
  'a mesma operação passa pela trava das abas');
reset role;

-- Senha trocada fora do fluxo: a prova deixou de valer, e uma nova operação
-- da mesma sessão refaz a prova.
update auth.users set encrypted_password = extensions.crypt('senha-de-fora', extensions.gen_salt('bf', 4))
 where id = 'e7f00000-0000-4000-8000-0000000000b1';
set local role service_role;
select lives_ok($$select public.definir_senha_comprovada_interna('e7f00000-0000-4000-8000-0000000000b1',
    'e7f00000-0000-4000-8000-0000000006b1', 'senha-refeita', null, 'e7f00000-0000-4000-8000-00000000cccc')$$,
  'prova que deixou de valer: a nova operação refaz a prova');

-- Chamada sem operação (versão anterior da função): grava e não deixa uma
-- operação antiga na prova.
select lives_ok($$select public.definir_senha_comprovada_interna('e7f00000-0000-4000-8000-0000000000b1',
    'e7f00000-0000-4000-8000-0000000006b1', 'senha-sem-operacao')$$,
  'sem operação, a senha é gravada como antes');
reset role;
select is((select raw_app_meta_data ? 'senha_operacao' from auth.users where id = 'e7f00000-0000-4000-8000-0000000000b1'),
  false, 'sem operação, a prova não fica com a operação anterior');

select * from finish();
rollback;
