-- reenviar_convite_interna: o reenvio só vale para o convite visto na lista,
-- ainda pendente e com o mesmo papel (rodada 64 da revisão do PR #103).
begin;
create extension if not exists pgtap with schema extensions;
select plan(9);

insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data) values
  ('ea100000-0000-4000-8000-0000000000a1', 'dono-a@reenvio.test', now(), '{}'),
  ('ea100000-0000-4000-8000-0000000000a3', 'prof-a@reenvio.test', now(), '{}'),
  ('ea100000-0000-4000-8000-0000000000b1', 'dono-b@reenvio.test', now(), '{}');
update auth.users set raw_app_meta_data = raw_app_meta_data
       || jsonb_build_object('senha_redefinida_em', 1, 'senha_redefinida_sessao', id::text,
                             'senha_comprovada', md5(coalesce(encrypted_password, '')))
 where email like '%@reenvio.test';
insert into auth.sessions (id, user_id, created_at)
  select id, id, now() from auth.users where email like '%@reenvio.test';

insert into public.academias (id, nome, slug, status) values
  ('ea100000-0000-4000-8000-00000000000a', 'Reenvio A', 'reenvio-a', 'ativa'),
  ('ea100000-0000-4000-8000-00000000000b', 'Reenvio B', 'reenvio-b', 'ativa');
insert into public.membros_academia (academia_id, user_id, papel) values
  ('ea100000-0000-4000-8000-00000000000a', 'ea100000-0000-4000-8000-0000000000a1', 'dono'),
  ('ea100000-0000-4000-8000-00000000000a', 'ea100000-0000-4000-8000-0000000000a3', 'professor'),
  ('ea100000-0000-4000-8000-00000000000b', 'ea100000-0000-4000-8000-0000000000b1', 'dono');

create function pg_temp.hint_de(p_sql text) returns text language plpgsql as $$
declare v text;
begin
  execute p_sql;
  return 'sem erro';
exception when others then
  get stacked diagnostics v = pg_exception_hint;
  return coalesce(nullif(v, ''), 'sem hint: ' || sqlerrm);
end
$$;

-- Reenvio como a Edge Function: com a sessão do autor (id = user_id).
create function pg_temp.reenviar(p_user text, p_acad text, p_convite uuid, p_papel text) returns jsonb
language sql as $$
  select public.reenviar_convite_interna(p_user::uuid, p_acad::uuid, p_convite, p_papel, null, p_user::uuid)
$$;

-- Afasta o último envio do intervalo de 60 segundos (C10).
create function pg_temp.esfriar() returns void language sql as $$
  update public.convites_equipe
     set ultimo_envio_em = ultimo_envio_em - interval '2 minutes',
         created_at = created_at - interval '2 minutes',
         envios_recentes = array(select e - interval '2 minutes' from unnest(envios_recentes) e)
   where email like '%@reenvio.test';
$$;

select ok(has_function_privilege('service_role', 'public.reenviar_convite_interna(uuid, uuid, uuid, text, bigint, uuid)', 'EXECUTE')
          and not has_function_privilege('authenticated', 'public.reenviar_convite_interna(uuid, uuid, uuid, text, bigint, uuid)', 'EXECUTE')
          and not has_function_privilege('anon', 'public.reenviar_convite_interna(uuid, uuid, uuid, text, bigint, uuid)', 'EXECUTE'),
  'só o service_role chama');

-- Convite de dono criado pela Edge Function.
create temp table conv on commit drop as
  select (public.criar_convite_interna('ea100000-0000-4000-8000-0000000000a1', 'ea100000-0000-4000-8000-00000000000a',
          'socio@reenvio.test', 'dono', null, 'ea100000-0000-4000-8000-0000000000a1') ->> 'convite_id')::uuid as id;
select pg_temp.esfriar();

select is((pg_temp.reenviar('ea100000-0000-4000-8000-0000000000a1', 'ea100000-0000-4000-8000-00000000000a',
           (select id from conv), 'dono') ->> 'convite_id')::uuid,
          (select id from conv),
  'convite pendente com o papel visto: reenvia o mesmo convite');
select pg_temp.esfriar();

-- Outra sessão reenviou o convite como professor.
update public.convites_equipe set papel = 'professor' where id = (select id from conv);
select is(pg_temp.hint_de(format($$select pg_temp.reenviar('ea100000-0000-4000-8000-0000000000a1',
            'ea100000-0000-4000-8000-00000000000a', %L, 'dono')$$, (select id from conv))),
          'convite_mudou', 'papel mudou: tela antiga não volta o convite a dono');
select is((select papel from public.convites_equipe where id = (select id from conv)), 'professor',
  'o papel do convite não muda');

-- Outra sessão cancelou o convite.
update public.convites_equipe set status = 'cancelado', encerrado_em = now() where id = (select id from conv);
select is(pg_temp.hint_de(format($$select pg_temp.reenviar('ea100000-0000-4000-8000-0000000000a1',
            'ea100000-0000-4000-8000-00000000000a', %L, 'professor')$$, (select id from conv))),
          'convite_mudou', 'convite cancelado: o reenvio não cria outro');
select is((select count(*)::int from public.convites_equipe
           where email = 'socio@reenvio.test' and status = 'pendente'), 0,
  'nenhum convite pendente novo');

-- Convite de outra academia, pelo id.
create temp table conv_b on commit drop as
  select (public.criar_convite_interna('ea100000-0000-4000-8000-0000000000b1', 'ea100000-0000-4000-8000-00000000000b',
          'outro@reenvio.test', 'admin', null, 'ea100000-0000-4000-8000-0000000000b1') ->> 'convite_id')::uuid as id;
select pg_temp.esfriar();
select is(pg_temp.hint_de(format($$select pg_temp.reenviar('ea100000-0000-4000-8000-0000000000a1',
            'ea100000-0000-4000-8000-00000000000a', %L, 'admin')$$, (select id from conv_b))),
          'convite_mudou', 'convite de outra academia não é reenviado');
select is((select convidado_por from public.convites_equipe where id = (select id from conv_b)),
          'ea100000-0000-4000-8000-0000000000b1'::uuid, 'o convite de B não muda');

select is(pg_temp.hint_de(format($$select pg_temp.reenviar('ea100000-0000-4000-8000-0000000000a3',
            'ea100000-0000-4000-8000-00000000000a', %L, 'professor')$$, (select id from conv))),
          'sem_permissao', 'professor não reenvia');

select * from finish();
rollback;
