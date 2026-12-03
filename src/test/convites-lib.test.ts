// renovarSessao: o refresh sem erro não basta; a sessão só conta como renovada
// quando o banco já mostra as academias dos vínculos (o marco vale_a_partir
// é o segundo inteiro seguinte ao aceite e à senha).
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

type Vinculo = { academia_id: string; papel: string; academias: { id: string } | null };

const falso = vi.hoisted(() => ({
  refresh: vi.fn(),
  vinculos: vi.fn(),
  token: { valor: "" },
  usuario: vi.fn(),
}));

vi.mock("../lib/supabase", () => ({
  supabase: {
    auth: {
      getSession: async () => ({ data: { session: { user: { id: "u1" }, access_token: falso.token.valor } }, error: null }),
      getUser: falso.usuario,
      refreshSession: falso.refresh,
    },
    from: () => {
      // Consulta encadeada (.select().eq()...): qualquer número de filtros.
      const consulta = {
        select: () => consulta,
        eq: () => consulta,
        then: (resolver: (r: unknown) => unknown) => resolver({ data: falso.vinculos(), error: null }),
      };
      return consulta;
    },
  },
}));

import { aceiteGravado, renovarSessao, senhaGravada } from "../lib/convites";

const valendo = (id: string, papel = "professor"): Vinculo => ({ academia_id: id, papel, academias: { id } });
const antesDoMarco = (id: string, papel = "professor"): Vinculo => ({ academia_id: id, papel, academias: null });

describe("convites: renovarSessao", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    falso.refresh.mockReset().mockResolvedValue({ error: null });
    falso.vinculos.mockReset();
  });
  afterEach(() => vi.useRealTimers());

  it("token emitido ainda antes do marco: espera e renova de novo até a academia aparecer", async () => {
    falso.vinculos.mockReturnValueOnce([antesDoMarco("a")]).mockReturnValueOnce([valendo("a")]);
    const promessa = renovarSessao("a");
    await vi.advanceTimersByTimeAsync(1000);
    expect(await promessa).toBe(true);
    expect(falso.refresh).toHaveBeenCalledTimes(2);
  });

  it("academia aceita que ainda não aparece na lista não conta como renovada", async () => {
    falso.vinculos.mockReturnValue([valendo("outra")]);
    const promessa = renovarSessao("a");
    await vi.advanceTimersByTimeAsync(5000);
    expect(await promessa).toBe(false);
    expect(falso.refresh).toHaveBeenCalledTimes(4);
  });

  it("no aceite, outro vínculo que não vale nesta sessão não segura a academia aceita", async () => {
    falso.vinculos.mockReturnValue([valendo("a"), antesDoMarco("outra", "admin")]);
    expect(await renovarSessao("a")).toBe(true);
    expect(falso.refresh).toHaveBeenCalledTimes(1);
  });

  it("depois da senha, um vínculo de equipe ainda antes do marco faz tentar de novo", async () => {
    falso.vinculos.mockReturnValueOnce([valendo("a", "dono"), antesDoMarco("b")]).mockReturnValueOnce([valendo("a", "dono"), valendo("b")]);
    const promessa = renovarSessao();
    await vi.advanceTimersByTimeAsync(1000);
    expect(await promessa).toBe(true);
    expect(falso.refresh).toHaveBeenCalledTimes(2);
  });

  it("sem academia (depois da senha), confere todos os vínculos de equipe; aluno e totem não contam", async () => {
    falso.vinculos.mockReturnValue([valendo("a", "dono"), antesDoMarco("b", "aluno"), antesDoMarco("c", "totem")]);
    expect(await renovarSessao()).toBe(true);
    expect(falso.refresh).toHaveBeenCalledTimes(1);
  });

  it("refresh com erro tenta de novo e desiste depois de 4 tentativas", async () => {
    falso.refresh.mockResolvedValue({ error: new Error("rede") });
    const promessa = renovarSessao("a");
    await vi.advanceTimersByTimeAsync(5000);
    expect(await promessa).toBe(false);
    expect(falso.refresh).toHaveBeenCalledTimes(4);
    expect(falso.vinculos).not.toHaveBeenCalled();
  });
});

// Token com as claims que a conferência da senha lê (o resto não importa).
const tokenCom = (claims: Record<string, unknown>) =>
  `x.${btoa(JSON.stringify(claims)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}.y`;

describe("convites: senhaGravada (resposta perdida da concluir-senha)", () => {
  const LINK = 1_700_000_000;
  beforeEach(() => {
    falso.token.valor = tokenCom({ session_id: "s1", amr: [{ method: "otp", timestamp: LINK }] });
    falso.usuario.mockReset();
  });
  const comApp = (app: Record<string, unknown>) =>
    falso.usuario.mockResolvedValue({ data: { user: { app_metadata: app } }, error: null });

  it("prova desta sessão, depois do link e sem a marca: gravada", async () => {
    comApp({ senha_redefinida_sessao: "s1", senha_redefinida_em: LINK + 30 });
    expect(await senhaGravada()).toBe(true);
  });

  it("sem a marca definir_senha, mas sem prova (senha_pendente): não gravada", async () => {
    comApp({});
    expect(await senhaGravada()).toBe(false);
  });

  it("prova de outra sessão ou de antes do link: não gravada", async () => {
    comApp({ senha_redefinida_sessao: "s0", senha_redefinida_em: LINK + 30 });
    expect(await senhaGravada()).toBe(false);
    comApp({ senha_redefinida_sessao: "s1", senha_redefinida_em: LINK - 1 });
    expect(await senhaGravada()).toBe(false);
  });

  it("marca definir_senha ainda presente: não gravada", async () => {
    comApp({ definir_senha: true, senha_redefinida_sessao: "s1", senha_redefinida_em: LINK + 30 });
    expect(await senhaGravada()).toBe(false);
  });

  it("sessão aberta sem link (senha): não gravada", async () => {
    falso.token.valor = tokenCom({ session_id: "s1", amr: [{ method: "password", timestamp: LINK }] });
    comApp({ senha_redefinida_sessao: "s1", senha_redefinida_em: LINK + 30 });
    expect(await senhaGravada()).toBe(false);
  });

  it("falha ao consultar o Auth: erro (a tela trata como incerta)", async () => {
    falso.usuario.mockResolvedValue({ data: { user: null }, error: new Error("rede") });
    await expect(senhaGravada()).rejects.toThrow("rede");
  });
});

describe("convites: aceiteGravado (resposta perdida do aceite)", () => {
  beforeEach(() => {
    falso.token.valor = tokenCom({ session_id: "s1", amr: [{ method: "otp", timestamp: 1 }] });
    falso.vinculos.mockReset();
  });
  const vinculo = (v: Record<string, unknown>) =>
    falso.vinculos.mockReturnValue([{ academia_id: "a", papel: "professor", verificado: true, sessao_do_aceite: "s1", ...v }]);

  it("vínculo verificado pelo aceite desta sessão: gravado", async () => {
    vinculo({});
    expect(await aceiteGravado("a")).toBe(true);
  });

  it("vínculo anterior ao convite, ainda não verificado: não gravado", async () => {
    vinculo({ verificado: false, sessao_do_aceite: null });
    expect(await aceiteGravado("a")).toBe(false);
  });

  it("vínculo verificado por um aceite de outra sessão: não gravado", async () => {
    vinculo({ sessao_do_aceite: "s0" });
    expect(await aceiteGravado("a")).toBe(false);
  });

  it("vínculo de aluno: não gravado", async () => {
    vinculo({ papel: "aluno" });
    expect(await aceiteGravado("a")).toBe(false);
  });
});
