-- Reservas de envio do convite abandonadas antes da chamada ao Auth
-- (docs/specs/convite-membros.md, 4.4): assumir_envio_convite_interna e
-- liberar_reservas_abandonadas_interna.
begin;
create extension if not exists pgtap with schema extensions;
select plan(18);

insert into public.academias (id, nome, slug, status) values
  ('e7f00000-0000-4000-8000-00000000000a', 'Reservas', 'reservas-teste', 'ativa');
insert into public.convites_equipe (id, academia_id, email, papel, expira_em, status, encerrado_em) values
  ('e7f00000-0000-4000-8000-0000000002c1', 'e7f00000-0000-4000-8000-00000000000a', 'velha@reserva.test', 'professor', now() + interval '7 days', 'pendente', null),
  ('e7f00000-0000-4000-8000-0000000002c2', 'e7f00000-0000-4000-8000-00000000000a', 'nova@reserva.test', 'professor', now() + interval '7 days', 'pendente', null),
  ('e7f00000-0000-4000-8000-0000000002c3', 'e7f00000-0000-4000-8000-00000000000a', 'assumida@reserva.test', 'professor', now() + interval '7 days', 'pendente', null),
  ('e7f00000-0000-4000-8000-0000000002c4', 'e7f00000-0000-4000-8000-00000000000a', 'cancelada@reserva.test', 'professor', now() + interval '7 days', 'cancelado', now()),
  ('e7f00000-0000-4000-8000-0000000002c5', 'e7f00000-0000-4000-8000-00000000000a', 'vencida@reserva.test', 'professor', now() - interval '1 minute', 'pendente', null);
insert into public.convites_envios (id, email, convite_id, reservado_em, tentativa_em) values
  ('e7f00000-0000-4000-8000-000000000001', 'velha@reserva.test', 'e7f00000-0000-4000-8000-0000000002c1', now() - interval '5 minutes', null),
  ('e7f00000-0000-4000-8000-000000000002', 'nova@reserva.test', 'e7f00000-0000-4000-8000-0000000002c2', now(), null),
  ('e7f00000-0000-4000-8000-000000000003', 'assumida@reserva.test', 'e7f00000-0000-4000-8000-0000000002c3', now() - interval '5 minutes', now() - interval '4 minutes'),
  ('e7f00000-0000-4000-8000-000000000004', 'cancelada@reserva.test', 'e7f00000-0000-4000-8000-0000000002c4', now(), null),
  ('e7f00000-0000-4000-8000-000000000005', 'vencida@reserva.test', 'e7f00000-0000-4000-8000-0000000002c5', now(), null),
  ('e7f00000-0000-4000-8000-000000000006', 'sem-convite@reserva.test', null, now(), null);

select ok(not has_function_privilege('authenticated', 'public.assumir_envio_convite_interna(uuid)', 'EXECUTE')
          and not has_function_privilege('authenticated', 'public.liberar_reservas_abandonadas_interna(interval)', 'EXECUTE')
          and has_function_privilege('service_role', 'public.assumir_envio_convite_interna(uuid)', 'EXECUTE'),
  'só service_role assume e libera reservas');
select is((select count(*)::int from cron.job where jobname = 'liberar-reservas-convite-abandonadas'), 1,
  'a liberação das reservas abandonadas está agendada no pg_cron');

set local role service_role;
select is(public.liberar_reservas_abandonadas_interna(), 1, 'libera só a reserva velha que nenhum worker assumiu');
reset role;
select is((select string_agg(email || '=' || (liberado_em is not null)::text, ',' order by email)
             from public.convites_envios where email in ('velha@reserva.test', 'nova@reserva.test', 'assumida@reserva.test')),
  'assumida@reserva.test=false,nova@reserva.test=false,velha@reserva.test=true',
  'a reserva recente e a assumida (o e-mail pode ter saído) ficam');

set local role service_role;
select is(public.assumir_envio_convite_interna('e7f00000-0000-4000-8000-000000000001'), false,
  'o worker atrasado não assume a reserva já liberada (e não envia)');
select is(public.assumir_envio_convite_interna('e7f00000-0000-4000-8000-000000000002'), true,
  'o worker assume a reserva em aberto de convite pendente antes de chamar o Auth');
select is(public.assumir_envio_convite_interna('e7f00000-0000-4000-8000-000000000002'), false,
  'a mesma reserva não é assumida duas vezes');
select is(public.assumir_envio_convite_interna('e7f00000-0000-4000-8000-000000000004')::text || '/'
          || public.assumir_envio_convite_interna('e7f00000-0000-4000-8000-000000000005')::text || '/'
          || public.assumir_envio_convite_interna('e7f00000-0000-4000-8000-000000000006')::text,
  'false/false/false', 'convite cancelado, vencido ou apagado com a academia: o worker não envia');
reset role;
select is((select string_agg((liberado_em is not null and tentativa_em is null)::text, ',' order by email)
             from public.convites_envios
            where email in ('cancelada@reserva.test', 'vencida@reserva.test', 'sem-convite@reserva.test')),
  'true,true,true', 'essas reservas são liberadas, sem tentativa (nenhum e-mail saiu)');
