import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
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
import * as supabaseLib from "../lib/supabase";
const { obterAcademiaPublica } = supabaseLib;

describe("Matrícula: carregamento com o Supabase configurado", () => {
  afterEach(() => {
    rpc.mockReset();
    vi.restoreAllMocks();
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

  it("troca de unidade: falha atrasada da anterior não esconde a atual (nem com ela já carregada, nem carregando)", async () => {
    type Resposta = { data: unknown; error: unknown };
    const pendentes: Array<{ resolver: (r: Resposta) => void }> = [];
    rpc.mockImplementation(
      () => new Promise<Resposta>((resolver) => pendentes.push({ resolver }))
    );
    const falha = { data: null, error: { message: "Failed to fetch", code: "", hint: "", details: "" } };
    const unidadeB = { ...ACADEMIA_DEMO_A, nome: "Unidade B" };

    // 1) B carrega antes da falha atrasada de A.
    const { rerender } = render(<MatriculaPage slug="unidade-a" />);
    rerender(<MatriculaPage slug="unidade-b" />);
    expect(pendentes).toHaveLength(2);
    pendentes[1].resolver({ data: unidadeB, error: null });
    expect(await screen.findByText("Unidade B")).toBeInTheDocument();
    pendentes[0].resolver(falha);
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.getByText("Unidade B")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Tentar de novo" })).not.toBeInTheDocument();

    // 2) A falha atrasada chega enquanto a nova unidade ainda carrega.
    rerender(<MatriculaPage slug="unidade-c" />);
    rerender(<MatriculaPage slug="unidade-d" />);
    expect(pendentes).toHaveLength(4);
    pendentes[2].resolver(falha);
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByRole("button", { name: "Tentar de novo" })).not.toBeInTheDocument();
    pendentes[3].resolver({ data: { ...ACADEMIA_DEMO_A, nome: "Unidade D" }, error: null });
    expect(await screen.findByText("Unidade D")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Tentar de novo" })).not.toBeInTheDocument();
  });

  it("troca de unidade: turmas marcadas numa unidade não vão para a outra", async () => {
    rpc
      .mockResolvedValueOnce({ data: ACADEMIA_DEMO_A, error: null })
      .mockResolvedValueOnce({ data: { ...ACADEMIA_DEMO_A, nome: "Unidade B" }, error: null });
    const { rerender } = render(<MatriculaPage slug="unidade-a" />);
    await screen.findByText(ACADEMIA_DEMO_A.nome);
    fireEvent.click(screen.getByRole("checkbox", { name: /Muay Thai Fundamental/i }));
    fireEvent.click(screen.getByRole("radio", { name: /Plano Kids Especial/i }));

    rerender(<MatriculaPage slug="unidade-b" />);
    await screen.findByText("Unidade B");
    expect(screen.getByRole("checkbox", { name: /Muay Thai Fundamental/i })).not.toBeChecked();
    expect(screen.getByRole("radio", { name: /Plano Mensal Livre/i })).toBeChecked();
    expect(screen.getByRole("region", { name: "Resumo" })).toHaveTextContent("A combinar com a recepção");
  });

  it.each([
    ["sucesso", { sucesso: true, matricula_id: "id-da-unidade-a" }],
    ["recusa", { sucesso: false, mensagem: "Recusada na unidade A." }],
  ])("troca de unidade: %s atrasado do envio feito em outra unidade é descartado", async (_caso, resposta) => {
    let responderEnvio: (r: unknown) => void = () => {};
    const enviar = vi
      .spyOn(supabaseLib, "submeterMatriculaOnline")
      .mockImplementation(() => new Promise((r) => (responderEnvio = r)) as never);
    rpc
      .mockResolvedValueOnce({ data: ACADEMIA_DEMO_A, error: null })
      .mockResolvedValueOnce({ data: { ...ACADEMIA_DEMO_A, nome: "Unidade B" }, error: null });

    const { rerender } = render(<MatriculaPage slug="unidade-a" />);
    await screen.findByText(ACADEMIA_DEMO_A.nome);
    const anoAtual = new Date().getFullYear();
    fireEvent.change(screen.getByLabelText(/Nome completo do aluno/i), { target: { value: "Ana Lima" } });
    fireEvent.change(screen.getByLabelText(/Data de nascimento/i), { target: { value: `${anoAtual - 30}-05-15` } });
    fireEvent.change(screen.getByLabelText(/^WhatsApp/i), { target: { value: "11988887777" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /Li e concordo/i }));
    fireEvent.click(screen.getByRole("button", { name: "Enviar matrícula" }));
    await waitFor(() => expect(enviar).toHaveBeenCalledTimes(1));

    rerender(<MatriculaPage slug="unidade-b" />);
    await screen.findByText("Unidade B");
    responderEnvio(resposta);
    await new Promise((r) => setTimeout(r, 0));

    expect(screen.queryByRole("heading", { name: "Matrícula enviada" })).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByText("Unidade B")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Enviar matrícula" })).toBeEnabled();
  });

  it("com a página remontada por unidade (key), o envio antigo não rola a página nova nem a altera", async () => {
    const rolar = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    let responderEnvio: (r: unknown) => void = () => {};
    vi.spyOn(supabaseLib, "submeterMatriculaOnline").mockImplementation(
      () => new Promise((r) => (responderEnvio = r)) as never
    );
    rpc
      .mockResolvedValueOnce({ data: ACADEMIA_DEMO_A, error: null })
      .mockResolvedValueOnce({ data: { ...ACADEMIA_DEMO_A, nome: "Unidade B" }, error: null });

    // Como o App faz: uma instância por unidade.
    const { rerender } = render(<MatriculaPage key="unidade-a" slug="unidade-a" />);
    await screen.findByText(ACADEMIA_DEMO_A.nome);
    const anoAtual = new Date().getFullYear();
    fireEvent.change(screen.getByLabelText(/Nome completo do aluno/i), { target: { value: "Ana Lima" } });
    fireEvent.change(screen.getByLabelText(/Data de nascimento/i), { target: { value: `${anoAtual - 30}-05-15` } });
    fireEvent.change(screen.getByLabelText(/^WhatsApp/i), { target: { value: "11988887777" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /Li e concordo/i }));
    fireEvent.click(screen.getByRole("button", { name: "Enviar matrícula" }));

    rerender(<MatriculaPage key="unidade-b" slug="unidade-b" />);
    await screen.findByText("Unidade B");
    fireEvent.change(screen.getByLabelText(/Nome completo do aluno/i), { target: { value: "Bruno" } });
    responderEnvio({ sucesso: true, matricula_id: "id-da-unidade-a" });
    await new Promise((r) => setTimeout(r, 0));

    expect(rolar).not.toHaveBeenCalled();
    expect(screen.queryByRole("heading", { name: "Matrícula enviada" })).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Nome completo do aluno/i)).toHaveValue("Bruno");
  });

  it("obterAcademiaPublica (usada pelo totem) mantém o contrato: falha vira o fallback, sem lançar", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: "Failed to fetch", code: "", hint: "", details: "" } });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(obterAcademiaPublica("honor-demo-a")).resolves.toEqual(
      import.meta.env.DEV ? ACADEMIA_DEMO_A : null
    );
  });
});
