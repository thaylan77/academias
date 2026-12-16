import { describe, it, expect, vi } from "vitest";

// Cliente falso que registra os filtros do update.
const filtros: [string, unknown][] = [];
const consulta = {
  update: vi.fn(() => consulta),
  eq: vi.fn((col: string, v: unknown) => {
    filtros.push([col, v]);
    return consulta;
  }),
  select: vi.fn(() => consulta),
  // Outro dono trocou o papel antes: nenhuma linha casa.
  maybeSingle: vi.fn(async () => ({ data: null, error: null })),
};
vi.mock("../lib/supabase", () => ({ supabase: { from: vi.fn(() => consulta) } }));

import { definirAtivo, trocarPapel } from "../lib/equipe";

describe("equipe: alteração só vale sobre o vínculo que a tela mostrava", () => {
  it("o update filtra pelo papel e pelo estado vistos; mudança concorrente não grava nada", async () => {
    filtros.length = 0;
    const r = await definirAtivo("acad-a", "u-1", true, { papel: "professor", ativo: false });
    expect(filtros).toEqual(
      expect.arrayContaining([["academia_id", "acad-a"], ["user_id", "u-1"], ["papel", "professor"], ["ativo", false]])
    );
    expect(r).toEqual({ sucesso: false, mensagem: expect.stringContaining("mudou desde que a lista foi aberta") });

    filtros.length = 0;
    await trocarPapel("acad-a", "u-1", "admin", { papel: "recepcao", ativo: true });
    expect(filtros).toEqual(expect.arrayContaining([["papel", "recepcao"], ["ativo", true]]));
  });
});
