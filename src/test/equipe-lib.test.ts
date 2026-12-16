import { describe, it, expect } from "vitest";
import {
  ConvitePendente,
  conviteValido,
  hintDaFuncao,
  mensagemDoHint,
  papeisQueAtribui,
  podeAgirSobre,
  podeGerirEquipe,
  prazoDoConvite,
} from "../lib/equipe";
import { validarSenha } from "../lib/convites";

const AGORA = new Date("2026-12-02T12:00:00Z");
const convite = (extra: Partial<ConvitePendente> = {}): ConvitePendente => ({
  id: "c1", email: "ana@x.test", papel: "professor", expira_em: "2026-12-08T12:00:00Z", de_quem_pode: true, ...extra,
});

describe("equipe: permissões da tela", () => {
  it("só dono e admin, com a assinatura em dia, alteram a equipe", () => {
    expect(podeGerirEquipe("dono", true)).toBe(true);
    expect(podeGerirEquipe("admin", true)).toBe(true);
    expect(podeGerirEquipe("professor", true)).toBe(false);
    expect(podeGerirEquipe("recepcao", true)).toBe(false);
    expect(podeGerirEquipe("dono", false)).toBe(false);
  });

  it("o dono atribui todos os papéis; o admin, até admin (C1)", () => {
    expect(papeisQueAtribui("dono")).toEqual(["dono", "admin", "professor", "recepcao"]);
    expect(papeisQueAtribui("admin")).toEqual(["admin", "professor", "recepcao"]);
    expect(papeisQueAtribui("professor")).toEqual([]);
  });

  it("o admin não age sobre dono, e ninguém age sobre o totem por aqui", () => {
    expect(podeAgirSobre("admin", "dono")).toBe(false);
    expect(podeAgirSobre("admin", "professor")).toBe(true);
    expect(podeAgirSobre("dono", "dono")).toBe(true);
    expect(podeAgirSobre("dono", "totem")).toBe(false);
  });
});

describe("equipe: convites pendentes", () => {
  it("vale no prazo e de quem ainda pode convidar", () => {
    expect(conviteValido(convite(), AGORA)).toBe(true);
    expect(conviteValido(convite({ expira_em: "2026-12-02T11:59:59Z" }), AGORA)).toBe(false);
    expect(conviteValido(convite({ de_quem_pode: false }), AGORA)).toBe(false);
  });

  it("descreve o prazo em dias", () => {
    expect(prazoDoConvite("2026-12-08T12:00:00Z", AGORA)).toBe("vence em 6 dias");
    expect(prazoDoConvite("2026-12-03T18:00:00Z", AGORA)).toBe("vence amanhã");
    expect(prazoDoConvite("2026-12-03T06:00:00Z", AGORA)).toBe("vence em menos de um dia");
  });
});

describe("equipe: mensagens por hint", () => {
  it("cada código tem a sua mensagem; desconhecido cai na genérica", () => {
    expect(mensagemDoHint("convite_reenvio_cedo")).toMatch(/Espere um minuto/);
    expect(mensagemDoHint("limite_convites")).toMatch(/Limite de convites/);
    expect(mensagemDoHint("ja_membro")).toMatch(/já faz parte da equipe/);
    expect(mensagemDoHint("ultimo_dono")).toMatch(/pelo menos um dono ativo/);
    expect(mensagemDoHint("academia_suspensa")).toMatch(/suspensa/);
    expect(mensagemDoHint("sem_sessao")).toMatch(/sessão terminou/);
    expect(mensagemDoHint("erro_interno")).toMatch(/Não foi possível concluir/);
    expect(mensagemDoHint(null)).toMatch(/Não foi possível concluir/);
  });

  it("lê o código do corpo da resposta da Edge Function", async () => {
    const erro = { context: new Response(JSON.stringify({ erro: "limite_convites" }), { status: 429 }) };
    expect(await hintDaFuncao(erro)).toBe("limite_convites");
    expect(await hintDaFuncao({ context: new Response("não é json", { status: 500 }) })).toBeNull();
    expect(await hintDaFuncao(new Error("rede"))).toBeNull();
  });
});

describe("convites: senha", () => {
  it("segue a regra do banco (8 caracteres, até 72 bytes) e confere a repetição", () => {
    expect(validarSenha("curta", "curta")).toMatch(/pelo menos 8/);
    expect(validarSenha("a".repeat(72), "a".repeat(72))).toBeNull();
    // 37 "ç" são 74 bytes em UTF-8, embora sejam só 37 caracteres.
    expect(validarSenha("ç".repeat(37), "ç".repeat(37))).toMatch(/tamanho máximo/);
    expect(validarSenha("senha-boa-1", "senha-boa-2")).toMatch(/não são iguais/);
    expect(validarSenha("senha-boa-1", "senha-boa-1")).toBeNull();
  });
});
