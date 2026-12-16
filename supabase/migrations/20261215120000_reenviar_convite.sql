-- Reenvio de um convite pendente conferido pelo id e pelo papel que a tela
-- mostrava (rodada 64 da revisão do PR #103). Sem isso, uma tela antiga
-- reenviava pelo e-mail e pelo papel da lista: se outro dono tivesse
-- cancelado o convite de dono, ou o reenviado como professor, o reenvio
-- recriava o convite de dono ou voltava o papel dele sem ninguém perceber.
--
-- reenviar_convite_interna trava a academia e o convite (na ordem de
-- criar_convite_interna), confere que o convite ainda é desta academia,
-- está pendente e tem o papel esperado, e só então chama
-- criar_convite_interna com o e-mail do próprio convite. As travas ficam até
-- o fim da transação: nenhum cancelamento ou reenvio concorrente passa no
-- meio. Convite novo continua por criar_convite_interna.

create or replace function public.reenviar_convite_interna(
  p_user_id        uuid,
  p_academia_id    uuid,
  p_convite_id     uuid,
  p_papel_esperado text,
  p_iat            bigint default null,
  p_sessao         uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_convite public.convites_equipe;
begin
  perform public.convite_exige_read_committed();

  -- Antes de travar: quem não é dono nem admin da academia sai aqui (como
  -- em criar_convite_interna).
  if public.convite_papel_ativo_iat(p_user_id, p_academia_id, p_iat, p_sessao) is null then
    raise exception 'Só o dono ou um admin da academia convida para a equipe.'
      using hint = 'sem_permissao';
  end if;

  perform 1 from public.academias a where a.id = p_academia_id for no key update;
  select c.* into v_convite
  from public.convites_equipe c
  where c.id = p_convite_id
    and c.academia_id = p_academia_id
  for update;

  if v_convite.id is null
     or v_convite.status <> 'pendente'
     or v_convite.papel is distinct from p_papel_esperado then
    raise exception 'Este convite mudou desde que a lista foi aberta (foi cancelado, aceito, recusado ou reenviado com outro papel).'
      using hint = 'convite_mudou';
  end if;

  -- O resto (papel de quem reenvia, assinatura, limites, reserva do envio)
  -- é o mesmo da criação, sob as mesmas travas.
  return public.criar_convite_interna(p_user_id, p_academia_id, v_convite.email,
                                      p_papel_esperado, p_iat, p_sessao);
end
$$;

revoke execute on function public.reenviar_convite_interna(uuid, uuid, uuid, text, bigint, uuid) from public, anon, authenticated;
grant execute on function public.reenviar_convite_interna(uuid, uuid, uuid, text, bigint, uuid) to service_role;
