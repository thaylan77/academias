-- meus_convites devolve se a assinatura da academia está em dia (issue #102).
--
-- aceitar_convite e recusar_convite recusam convite de academia suspensa
-- (hint academia_suspensa). Sem esse dado na lista, a tela /painel/convites
-- oferecia os dois botões e a recusa só aparecia depois do clique. O filtro
-- da lista não muda: o convite continua aparecendo, com academia_ativa false,
-- para o convidado saber que ele existe e esperar a academia voltar.
--
-- A troca do tipo de retorno exige drop e create; os grants voltam iguais.

drop function public.meus_convites();

create function public.meus_convites()
returns table (
  convite_id     uuid,
  academia_id    uuid,
  academia_nome  text,
  papel          text,
  expira_em      timestamptz,
  academia_ativa boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select c.id, c.academia_id, a.nome, c.papel, c.expira_em, public.academia_ativa(c.academia_id)
  from public.convites_equipe c
  join public.academias a on a.id = c.academia_id
  where c.email = public.convite_email_do_login()
    and public.sessao_valida(auth.uid(), public.jwt_sessao())  -- sessão revogada não lista
    and c.status = 'pendente'
    and c.expira_em > now()
    and public.convite_de_quem_pode(c)
    and not exists (
      select 1 from public.membros_academia m
      where m.academia_id = c.academia_id
        and m.user_id = auth.uid()
        and (m.papel = 'totem' or (m.ativo and m.papel <> 'aluno' and m.verificado))
    )
  order by c.created_at
$$;

revoke execute on function public.meus_convites() from public, anon;
grant execute on function public.meus_convites() to authenticated;
