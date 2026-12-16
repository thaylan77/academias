-- Convites pendentes da academia para a tela Equipe (issue #102).
--
-- A tela lia convites_equipe pelo PostgREST com o campo computado
-- convite_de_quem_pode. Essa função não é executável por authenticated (de
-- propósito: recebe uma linha montada por quem chama e diria se um usuário
-- qualquer é dono ativo de uma academia qualquer), então a consulta falhava
-- por permissão assim que havia um convite pendente, e a seção inteira não
-- carregava. Esta RPC confere o papel antes e calcula o campo no servidor.
--
-- Devolve também os vencidos ainda com status pendente: a tela os mostra em
-- "Fora da equipe", com "Convidar de novo".

create function public.convites_pendentes_da_academia(p_academia_id uuid)
returns table (
  id           uuid,
  email        text,
  papel        text,
  expira_em    timestamptz,
  de_quem_pode boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.tem_papel(p_academia_id, array['dono', 'admin']) then
    raise exception 'Só o dono ou um admin vê os convites da academia.'
      using hint = 'sem_permissao';
  end if;

  return query
  select c.id, c.email, c.papel, c.expira_em, public.convite_de_quem_pode(c)
  from public.convites_equipe c
  where c.academia_id = p_academia_id
    and c.status = 'pendente'
  order by c.created_at, c.id;
end
$$;

revoke execute on function public.convites_pendentes_da_academia(uuid) from public, anon;
grant execute on function public.convites_pendentes_da_academia(uuid) to authenticated;
