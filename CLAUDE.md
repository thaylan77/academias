@AGENTS.md

## Específico do Claude Code

- Plano de schema precisa da aprovação do dono do projeto **antes** de
  escrever a migration só quando houver:
  1. perda ou alteração irreversível de dados existentes (drop, migração que
     reescreve dados);
  2. mudança em RLS, papéis ou vínculo de login;
  3. fluxo de dinheiro (cobrança, baixa, gateway).
  Nos demais casos, o plano vai na descrição do PR e a revisão do Codex
  basta. Na dúvida sobre em qual caso cai, pergunte.
- Para entregar uma issue, use `/entregar <número>`. Antes de abrir o PR,
  confira o checklist do AGENTS.md.

## Plugins e skills

- Plugin ou skill de terceiros entra com versão fixa: cópia em
  `.claude/skills/` (com `ORIGEM.md`) ou marketplace com `ref` num sha em
  `.claude/settings.json`. Nunca um marketplace que segue `main`. Trocar a
  versão é um PR com revisão do Codex.
- Marketplace fixado por sha exige **Claude Code v2.1.324 ou mais novo**
  (`claude --version`). Versão anterior não carrega o plugin nem o hook dele:
  atualize antes de trabalhar no projeto.
- O plugin **superpowers** (fixado na v7.0.2) está habilitado. Use as skills
  dele como método de trabalho (brainstorming, TDD, depuração sistemática,
  verificação antes de concluir), mas **este arquivo, o AGENTS.md e o
  `/entregar` vencem** qualquer skill do plugin em conflito. Em especial:
  - `using-git-worktrees`: não crie worktree nem branch fora do padrão. O
    Claude trabalha só em `../honorteam-claude`, numa branch
    `claude/<número-da-issue>`.
  - `finishing-a-development-branch`: nada de merge local nem push direto
    em `main`. Branch termina em PR, e o merge segue "Revisão e merge" do
    AGENTS.md (squash, depois da linha `APROVADO:` do Codex).
  - `requesting-code-review` / `receiving-code-review`: a revisão externa
    roda por `scripts/revisao-externa.sh`, e a decisão é só do Codex.
    Revisão por subagente pode ajudar, mas não substitui nem aprova.
  - `writing-plans` / `brainstorming`: plano de schema segue as regras de
    aprovação prévia acima e vai na descrição do PR; não commite plano ou
    rascunho do plugin no repositório sem pedido.
