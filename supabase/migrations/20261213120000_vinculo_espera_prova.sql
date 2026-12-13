-- vinculo_espera_prova: o login tem vínculo de equipe ativo, aceito por
-- convite (vale_a_partir), que só não vale porque a senha atual não é a
-- comprovada (troca pelo "esqueci a senha" do Auth, fora da concluir-senha).
-- A tela /painel/convites consulta para oferecer a senha nova mesmo sem
-- convite pendente: refazer a prova devolve o acesso. Só leitura do próprio
-- login; não muda RLS nem papéis.
create function public.vinculo_espera_prova()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
           select 1 from public.membros_academia m
            where m.user_id = auth.uid()
              and m.ativo
              and m.papel in ('dono', 'admin', 'professor', 'recepcao')
              and m.vale_a_partir is not null)
     and not exists (
           select 1 from auth.users u
            where u.id = auth.uid()
              and u.raw_app_meta_data ->> 'senha_comprovada' = md5(coalesce(u.encrypted_password, '')))
$$;

revoke execute on function public.vinculo_espera_prova() from public, anon;
grant execute on function public.vinculo_espera_prova() to authenticated;
