-- aceitar_convite(convite_id, papel_esperado): o aceite só vale para o
-- papel que a tela mostrou (rodada 65 da revisão do PR #103).
begin;
create extension if not exists pgtap with schema extensions;
select plan(7);

insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data) values
  ('eb100000-0000-4000-8000-0000000000a1', 'dono@aceite-papel.test',      now(), '{}'),
  ('eb100000-0000-4000-8000-0000000000c1', 'convidado@aceite-papel.test', now(), '{}');
-- Senha nova já comprovada nesta sessão (como a concluir-senha deixa).
update auth.users set raw_app_meta_data = raw_app_meta_data
       || jsonb_build_object('senha_redefinida_em', 1, 'senha_redefinida_sessao', id::text,
                             'senha_comprovada', md5(coalesce(encrypted_password, '')))
 where email like '%@aceite-papel.test';
insert into auth.sessions (id, user_id, created_at)
  select id, id, now() from auth.users where email like '%@aceite-papel.test';

insert into public.academias (id, nome, slug, status) values
  ('eb100000-0000-4000-8000-00000000000a', 'Aceite papel', 'aceite-papel', 'ativa');
insert into public.membros_academia (academia_id, user_id, papel) values
  ('eb100000-0000-4000-8000-00000000000a', 'eb100000-0000-4000-8000-0000000000a1', 'dono');

-- Login aberto por link (amr otp), sessão = id do usuário.
create function public.__ap_como(p_user text) returns void language sql as $$
  select set_config('request.jwt.claim.sub', p_user, true),
         set_config('request.jwt.claim.role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated',
           'iat', floor(extract(epoch from clock_timestamp()))::bigint + 1, 'session_id', p_user,
           'amr', json_build_array(json_build_object('method', 'otp', 'timestamp', 0)))::text, true);
$$;

create function public.__ap_hint_de(p_sql text) returns text language plpgsql as $$
declare v text;
begin
  execute p_sql;
  return 'sem erro';
exception when others then
  get stacked diagnostics v = pg_exception_hint;
  return coalesce(nullif(v, ''), 'sem hint: ' || sqlerrm);
end
$$;
grant execute on function public.__ap_hint_de(text), public.__ap_como(text) to authenticated;

select ok(has_function_privilege('authenticated', 'public.aceitar_convite(uuid, text)', 'EXECUTE')
          and not has_function_privilege('anon', 'public.aceitar_convite(uuid, text)', 'EXECUTE'),
  'o login chama; anon não');

-- Convite de professor, depois reenviado como dono por outra sessão (mesmo id).
select set_config('teste.conv', (public.criar_convite_interna('eb100000-0000-4000-8000-0000000000a1', 'eb100000-0000-4000-8000-00000000000a',
          'convidado@aceite-papel.test', 'professor', null, 'eb100000-0000-4000-8000-0000000000a1') ->> 'convite_id'), true);
update public.convites_equipe set papel = 'dono' where id = current_setting('teste.conv')::uuid;

select public.__ap_como('eb100000-0000-4000-8000-0000000000c1');
set local role authenticated;
select is(public.__ap_hint_de(format('select public.aceitar_convite(%L, %L)', current_setting('teste.conv')::uuid, 'professor')),
          'convite_mudou', 'a tela mostrou professor e o convite virou dono: recusa');
reset role;
select is((select status || '/' || papel from public.convites_equipe where id = current_setting('teste.conv')::uuid),
          'pendente/dono', 'o convite continua pendente');
select is((select count(*)::int from public.membros_academia
           where academia_id = 'eb100000-0000-4000-8000-00000000000a'
             and user_id = 'eb100000-0000-4000-8000-0000000000c1'), 0,
  'nenhum vínculo gravado');

-- Com o papel que a tela mostra agora, o aceite segue.
set local role authenticated;
select is(public.aceitar_convite(current_setting('teste.conv')::uuid, 'dono'), 'eb100000-0000-4000-8000-00000000000a'::uuid,
  'papel conferido: aceita');
reset role;
select is((select papel from public.membros_academia
           where academia_id = 'eb100000-0000-4000-8000-00000000000a'
             and user_id = 'eb100000-0000-4000-8000-0000000000c1'), 'dono',
  'vínculo gravado com o papel conferido');
select is((select status from public.convites_equipe where id = current_setting('teste.conv')::uuid), 'aceito',
  'convite aceito');

select * from finish();
rollback;
