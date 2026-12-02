-- Issue #98: a página pública de matrícula decidia a maioridade pela data do
-- navegador, e a matricula_online decide por hoje_academia. Com navegador e
-- academia em fusos diferentes, na virada do aniversário de 18 anos a página
-- pedia ou escondia o responsável errado.
--
-- academia_publica passa a devolver:
--   'hoje'                    a data civil de hoje no fuso da academia;
--   'data_limite_maioridade'  hoje - 18 anos, calculado aqui como a
--                             matricula_online calcula (v_nasc > v_hoje -
--                             interval '18 years' é menor): quem nasceu até
--                             essa data é maior de idade. A página compara a
--                             data de nascimento com ela, sem refazer a conta
--                             (29 de fevereiro incluído).
--
-- academias.fuso é texto livre e pode haver valor inválido já gravado. Para
-- ele, os dois campos novos vêm null (a página usa a data do navegador) e o
-- resto da resposta sai como antes: a conversão de fuso não pode derrubar a
-- página pública. E fuso inválido deixa de ser aceito em gravações novas.
--
-- O resto da resposta, a assinatura, o security definer, o search_path e os
-- grants (create or replace preserva os privilégios) não mudam.
create or replace function public.academia_publica(p_slug text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', a.id,
    'nome', a.nome,
    'logo_url', a.logo_url,
    'matricula_online_aberta', a.matricula_online_aberta and public.academia_ativa(a.id),
    'hoje', d.hoje,
    'data_limite_maioridade', (d.hoje - interval '18 years')::date,
    'modalidades', coalesce((
      select jsonb_agg(jsonb_build_object('id', m.id, 'nome', m.nome) order by m.nome)
      from public.modalidades m
      where m.academia_id = a.id and m.ativa), '[]'::jsonb),
    'turmas', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', t.id,
               'nome', t.nome,
               'modalidade_id', t.modalidade_id,
               'publico', t.publico,
               'horarios', coalesce((
                 select jsonb_agg(jsonb_build_object(
                          'dia_semana', h.dia_semana,
                          'inicio', h.hora_inicio,
                          'fim', h.hora_fim) order by h.dia_semana, h.hora_inicio)
                 from public.turma_horarios h
                 where h.turma_id = t.id), '[]'::jsonb)
             ) order by t.nome)
      from public.turmas t
      where t.academia_id = a.id and t.ativa), '[]'::jsonb),
    'planos', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', p.id,
               'nome', p.nome,
               'valor', p.valor,
               'periodicidade', p.periodicidade) order by p.valor)
      from public.planos p
      where p.academia_id = a.id and p.ativo), '[]'::jsonb)
  )
  from public.academias a
  -- Só converte quando o fuso existe: valor inválido legado dá null.
  cross join lateral (
    select case
             when exists (select 1 from pg_catalog.pg_timezone_names z where z.name = a.fuso)
             then public.hoje_academia(a.id)
           end as hoje
  ) d
  where a.slug = lower(trim(p_slug));
$$;

-- Fuso novo ou alterado precisa ser um nome do catálogo de fusos do Postgres
-- (America/Sao_Paulo, America/Manaus...). Os já gravados não são tocados.
create or replace function public.valida_fuso_academia()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not exists (select 1 from pg_catalog.pg_timezone_names z where z.name = new.fuso) then
    raise exception 'Fuso horário inválido: %', new.fuso
      using hint = 'fuso_invalido';
  end if;
  return new;
end;
$$;

create trigger academias_fuso_valido
  before insert or update of fuso on public.academias
  for each row execute function public.valida_fuso_academia();
