# Revisão de segurança do Claude

Origem: [anthropics/claude-code-security-review](https://github.com/anthropics/claude-code-security-review),
commit `0c6a49f1fa56a1d472575da86a94dbc1edb78eda` (licença MIT, abaixo).

- `.claude/commands/security-review.md`: cópia do comando desse commit, com
  estas alterações locais: compara com `origin/main` (e não `origin/HEAD`);
  inclui `categorias-do-projeto.txt` lido do `origin/main` (por `git diff` contra a árvore vazia, e não `git show origin/main:caminho`, que o Git Bash do Windows converte em lista de caminhos e quebra); manda ler os
  arquivos novos não rastreados; pede o relatório em português; e acrescenta
  "PROJECT OVERRIDES" ao filtro de falsos positivos (isolamento entre
  academias, regras do projeto que não são "hardening", `.claude/` e
  `AGENTS.md` como código, corridas que quebram invariantes), repassado
  também aos sub-agentes de filtragem. O comando é para as branches do
  próprio projeto: o `allowed-tools` (`git diff` etc.) não é fronteira de
  segurança contra código de terceiros.
- `.github/workflows/seguranca.yml`: a Action desse commit, fixada pelo sha.
- `categorias-do-projeto.txt`: as categorias do projeto (multi-tenant, RLS,
  `security definer`, `service_role`, convite, dinheiro, LGPD), usadas pelo
  comando e pela Action (`custom-security-scan-instructions`).

A Action é só informativa: comenta no PR, mas não é check exigido nem
substitui a revisão do Codex. O README dela avisa que não é protegida contra
prompt injection, então ela roda só quando o PR foi aberto pelo dono do
repositório, vem de branch do próprio repositório e o evento (abertura ou
push) também foi do dono (`github.actor`). As categorias usadas são as do
`main` (o PR não reescreve as próprias regras). Sem o segredo
`CLAUDE_API_KEY`, o job registra um aviso e não revisa. Trocar a versão =
PR com revisão do Codex.

Risco que fica: a Action busca o diff pelo número do PR, não pelo sha do
evento, e o Claude Code dela roda com a chave da Anthropic e o token do
GitHub no ambiente. Um push de outra pessoa (só os apps instalados, como o
Jules, têm escrita além do dono) no meio da análise poderia chegar ao
processo. O workflow reduz a janela: o run do push novo cancela o anterior
(`concurrency`) e a análise só começa se o head do PR ainda é o do evento.
Fechar de vez exige outra integração (diff pelos shas do evento, chave
isolada das ferramentas do agente, comentário em etapa separada).

Cuidados:
- PR do dono que traz código ou texto de terceiros (cópia de dependência,
  cherry-pick de PR externo) ainda passa pela Action: revise esse conteúdo
  antes de abrir o PR.
- Se o repositório passar para uma organização do GitHub,
  `github.repository_owner` vira o nome da organização e a Action para de
  rodar: troque a condição por uma lista de logins.

## Licença

MIT License

Copyright (c) 2025 Anthropic

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
