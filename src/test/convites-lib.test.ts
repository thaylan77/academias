// renovarSessao: o refresh sem erro não basta; a sessão só conta como renovada
// quando o banco já mostra as academias dos vínculos (o marco vale_a_partir
// é o segundo inteiro seguinte ao aceite e à senha).
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

type Vinculo = { academia_id: string; papel: string; academias: { id: string } | null };

const falso = vi.hoisted(() => ({
  refresh: vi.fn(),
  vinculos: vi.fn(),
}));

vi.mock("../lib/supabase", () => ({
  supabase: {
    auth: {
      getSession: async () => ({ data: { session: { user: { id: "u1" } } }, error: null }),
      refreshSession: falso.refresh,
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: async () => ({ data: falso.vinculos(), error: null }),
        }),
      }),
    }),
  },
}));

import { renovarSessao } from "../lib/convites";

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
