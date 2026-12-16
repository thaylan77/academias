-- recusar_convite e cancelar_convite com o papel esperado: só encerram o
-- convite que a tela mostrou (rodada 66 da revisão do PR #103).
begin;
create extension if not exists pgtap with schema extensions;
select plan(9);

insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data) values
  ('ec100000-0000-4000-8000-0000000000a1', 'dono@encerrar-papel.test',      now(), '{}'),
  ('ec100000-0000-4000-8000-0000000000c1', 'convidado@encerrar-papel.test', now(), '{}');
update auth.users set raw_app_meta_data = raw_app_meta_data
       || jsonb_build_object('senha_redefinida_em', 1, 'senha_redefinida_sessao', id::text,
                             'senha_comprovada', md5(coalesce(encrypted_password, '')))
 where email like '%@encerrar-papel.test';
insert into auth.sessions (id, user_id, created_at)
  select id, id, now() from auth.users where email like '%@encerrar-papel.test';

insert into public.academias (id, nome, slug, status) values
  ('ec100000-0000-4000-8000-00000000000a', 'Encerrar papel', 'encerrar-papel', 'ativa');
insert into public.membros_academia (academia_id, user_id, papel) values
  ('ec100000-0000-4000-8000-00000000000a', 'ec100000-0000-4000-8000-0000000000a1', 'dono');

create function public.__ep_como(p_user text) returns void language sql as $$
  select set_config('request.jwt.claim.sub', p_user, true),
         set_config('request.jwt.claim.role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated',
           'iat', floor(extract(epoch from clock_timestamp()))::bigint + 1, 'session_id', p_user,
           'amr', json_build_array(json_build_object('method', 'otp', 'timestamp', 0)))::text, true);
$$;
create function public.__ep_hint_de(p_sql text) returns text language plpgsql as $$
declare v text;
begin
  execute p_sql;
  return 'sem erro';
exception when others then
  get stacked diagnostics v = pg_exception_hint;
  return coalesce(nullif(v, ''), 'sem hint: ' || sqlerrm);
end
$$;
grant execute on function public.__ep_como(text), public.__ep_hint_de(text) to authenticated;

select ok(has_function_privilege('authenticated', 'public.recusar_convite(uuid, text)', 'EXECUTE')
          and not has_function_privilege('anon', 'public.recusar_convite(uuid, text)', 'EXECUTE')
          and has_function_privilege('authenticated', 'public.cancelar_convite(uuid, text)', 'EXECUTE')
          and not has_function_privilege('anon', 'public.cancelar_convite(uuid, text)', 'EXECUTE'),
  'o login chama as duas; anon não');

-- Convite de professor, reenviado como admin por outra sessão (mesmo id).
select set_config('teste.conv', (public.criar_convite_interna('ec100000-0000-4000-8000-0000000000a1', 'ec100000-0000-4000-8000-00000000000a',
          'convidado@encerrar-papel.test', 'professor', null, 'ec100000-0000-4000-8000-0000000000a1') ->> 'convite_id'), true);
update public.convites_equipe set papel = 'admin' where id = current_setting('teste.conv')::uuid;

-- Recusa pelo convidado.
select public.__ep_como('ec100000-0000-4000-8000-0000000000c1');
set local role authenticated;
select is(public.__ep_hint_de(format('select public.recusar_convite(%L, %L)', current_setting('teste.conv')::uuid, 'professor')),
          'convite_mudou', 'recusa do convite visto como professor, que virou admin: recusada');
reset role;
select is((select status from public.convites_equipe where id = current_setting('teste.conv')::uuid), 'pendente',
  'o convite continua pendente');

-- Cancelamento pelo dono.
select public.__ep_como('ec100000-0000-4000-8000-0000000000a1');
set local role authenticated;
select is(public.__ep_hint_de(format('select public.cancelar_convite(%L, %L)', current_setting('teste.conv')::uuid, 'professor')),
          'convite_mudou', 'cancelamento do convite visto como professor, que virou admin: recusado');
reset role;
select is((select status from public.convites_equipe where id = current_setting('teste.conv')::uuid), 'pendente',
  'o convite continua pendente');

-- Com o papel atual, os dois seguem.
select public.__ep_como('ec100000-0000-4000-8000-0000000000c1');
set local role authenticated;
select is(public.__ep_hint_de(format('select public.recusar_convite(%L, %L)', current_setting('teste.conv')::uuid, 'admin')),
          'sem erro', 'recusa com o papel atual');
reset role;
select is((select status from public.convites_equipe where id = current_setting('teste.conv')::uuid), 'recusado',
  'convite recusado');

-- Outro convite, cancelado com o papel atual.
select set_config('teste.conv2', (public.criar_convite_interna('ec100000-0000-4000-8000-0000000000a1', 'ec100000-0000-4000-8000-00000000000a',
          'outro@encerrar-papel.test', 'recepcao', null, 'ec100000-0000-4000-8000-0000000000a1') ->> 'convite_id'), true);
select public.__ep_como('ec100000-0000-4000-8000-0000000000a1');
set local role authenticated;
select is(public.__ep_hint_de(format('select public.cancelar_convite(%L, %L)', current_setting('teste.conv2')::uuid, 'recepcao')),
          'sem erro', 'cancelamento com o papel atual');
reset role;
select is((select status from public.convites_equipe where id = current_setting('teste.conv2')::uuid), 'cancelado',
  'convite cancelado');

select * from finish();
rollback;
