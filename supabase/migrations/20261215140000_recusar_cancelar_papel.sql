-- Recusa e cancelamento conferidos pelo papel que a tela mostrou (rodada 66
-- da revisão do PR #103). O reenvio mantém o id e pode trocar o papel: sem
-- esta conferência, recusar um convite de professor ou cancelar um de
-- recepção encerrava o convite já reenviado com outro papel, que ninguém
-- tinha visto.
--
-- As versões de dois argumentos fazem as travas da versão de sempre,
-- conferem o papel e seguem por ela. As de um argumento continuam, para o
-- front publicado antes desta migration.

create or replace function public.recusar_convite(p_convite_id uuid, p_papel_esperado text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_conv public.convites_equipe;
begin
  -- E-mail, convite deste login e travas, na ordem da recusa.
  v_conv := public.convite_do_login_travado(p_convite_id, false);
  if v_conv.papel is distinct from p_papel_esperado then
    raise exception 'Este convite mudou de papel desde que a lista foi aberta. Confira antes de responder.'
      using hint = 'convite_mudou';
  end if;
  perform public.recusar_convite(p_convite_id);
end
$$;

revoke execute on function public.recusar_convite(uuid, text) from public, anon;
grant execute on function public.recusar_convite(uuid, text) to authenticated;

create or replace function public.cancelar_convite(p_convite_id uuid, p_papel_esperado text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_academia uuid;
  v_conv     public.convites_equipe;
begin
  perform public.convite_exige_read_committed();

  -- Como em cancelar_convite: inexistente ou de academia que quem chama não
  -- gere dá o mesmo código, sem travar nada.
  select c.academia_id into v_academia from public.convites_equipe c where c.id = p_convite_id;
  if v_academia is null or public.convite_papel_ativo_sessao(v_academia) is null then
    raise exception 'Convite não encontrado.' using hint = 'convite_invalido';
  end if;

  -- As travas de cancelar_convite, na mesma ordem (academia, convite).
  perform 1 from public.academias a where a.id = v_academia for no key update;
  select c.* into v_conv from public.convites_equipe c where c.id = p_convite_id for update;
  if v_conv.status = 'pendente' and v_conv.papel is distinct from p_papel_esperado then
    raise exception 'Este convite mudou de papel desde que a lista foi aberta. Confira antes de cancelar.'
      using hint = 'convite_mudou';
  end if;
  -- Sessão, papel de quem cancela, status e assinatura: a versão de sempre.
  perform public.cancelar_convite(p_convite_id);
end
$$;

revoke execute on function public.cancelar_convite(uuid, text) from public, anon;
grant execute on function public.cancelar_convite(uuid, text) to authenticated;
