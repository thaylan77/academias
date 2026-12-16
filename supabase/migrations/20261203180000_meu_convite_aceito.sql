-- O convite foi aceito por este login? (issue #102)
--
-- Na tela /painel/convites, uma falha de transporte no aceite não diz se a
-- RPC chegou ao banco. A tela repete o aceite: aceitar_convite trava o
-- convite e o vínculo, então a repetição espera uma tentativa ainda em
-- andamento e, se ela gravou, recusa com convite_invalido ou ja_membro. Só
-- então esta função diz se aquele convite (pelo id) foi aceito por quem
-- chama. O vínculo não serve de prova: um vínculo reativado pela equipe
-- teria os mesmos campos de um aceite.
--
-- Só leitura, e só do que o próprio login aceitou: não revela convite de
-- outra pessoa nem o de quem ainda não respondeu.

create function public.meu_convite_aceito(p_convite_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.convites_equipe c
    where c.id = p_convite_id
      and c.status = 'aceito'
      and c.aceito_por = auth.uid()
  )
$$;

revoke execute on function public.meu_convite_aceito(uuid) from public, anon;
grant execute on function public.meu_convite_aceito(uuid) to authenticated;
