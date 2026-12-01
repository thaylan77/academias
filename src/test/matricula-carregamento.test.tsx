import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { ACADEMIA_DEMO_A } from "../lib/mock-data";

// Aqui o Supabase está "configurado": o helper real (buscarAcademiaPublica)
// conversa com um cliente simulado, para testar a camada que antes
// transformava a falha em null e fazia a página dizer "matrículas fechadas".
const rpc = vi.hoisted(() => {
  vi.stubEnv("VITE_SUPABASE_URL", "https://exemplo.supabase.co");
  vi.stubEnv("VITE_SUPABASE_ANON_KEY", "chave-anon-de-teste");
  return vi.fn();
});

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    rpc,
    auth: {
      getSession: vi.fn().mockResolvedValue({ data: { session: null }, error: null }),
      getUser: vi.fn().mockResolvedValue({ data: { user: null }, error: null }),
      onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
    },
  }),
}));

import { MatriculaPage } from "../pages/matricula/matricula-page";
import { obterAcademiaPublica } from "../lib/supabase";

describe("Matrícula: carregamento com o Supabase configurado", () => {
  afterEach(() => {
    rpc.mockReset();
  });

  it("erro da RPC mostra 'Tentar de novo' (não 'matrículas fechadas') e se recupera", async () => {
    rpc
      .mockResolvedValueOnce({ data: null, error: { message: "Failed to fetch", code: "", hint: "", details: "" } })
      .mockResolvedValueOnce({ data: ACADEMIA_DEMO_A, error: null });
    vi.spyOn(console, "warn").mockImplementation(() => {});

    render(<MatriculaPage slug="Honor-Demo-A" />);

    expect(await screen.findByRole("heading", { name: /Não foi possível abrir a matrícula/i })).toBeInTheDocument();
    expect(screen.queryByText(/Matrículas online fechadas/i)).not.toBeInTheDocument();
    expect(rpc).toHaveBeenCalledWith("academia_publica", { p_slug: "honor-demo-a" });

    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(await screen.findByText(ACADEMIA_DEMO_A.nome)).toBeInTheDocument();
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it("falha de rede (promessa rejeitada) também mostra 'Tentar de novo'", async () => {
    rpc.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    render(<MatriculaPage slug="honor-demo-a" />);
    expect(await screen.findByRole("button", { name: "Tentar de novo" })).toBeInTheDocument();
  });

  it("resposta ilegível também mostra 'Tentar de novo'", async () => {
    rpc.mockResolvedValueOnce({ data: { nome: 42 }, error: null });
    render(<MatriculaPage slug="honor-demo-a" />);
    expect(await screen.findByRole("button", { name: "Tentar de novo" })).toBeInTheDocument();
  });

  it("academia não encontrada (null) continua como 'matrículas fechadas'", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: null });
    render(<MatriculaPage slug="nao-existe" />);
    expect(await screen.findByRole("heading", { name: "Matrículas online fechadas" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Tentar de novo" })).not.toBeInTheDocument();
  });

  it("obterAcademiaPublica (usada pelo totem) mantém o contrato: falha vira o fallback, sem lançar", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: "Failed to fetch", code: "", hint: "", details: "" } });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(obterAcademiaPublica("honor-demo-a")).resolves.toEqual(
      import.meta.env.DEV ? ACADEMIA_DEMO_A : null
    );
  });
});