update public.convites_envios set reservado_em = now() - interval '5 minutes'
 where id = 'e7f00000-0000-4000-8000-000000000002';
set local role service_role;
select is(public.liberar_reservas_abandonadas_interna(), 0,
  'reserva assumida não é liberada, mesmo velha: o e-mail pode ter saído');
select throws_ok($$select public.liberar_reservas_abandonadas_interna(interval '10 seconds')$$, 'P0001', null,
  'idade mínima de 1 minuto');
reset role;
select is((select status from public.convites_equipe where id = 'e7f00000-0000-4000-8000-0000000002c4'), 'cancelado',
  'assumir não mexe no convite');

-- conferir_envio_convite_interna: a conferência antes de qualquer chamada ao
-- Auth libera a reserva de convite sem validade e não assume a válida.
insert into public.convites_equipe (id, academia_id, email, papel, expira_em, status, encerrado_em) values
  ('e7f00000-0000-4000-8000-0000000002c6', 'e7f00000-0000-4000-8000-00000000000a', 'confere-cancelada@reserva.test', 'professor', now() + interval '7 days', 'cancelado', now()),
  ('e7f00000-0000-4000-8000-0000000002c7', 'e7f00000-0000-4000-8000-00000000000a', 'confere-valida@reserva.test', 'professor', now() + interval '7 days', 'pendente', null);
insert into public.convites_envios (id, email, convite_id, reservado_em) values
  ('e7f00000-0000-4000-8000-000000000007', 'confere-cancelada@reserva.test', 'e7f00000-0000-4000-8000-0000000002c6', now()),
  ('e7f00000-0000-4000-8000-000000000008', 'confere-valida@reserva.test', 'e7f00000-0000-4000-8000-0000000002c7', now());
set local role service_role;
select is(public.conferir_envio_convite_interna('e7f00000-0000-4000-8000-000000000007')::text || '/'
          || public.conferir_envio_convite_interna('e7f00000-0000-4000-8000-000000000008')::text,
  'false/true', 'a conferência recusa o convite cancelado e aceita o válido');
reset role;
select is((select string_agg(email || '=' || (liberado_em is not null)::text || '/' || (tentativa_em is not null)::text, ',' order by email)
             from public.convites_envios where email like 'confere-%'),
  'confere-cancelada@reserva.test=true/false,confere-valida@reserva.test=false/false',
  'a reserva do cancelado é liberada; a do válido fica em aberto, sem ser assumida');

-- Academia suspensa (C6): o worker não toca no Auth, nem quando a suspensão
-- vem entre a conferência e a tomada da reserva.
insert into public.academias (id, nome, slug, status) values
  ('e7f00000-0000-4000-8000-00000000000b', 'Reservas suspensa', 'reservas-suspensa', 'suspensa'),
  ('e7f00000-0000-4000-8000-00000000000c', 'Reservas suspende depois', 'reservas-suspende-depois', 'ativa');
insert into public.convites_equipe (id, academia_id, email, papel, expira_em, status) values
  ('e7f00000-0000-4000-8000-0000000002c8', 'e7f00000-0000-4000-8000-00000000000b', 'suspensa@reserva.test', 'professor', now() + interval '7 days', 'pendente'),
  ('e7f00000-0000-4000-8000-0000000002c9', 'e7f00000-0000-4000-8000-00000000000c', 'suspende-depois@reserva.test', 'professor', now() + interval '7 days', 'pendente');
insert into public.convites_envios (id, email, convite_id, reservado_em) values
  ('e7f00000-0000-4000-8000-000000000009', 'suspensa@reserva.test', 'e7f00000-0000-4000-8000-0000000002c8', now()),
  ('e7f00000-0000-4000-8000-000000000010', 'suspende-depois@reserva.test', 'e7f00000-0000-4000-8000-0000000002c9', now());
set local role service_role;
select is(public.conferir_envio_convite_interna('e7f00000-0000-4000-8000-000000000009'), false,
  'academia suspensa: a conferência recusa e libera a reserva');
select is(public.conferir_envio_convite_interna('e7f00000-0000-4000-8000-000000000010'), true,
  'academia ativa na conferência');
reset role;
update public.academias set status = 'suspensa' where id = 'e7f00000-0000-4000-8000-00000000000c';
set local role service_role;
select is(public.assumir_envio_convite_interna('e7f00000-0000-4000-8000-000000000010'), false,
  'suspensa entre a conferência e a tomada: o worker não assume a reserva');
reset role;
select is((select string_agg((liberado_em is not null)::text || '/' || (tentativa_em is not null)::text, ',' order by email)
             from public.convites_envios where email in ('suspensa@reserva.test', 'suspende-depois@reserva.test')),
  'true/false,true/false', 'as duas reservas ficam liberadas, sem tentativa');

select * from finish();
rollback;
