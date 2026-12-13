-- vinculo_espera_prova: vínculo por convite suspenso pela senha trocada fora
-- da concluir-senha. A tela de convites oferece a senha nova por ela.
begin;
create extension if not exists pgtap with schema extensions;
select plan(6);

insert into public.academias (id, nome, slug, status) values
  ('e9a00000-0000-4000-8000-00000000000a', 'Espera prova', 'espera-prova', 'ativa');
insert into auth.users (id, email, email_confirmed_at, encrypted_password, raw_app_meta_data) values
  ('e9a00000-0000-4000-8000-0000000000b1', 'convidado@espera.test', now(),
   extensions.crypt('senha-comprovada', extensions.gen_salt('bf', 4)), '{}'),
  ('e9a00000-0000-4000-8000-0000000000b2', 'criador@espera.test', now(),
   extensions.crypt('senha-do-criador', extensions.gen_salt('bf', 4)), '{}'),
  ('e9a00000-0000-4000-8000-0000000000b3', 'desativado@espera.test', now(),
   extensions.crypt('senha-pelo-auth', extensions.gen_salt('bf', 4)), '{"senha_comprovada":"outra"}');
update auth.users set raw_app_meta_data = jsonb_build_object('senha_comprovada', md5(encrypted_password))
 where id = 'e9a00000-0000-4000-8000-0000000000b1';
-- b1 entrou por convite (com marco); b2 criou a academia (sem marco, sem prova).
insert into public.membros_academia (academia_id, user_id, papel, vale_a_partir) values
  ('e9a00000-0000-4000-8000-00000000000a', 'e9a00000-0000-4000-8000-0000000000b1', 'dono', now());
insert into public.membros_academia (academia_id, user_id, papel, ativo, vale_a_partir) values
  ('e9a00000-0000-4000-8000-00000000000a', 'e9a00000-0000-4000-8000-0000000000b3', 'professor', false, now());
insert into public.membros_academia (academia_id, user_id, papel) values
  ('e9a00000-0000-4000-8000-00000000000a', 'e9a00000-0000-4000-8000-0000000000b2', 'dono');

create function pg_temp.como(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims',
                    json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
$$;

select ok(has_function_privilege('authenticated', 'public.vinculo_espera_prova()', 'EXECUTE')
          and not has_function_privilege('anon', 'public.vinculo_espera_prova()', 'EXECUTE'),
  'só o login chama');

select pg_temp.como('e9a00000-0000-4000-8000-0000000000b1');
set local role authenticated;
select ok(not public.vinculo_espera_prova(), 'senha atual comprovada: não espera prova');
reset role;

-- Troca pelo "esqueci a senha" do Auth: a senha deixa de ser a comprovada.
update auth.users set encrypted_password = extensions.crypt('senha-pelo-auth', extensions.gen_salt('bf', 4))
 where id = 'e9a00000-0000-4000-8000-0000000000b1';
set local role authenticated;
select ok(public.vinculo_espera_prova(), 'senha trocada fora do fluxo: o vínculo por convite espera a prova');
reset role;

select pg_temp.como('e9a00000-0000-4000-8000-0000000000b2');
set local role authenticated;
select ok(not public.vinculo_espera_prova(), 'vínculo sem marco (criou a academia): não depende de prova');
reset role;

-- b3: convidado desativado, com a senha também trocada fora do fluxo.
select pg_temp.como('e9a00000-0000-4000-8000-0000000000b3');
set local role authenticated;
select ok(not public.vinculo_espera_prova(), 'vínculo desativado: nada a recuperar');
reset role;

select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
select throws_ok('select public.vinculo_espera_prova()', '42501', null, 'anon não chama');
reset role;

select * from finish();
rollback;
