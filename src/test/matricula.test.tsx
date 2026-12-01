import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MatriculaPage } from "../pages/matricula/matricula-page";
import * as supabaseLib from "../lib/supabase";

const ACADEMIA = "Honor Team — Matriz Centro";

async function abrir() {
  render(<MatriculaPage slug="honor-demo-a" />);
  await screen.findByText(ACADEMIA);
}

function enviarFormulario() {
  fireEvent.submit(screen.getByLabelText(/Nome completo do aluno/i).closest("form")!);
}

function preencherAdulto() {
  const anoAtual = new Date().getFullYear();
  fireEvent.change(screen.getByLabelText(/Nome completo do aluno/i), { target: { value: "Ana Lima" } });
  fireEvent.change(screen.getByLabelText(/Data de nascimento/i), { target: { value: `${anoAtual - 30}-05-15` } });
  fireEvent.change(screen.getByLabelText(/^WhatsApp/i), { target: { value: "11988887777" } });
}

const grausCheios = () =>
  Number(screen.getByRole("progressbar", { name: /Etapas da matrícula/i }).getAttribute("aria-valuenow"));

describe("Tela de Matrícula Online", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("deve carregar e renderizar os dados da academia", async () => {
    render(<MatriculaPage slug="honor-demo-a" />);

    expect(screen.getByText(/Carregando formulário/i)).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText(ACADEMIA)).toBeInTheDocument();
    });

    expect(screen.getByRole("heading", { name: /Turmas e plano/i })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /Dados do aluno/i })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /Saúde e emergência/i })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /Termo de adesão/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Enviar matrícula" })).toBeInTheDocument();
  });

  it("deve exibir aviso quando a academia estiver com matrículas online fechadas", async () => {
    render(<MatriculaPage slug="honor-demo-b" />);

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Matrículas online fechadas" })).toBeInTheDocument();
    });
  });

  it("falha ao carregar não vira 'matrículas fechadas': mostra o erro e deixa tentar de novo", async () => {
    const obter = vi
      .spyOn(supabaseLib, "obterAcademiaPublica")
      .mockRejectedValueOnce(new Error("rede"));
    render(<MatriculaPage slug="honor-demo-a" />);

    expect(await screen.findByRole("heading", { name: /Não foi possível abrir a matrícula/i })).toBeInTheDocument();
    expect(screen.queryByText(/Matrículas online fechadas/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(await screen.findByText(ACADEMIA)).toBeInTheDocument();
    expect(obter).toHaveBeenCalledTimes(2);
  });

  it("deve exibir os campos do responsável quando o aluno for menor de idade", async () => {
    await abrir();

    // Inicialmente não deve exibir os campos do responsável
    expect(screen.queryByRole("heading", { name: /Responsável legal/i })).not.toBeInTheDocument();

    // Insere data de nascimento de uma criança de 10 anos
    const anoAtual = new Date().getFullYear();
    fireEvent.change(screen.getByLabelText(/Data de nascimento/i), { target: { value: `${anoAtual - 10}-05-15` } });

    // Agora deve exibir o bloco de responsável legal
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: /Responsável legal/i })).toBeInTheDocument();
      expect(screen.getByLabelText(/Nome completo do responsável/i)).toBeInTheDocument();
      expect(screen.getByLabelText(/CPF do responsável/i)).toBeInTheDocument();
      // O e-mail do responsável é o login dele no portal do aluno.
      expect(screen.getByLabelText(/E-mail do responsável/i)).toHaveAttribute("type", "email");
    });
  });

  it("envia o e-mail do responsável do aluno menor", async () => {
    const enviar = vi.spyOn(supabaseLib, "submeterMatriculaOnline").mockResolvedValue({ sucesso: true, matricula_id: "m1" } as never);
    await abrir();

    const anoAtual = new Date().getFullYear();
    fireEvent.change(screen.getByLabelText(/Nome completo do aluno/i), { target: { value: "Pedro Souza" } });
    fireEvent.change(screen.getByLabelText(/Data de nascimento/i), { target: { value: `${anoAtual - 10}-05-15` } });
    fireEvent.change(await screen.findByLabelText(/Nome completo do responsável/i), { target: { value: "Maria Souza" } });
    fireEvent.change(screen.getByLabelText(/CPF do responsável/i), { target: { value: "11144477735" } });
    fireEvent.change(screen.getByLabelText(/E-mail do responsável/i), { target: { value: " maria@exemplo.com " } });
    fireEvent.click(screen.getByRole("checkbox", { name: /Li e concordo/i }));
    enviarFormulario();

    await waitFor(() => expect(enviar).toHaveBeenCalled());
    expect(enviar.mock.calls[0][1]).toMatchObject({ responsavel_email: "maria@exemplo.com" });
  });

  it("turmas e plano são controles de formulário: marcar pelo rótulo entra no envio e no resumo", async () => {
    const enviar = vi.spyOn(supabaseLib, "submeterMatriculaOnline").mockResolvedValue({ sucesso: true, matricula_id: "m1" } as never);
    await abrir();

    const turma = screen.getByRole("checkbox", { name: /Muay Thai Fundamental/i });
    expect(turma).not.toBeChecked();
    fireEvent.click(turma);
    expect(turma).toBeChecked();

    const trimestral = screen.getByRole("radio", { name: /Plano Trimestral Fidelidade/i });
    fireEvent.click(trimestral);
    expect(trimestral).toBeChecked();
    expect(screen.getByRole("radio", { name: /Plano Mensal Livre/i })).not.toBeChecked();

    const resumo = screen.getByRole("heading", { name: "Resumo" }).parentElement!;
    expect(resumo).toHaveTextContent("Muay Thai Fundamental");
    expect(resumo).toHaveTextContent("Plano Trimestral Fidelidade");

    preencherAdulto();
    fireEvent.click(screen.getByRole("checkbox", { name: /Li e concordo/i }));
    enviarFormulario();

    await waitFor(() => expect(enviar).toHaveBeenCalled());
    expect(enviar.mock.calls[0][1]).toMatchObject({ turma_ids: ["turma-mt-01"], plano_id: "plano-trimestral" });
  });

  it("a faixa ganha um grau por etapa preenchida", async () => {
    await abrir();
    expect(grausCheios()).toBe(0);

    fireEvent.click(screen.getByRole("checkbox", { name: /Jiu-Jitsu Adulto/i }));
    expect(grausCheios()).toBe(1);

    preencherAdulto();
    expect(grausCheios()).toBe(2);

    fireEvent.change(screen.getByLabelText(/Contato de emergência/i), { target: { value: "João, 11977776666" } });
    expect(grausCheios()).toBe(3);

    fireEvent.click(screen.getByRole("checkbox", { name: /Li e concordo/i }));
    expect(grausCheios()).toBe(4);
  });

  it("sem número devolvido pelo banco, não mostra protocolo inventado", async () => {
    vi.spyOn(supabaseLib, "submeterMatriculaOnline").mockResolvedValue({ sucesso: true } as never);
    await abrir();
    preencherAdulto();
    fireEvent.click(screen.getByRole("checkbox", { name: /Li e concordo/i }));
    enviarFormulario();

    expect(await screen.findByRole("heading", { name: "Matrícula enviada" })).toBeInTheDocument();
    expect(screen.queryByText(/Número da solicitação/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/MAT-/)).not.toBeInTheDocument();
  });

  it("com número devolvido, mostra o número do banco", async () => {
    vi.spyOn(supabaseLib, "submeterMatriculaOnline").mockResolvedValue({ sucesso: true, matricula_id: "4b1c-real" } as never);
    await abrir();
    preencherAdulto();
    fireEvent.click(screen.getByRole("checkbox", { name: /Li e concordo/i }));
    enviarFormulario();

    expect(await screen.findByText(/Número da solicitação/i)).toHaveTextContent("4b1c-real");
  });

  it("'Fazer outra matrícula' limpa tudo, inclusive saúde, turmas e responsável", async () => {
    vi.spyOn(supabaseLib, "submeterMatriculaOnline").mockResolvedValue({ sucesso: true, matricula_id: "m1" } as never);
    await abrir();

    const anoAtual = new Date().getFullYear();
    fireEvent.click(screen.getByRole("checkbox", { name: /Jiu-Jitsu Kids/i }));
    fireEvent.click(screen.getByRole("radio", { name: /Plano Kids Especial/i }));
    fireEvent.change(screen.getByLabelText(/Nome completo do aluno/i), { target: { value: "Pedro Souza" } });
    fireEvent.change(screen.getByLabelText(/Data de nascimento/i), { target: { value: `${anoAtual - 10}-05-15` } });
    fireEvent.change(screen.getByLabelText(/^WhatsApp(?! do)/i), { target: { value: "11988887777" } });
    fireEvent.change(await screen.findByLabelText(/Nome completo do responsável/i), { target: { value: "Maria Souza" } });
    fireEvent.change(screen.getByLabelText(/CPF do responsável/i), { target: { value: "11144477735" } });
    fireEvent.change(screen.getByLabelText(/E-mail do responsável/i), { target: { value: "maria@exemplo.com" } });
    fireEvent.change(screen.getByLabelText(/Contato de emergência/i), { target: { value: "João, 11977776666" } });
    fireEvent.change(screen.getByLabelText(/Observações médicas/i), { target: { value: "Asma" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /Li e concordo/i }));
    enviarFormulario();

    fireEvent.click(await screen.findByRole("button", { name: "Fazer outra matrícula" }));

    expect(screen.getByLabelText(/Nome completo do aluno/i)).toHaveValue("");
    expect(screen.getByLabelText(/Data de nascimento/i)).toHaveValue("");
    expect(screen.getByLabelText(/^WhatsApp(?! do)/i)).toHaveValue("");
    expect(screen.getByLabelText(/Contato de emergência/i)).toHaveValue("");
    expect(screen.getByLabelText(/Observações médicas/i)).toHaveValue("");
    expect(screen.queryByLabelText(/E-mail do responsável/i)).not.toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: /Jiu-Jitsu Kids/i })).not.toBeChecked();
    expect(screen.getByRole("radio", { name: /Plano Mensal Livre/i })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: /Li e concordo/i })).not.toBeChecked();
    expect(grausCheios()).toBe(0);

    // Voltar a ser menor de idade não traz de volta os dados do responsável anterior.
    fireEvent.change(screen.getByLabelText(/Data de nascimento/i), { target: { value: `${anoAtual - 10}-05-15` } });
    expect(await screen.findByLabelText(/Nome completo do responsável/i)).toHaveValue("");
    expect(screen.getByLabelText(/E-mail do responsável/i)).toHaveValue("");
  });
});
