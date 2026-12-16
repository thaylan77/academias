-- Aceite conferido pelo papel que a tela mostrou (rodada 65 da revisão do
-- PR #103). O reenvio de um convite pendente mantém o id e pode trocar o
-- papel: sem esta conferência, quem abriu /painel/convites vendo
-- "professor" podia aceitar depois de outro dono ter reenviado o convite
-- como dono, e virar dono sem saber.
--
-- aceitar_convite(convite_id, papel_esperado): faz as mesmas travas e
-- conferências do aceite (convite_do_login_travado), confere o papel e
-- segue pelo aceite de sempre. A versão de um argumento continua, para o
-- front publicado antes desta migration não parar de aceitar.

create or replace function public.aceitar_convite(p_convite_id uuid, p_papel_esperado text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_conv public.convites_equipe;
begin
  -- E-mail, senha, convite deste login e travas (vínculo, academia, convite,
  -- conta e sessão), na ordem do aceite. As travas ficam até o fim: um
  -- reenvio concorrente espera este aceite, ou o aceite vê o papel novo.
  v_conv := public.convite_do_login_travado(p_convite_id, true);
  if v_conv.papel is distinct from p_papel_esperado then
    raise exception 'Este convite mudou de papel desde que a lista foi aberta. Confira e aceite de novo.'
      using hint = 'convite_mudou';
  end if;
  return public.aceitar_convite(p_convite_id);
end
$$;

revoke execute on function public.aceitar_convite(uuid, text) from public, anon;
grant execute on function public.aceitar_convite(uuid, text) to authenticated;
