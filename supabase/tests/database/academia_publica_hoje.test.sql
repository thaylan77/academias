-- Issue #98: academia_publica devolve a data de hoje da academia ('hoje') e
-- a data limite da maioridade ('data_limite_maioridade'), com o mesmo
-- critério da matricula_online. Duas academias em fusos com 25 horas de
-- diferença (Kiritimati, UTC+14, e Pago Pago, UTC-11) têm sempre datas
-- diferentes: a resposta segue o fuso de cada uma, não o do servidor.
begin;
create extension if not exists pgtap with schema extensions;
select plan(15);

insert into public.academias (id, nome, slug, status, fuso, matricula_online_aberta) values
  ('fe980000-0000-4000-8000-00000000000a', 'Hoje Leste', 'hoje-leste', 'ativa', 'Pacific/Kiritimati', true),
  ('fe980000-0000-4000-8000-00000000000b', 'Hoje Oeste', 'hoje-oeste', 'ativa', 'Pacific/Pago_Pago', true);

-- Fuso inválido gravado antes do gatilho (legado): o gatilho é desligado só
-- para montar esse cenário.
alter table public.academias disable trigger academias_fuso_valido;
insert into public.academias (id, nome, slug, status, fuso, matricula_online_aberta) values
  ('fe980000-0000-4000-8000-00000000000c', 'Hoje Legado', 'hoje-legado', 'ativa', 'Fuso/Inexistente', true);
alter table public.academias enable trigger academias_fuso_valido;

-- Gravações novas: fuso inválido é recusado; válido passa.
select throws_like(
  $$insert into public.academias (nome, slug, status, fuso) values ('Fuso Ruim', 'fuso-ruim', 'ativa', 'America/Nao_Existe')$$,
  'Fuso horário inválido%',
  'academia nova com fuso inválido é recusada'
);
select throws_like(
  $$update public.academias set fuso = 'Hora/Errada' where slug = 'hoje-leste'$$,
  'Fuso horário inválido%',
  'trocar para fuso inválido é recusado'
);
select lives_ok(
  $$update public.academias set fuso = 'Pacific/Kiritimati' where slug = 'hoje-leste'$$,
  'trocar para fuso válido passa'
);

set local role anon;

select is(
  (public.academia_publica('hoje-leste') ->> 'hoje')::date,
  (now() at time zone 'Pacific/Kiritimati')::date,
  'hoje é a data civil no fuso da academia (leste)'
);
select is(
  (public.academia_publica('hoje-oeste') ->> 'hoje')::date,
  (now() at time zone 'Pacific/Pago_Pago')::date,
  'hoje é a data civil no fuso da academia (oeste)'
);
select isnt(
  public.academia_publica('hoje-leste') ->> 'hoje',
  public.academia_publica('hoje-oeste') ->> 'hoje',
  'academias em fusos distantes têm hoje diferente'
);
select is(
  (public.academia_publica('hoje-leste') ->> 'data_limite_maioridade')::date,
  ((now() at time zone 'Pacific/Kiritimati')::date - interval '18 years')::date,
  'data_limite_maioridade é hoje da academia menos 18 anos'
);

-- O mesmo critério da matricula_online: nascido na data limite é maior (não
-- precisa de responsável); um dia depois é menor.
select lives_ok(
  format(
    $$select public.matricula_online('hoje-leste', jsonb_build_object(
        'nome', 'Fez 18 hoje', 'aceite_termo', true, 'data_nascimento', %L))$$,
    public.academia_publica('hoje-leste') ->> 'data_limite_maioridade'),
  'nascido na data limite entra sem responsável'
);
select throws_like(
  format(
    $$select public.matricula_online('hoje-leste', jsonb_build_object(
        'nome', 'Faz 18 amanhã', 'aceite_termo', true, 'data_nascimento', %L))$$,
    ((public.academia_publica('hoje-leste') ->> 'data_limite_maioridade')::date + 1)::text),
  'Menores de idade precisam de responsável%',
  'nascido um dia depois da data limite precisa de responsável'
);
select lives_ok(
  format(
    $$select public.matricula_online('hoje-oeste', jsonb_build_object(
        'nome', 'Fez 18 hoje no oeste', 'aceite_termo', true, 'data_nascimento', %L))$$,
    public.academia_publica('hoje-oeste') ->> 'data_limite_maioridade'),
  'no outro fuso, a data limite dele também entra sem responsável'
);

-- Fuso inválido legado não derruba a resposta: só os campos de data vêm null.
select is(
  public.academia_publica('hoje-legado') ->> 'nome',
  'Hoje Legado',
  'fuso inválido legado: o catálogo continua saindo'
);
select is(
  public.academia_publica('hoje-legado') ->> 'hoje',
  null,
  'fuso inválido legado: hoje vem null'
);
select is(
  public.academia_publica('hoje-legado') ->> 'data_limite_maioridade',
  null,
  'fuso inválido legado: data_limite_maioridade vem null'
);

-- O resto da resposta continua igual e a RPC segue aberta para anon.
select is(
  public.academia_publica('hoje-leste') ->> 'nome',
  'Hoje Leste',
  'resposta mantém os campos anteriores'
);
select is(
  public.academia_publica('nao-existe'),
  null,
  'slug inexistente continua devolvendo null'
);

reset role;
select * from finish();
rollback;
