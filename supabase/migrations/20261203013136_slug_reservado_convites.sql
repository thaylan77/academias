-- Slug reservado `convites` (issue #102).
--
-- O painel abre cada academia em /painel/{slug}, e o convite da equipe leva
-- o convidado para /painel/convites (redirectTo da Edge Function
-- convidar-membro). Uma academia com o slug `convites` teria o painel
-- engolido por essa tela. A reserva segue o desenho da migration
-- 20261019000728_slug_reservado: o mesmo check nomeado, que vale para
-- criar_academia (que já traduz a recusa para hint = slug_reservado) e para
-- a troca de slug pelo billing.

-- 1. Nenhuma academia existente pode estar usando o slug. Se houver, a
--    migration para com a lista: o slug só muda pelo billing.
do $$
declare
  v_lista text;
begin
  select string_agg(format('%s (%s)', slug, id), ', ' order by slug)
    into v_lista
    from public.academias
   where slug = 'convites';
  if v_lista is not null then
    raise exception 'Há academias com slug reservado: %', v_lista
      using hint = 'slug_reservado',
            detail = 'Troque o slug dessas academias pelo billing (service_role) e rode a migration de novo.';
  end if;
end
$$;

-- 2. Troca o check mantendo o nome, que criar_academia usa para devolver
--    slug_reservado. O add constraint confere todas as linhas sob trava
--    exclusiva da tabela, então uma academia criada depois do passo 1
--    também é conferida.
alter table public.academias
  drop constraint academias_slug_nao_reservado;

alter table public.academias
  add constraint academias_slug_nao_reservado
  check (slug not in ('painel', 'portal', 'api', 'admin', 'entrar', 'assets', 'convites'));
