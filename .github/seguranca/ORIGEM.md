# Revisão de segurança do Claude

Origem: [anthropics/claude-code-security-review](https://github.com/anthropics/claude-code-security-review),
commit `0c6a49f1fa56a1d472575da86a94dbc1edb78eda` (licença MIT, abaixo).

- `.claude/commands/security-review.md`: cópia do comando desse commit. Única
  alteração local: o bloco "Project-specific categories", que inclui
  `categorias-do-projeto.txt`.
- `.github/workflows/seguranca.yml`: a Action desse commit, fixada pelo sha.
- `categorias-do-projeto.txt`: as categorias do projeto (multi-tenant, RLS,
  `security definer`, `service_role`, convite, dinheiro, LGPD), usadas pelo
  comando e pela Action (`custom-security-scan-instructions`).

A Action é só informativa: comenta no PR, mas não é check exigido nem
substitui a revisão do Codex. Roda só em PR aberto pelo dono do repositório
a partir de branch do próprio repositório (o README da Action avisa que ela
não é protegida contra prompt injection) e pula enquanto o segredo
`CLAUDE_API_KEY` não existir. Trocar a versão = PR com revisão do Codex.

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
