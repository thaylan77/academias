import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MatriculaPage } from "../pages/matricula/matricula-page";
import * as supabaseLib from "../lib/supabase";

const ACADEMIA = "Honor Team — Matriz Centro";

async function abrir() {
  render(<MatriculaPage slug="honor-demo-a" />);
  await screen.findByText(ACADEMIA);
}

// Envia pelo botão, como a pessoa faz, e não disparando o submit no form.
function enviarFormulario() {
  fireEvent.click(screen.getByRole("button", { name: "Enviar matrícula" }));
}

function preencherAdulto() {
  const anoAtual = new Date().getFullYear();
  fireEvent.change(screen.getByLabelText(/Nome completo do aluno/i), { target: { value: "Ana Lima" } });
  fireEvent.change(screen.getByLabelText(/Data de nascimento/i), { target: { value: `${anoAtual - 30}-05-15` } });
  fireEvent.change(screen.getByLabelText(/^WhatsApp/i), { target: { value: "11988887777" } });
}

const faixa = () => screen.getByRole("progressbar", { name: /Etapas da matrícula/i });
const grausCheios = () => Number(faixa().getAttribute("aria-valuenow"));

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

  it("build publicado sem o Supabase configurado não diz 'matrículas fechadas': mostra a falha", async () => {
    vi.stubEnv("DEV", false);
    try {
      render(<MatriculaPage slug="honor-demo-a" />);
      expect(await screen.findByRole("button", { name: "Tentar de novo" })).toBeInTheDocument();
      expect(screen.queryByText(/Matrículas online fechadas/i)).not.toBeInTheDocument();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("deve exibir aviso quando a academia estiver com matrículas online fechadas", async () => {
    render(<MatriculaPage slug="honor-demo-b" />);

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Matrículas online fechadas" })).toBeInTheDocument();
    });
  });

  it("falha ao carregar não vira 'matrículas fechadas': mostra o erro e deixa tentar de novo", async () => {
    const obter = vi
      .spyOn(supabaseLib, "buscarAcademiaPublica")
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
    fireEvent.change(screen.getByLabelText(/^WhatsApp(?! do)/i), { target: { value: "11988887777" } });
    fireEvent.change(await screen.findByLabelText(/Nome completo do responsável/i), { target: { value: "Maria Souza" } });
    fireEvent.change(screen.getByLabelText(/CPF do responsável/i), { target: { value: "11144477735" } });
    fireEvent.change(screen.getByLabelText(/E-mail do responsável/i), { target: { value: " maria@exemplo.com " } });
    fireEvent.click(screen.getByRole("checkbox", { name: /Li e concordo/i }));
    enviarFormulario();

    await waitFor(() => expect(enviar).toHaveBeenCalled());
    expect(enviar.mock.calls[0][1]).toMatchObject({ responsavel_email: "maria@exemplo.com" });
  });

  it("turmas e plano são controles de formulário: clicar no texto do rótulo marca, desmarca e entra no envio e no resumo", async () => {
    const enviar = vi.spyOn(supabaseLib, "submeterMatriculaOnline").mockResolvedValue({ sucesso: true, matricula_id: "m1" } as never);
    await abrir();

    // O clique vai no texto do cartão (o <label>), não no input.
    const turma = screen.getByRole("checkbox", { name: /Muay Thai Fundamental/i });
    expect(turma).not.toBeChecked();
    fireEvent.click(screen.getByText("Muay Thai Fundamental"));
    expect(turma).toBeChecked();
    fireEvent.click(screen.getByText("Jiu-Jitsu Adulto — Noite"));
    fireEvent.click(screen.getByText("Jiu-Jitsu Adulto — Noite"));
    expect(screen.getByRole("checkbox", { name: /Jiu-Jitsu Adulto/i })).not.toBeChecked();

    fireEvent.click(screen.getByText("Plano Trimestral Fidelidade"));
    expect(screen.getByRole("radio", { name: /Plano Trimestral Fidelidade/i })).toBeChecked();
    expect(screen.getByRole("radio", { name: /Plano Mensal Livre/i })).not.toBeChecked();

    const resumo = screen.getByRole("region", { name: "Resumo" });
    expect(resumo).toHaveTextContent("Muay Thai Fundamental");
    expect(resumo).not.toHaveTextContent("Jiu-Jitsu Adulto");
    expect(resumo).toHaveTextContent("Plano Trimestral Fidelidade");

    preencherAdulto();
    fireEvent.click(screen.getByRole("checkbox", { name: /Li e concordo/i }));
    enviarFormulario();

    await waitFor(() => expect(enviar).toHaveBeenCalledTimes(1));
    expect(enviar.mock.calls[0][1]).toMatchObject({ turma_ids: ["turma-mt-01"], plano_id: "plano-trimestral" });
  });

  it("a faixa ganha (e perde) um grau por etapa e anuncia de 0 a 4 etapas", async () => {
    await abrir();
    expect(faixa()).toHaveAttribute("aria-valuemin", "0");
    expect(faixa()).toHaveAttribute("aria-valuemax", "4");
    expect(faixa()).toHaveAttribute("aria-valuetext", "0 de 4 etapas");
    expect(grausCheios()).toBe(0);

    fireEvent.click(screen.getByRole("checkbox", { name: /Jiu-Jitsu Adulto/i }));
    expect(grausCheios()).toBe(1);

    preencherAdulto();
    expect(grausCheios()).toBe(2);

    fireEvent.change(screen.getByLabelText(/Contato de emergência/i), { target: { value: "João, 11977776666" } });
    expect(grausCheios()).toBe(3);

    fireEvent.click(screen.getByRole("checkbox", { name: /Li e concordo/i }));
    expect(grausCheios()).toBe(4);
    expect(faixa()).toHaveAttribute("aria-valuetext", "4 de 4 etapas");

    // Desfazer tira o grau.
    fireEvent.click(screen.getByRole("checkbox", { name: /Jiu-Jitsu Adulto/i }));
    expect(grausCheios()).toBe(3);
  });

  it("aluno menor: a etapa de dados só conta com o nome e o CPF do responsável", async () => {
    await abrir();
    const anoAtual = new Date().getFullYear();
    fireEvent.change(screen.getByLabelText(/Nome completo do aluno/i), { target: { value: "Pedro Souza" } });
    fireEvent.change(screen.getByLabelText(/Data de nascimento/i), { target: { value: `${anoAtual - 10}-05-15` } });
    fireEvent.change(screen.getByLabelText(/^WhatsApp(?! do)/i), { target: { value: "11988887777" } });
    expect(grausCheios()).toBe(0);

    fireEvent.change(await screen.findByLabelText(/Nome completo do responsável/i), { target: { value: "Maria Souza" } });
    expect(grausCheios()).toBe(0);
    fireEvent.change(screen.getByLabelText(/CPF do responsável/i), { target: { value: "11144477735" } });
    expect(grausCheios()).toBe(1);
  });

  it.each([
    ["sem número", { sucesso: true }],
    ["número nulo", { sucesso: true, matricula_id: null }],
    ["número vazio", { sucesso: true, matricula_id: "" }],
  ])("%s devolvido pelo banco: não mostra protocolo nenhum, muito menos inventado", async (_caso, resposta) => {
    vi.spyOn(supabaseLib, "submeterMatriculaOnline").mockResolvedValue(resposta as never);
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

  it("envio recusado: mostra a mensagem e não apaga o que foi digitado", async () => {
    vi.spyOn(supabaseLib, "submeterMatriculaOnline").mockResolvedValue({
      sucesso: false,
      mensagem: "Já existe uma matrícula pendente com este CPF.",
    } as never);
    await abrir();
    fireEvent.click(screen.getByRole("checkbox", { name: /Muay Thai Fundamental/i }));
    preencherAdulto();
    fireEvent.change(screen.getByLabelText(/Observações médicas/i), { target: { value: "Asma" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /Li e concordo/i }));
    enviarFormulario();

    expect(await screen.findByRole("alert")).toHaveTextContent("Já existe uma matrícula pendente com este CPF.");
    expect(screen.queryByRole("heading", { name: "Matrícula enviada" })).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Nome completo do aluno/i)).toHaveValue("Ana Lima");
    expect(screen.getByLabelText(/Observações médicas/i)).toHaveValue("Asma");
    expect(screen.getByRole("checkbox", { name: /Muay Thai Fundamental/i })).toBeChecked();
    expect(screen.getByRole("button", { name: "Enviar matrícula" })).toBeEnabled();
  });

  it("'Fazer outra matrícula' limpa tudo, e a próxima matrícula não leva nada da anterior", async () => {
    const enviar = vi.spyOn(supabaseLib, "submeterMatriculaOnline").mockResolvedValue({ sucesso: true, matricula_id: "m1" } as never);
    await abrir();

    const anoAtual = new Date().getFullYear();
    fireEvent.click(screen.getByRole("checkbox", { name: /Jiu-Jitsu Kids/i }));
    fireEvent.click(screen.getByRole("radio", { name: /Plano Kids Especial/i }));
    fireEvent.change(screen.getByLabelText(/Nome completo do aluno/i), { target: { value: "Pedro Souza" } });
    fireEvent.change(screen.getByLabelText(/Data de nascimento/i), { target: { value: `${anoAtual - 10}-05-15` } });
    fireEvent.change(screen.getByLabelText(/CPF do aluno/i), { target: { value: "52998224725" } });
    fireEvent.change(screen.getByLabelText(/^WhatsApp(?! do)/i), { target: { value: "11988887777" } });
    fireEvent.change(screen.getByLabelText(/^E-mail$/i), { target: { value: "pedro@exemplo.com" } });
    fireEvent.change(await screen.findByLabelText(/Nome completo do responsável/i), { target: { value: "Maria Souza" } });
    fireEvent.change(screen.getByLabelText(/CPF do responsável/i), { target: { value: "11144477735" } });
    fireEvent.change(screen.getByLabelText(/WhatsApp do responsável/i), { target: { value: "11966665555" } });
    fireEvent.change(screen.getByLabelText(/E-mail do responsável/i), { target: { value: "maria@exemplo.com" } });
    fireEvent.change(screen.getByLabelText(/Contato de emergência/i), { target: { value: "João, 11977776666" } });
    fireEvent.change(screen.getByLabelText(/Observações médicas/i), { target: { value: "Asma" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /Li e concordo/i }));
    enviarFormulario();

    fireEvent.click(await screen.findByRole("button", { name: "Fazer outra matrícula" }));

    for (const campo of [/Nome completo do aluno/i, /Data de nascimento/i, /CPF do aluno/i, /^WhatsApp(?! do)/i, /^E-mail$/i, /Contato de emergência/i, /Observações médicas/i]) {
      expect(screen.getByLabelText(campo)).toHaveValue("");
    }
    expect(screen.queryByLabelText(/E-mail do responsável/i)).not.toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: /Jiu-Jitsu Kids/i })).not.toBeChecked();
    expect(screen.getByRole("radio", { name: /Plano Mensal Livre/i })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: /Li e concordo/i })).not.toBeChecked();
    expect(grausCheios()).toBe(0);

    // Voltar a ser menor de idade não traz de volta os dados do responsável anterior.
    fireEvent.change(screen.getByLabelText(/Data de nascimento/i), { target: { value: `${anoAtual - 10}-05-15` } });
    for (const campo of [/Nome completo do responsável/i, /CPF do responsável/i, /WhatsApp do responsável/i, /E-mail do responsável/i]) {
      expect(await screen.findByLabelText(campo)).toHaveValue("");
    }

    // A segunda matrícula (adulto) sai só com os dados dela.
    preencherAdulto();
    fireEvent.click(screen.getByRole("checkbox", { name: /Li e concordo/i }));
    enviarFormulario();
    await waitFor(() => expect(enviar).toHaveBeenCalledTimes(2));
    expect(enviar.mock.calls[1][1]).toEqual({
      nome: "Ana Lima",
      cpf: undefined,
      data_nascimento: `${anoAtual - 30}-05-15`,
      telefone: "5511988887777",
      email: undefined,
      responsavel_nome: undefined,
      responsavel_cpf: undefined,
      responsavel_telefone: undefined,
      responsavel_email: undefined,
      contato_emergencia: undefined,
      observacoes_medicas: undefined,
      aceite_termo: true,
      plano_id: "plano-mensal",
      turma_ids: undefined,
    });
  });
});

describe("Telefone da matrícula (telefoneNacional)", () => {
  it("número nacional e com +55 dão o mesmo telefone", async () => {
    const { telefoneNacional } = await import("../pages/matricula/matricula-page");
    expect(telefoneNacional("11988887777")).toBe("(11) 98888-7777");
    expect(telefoneNacional("+55 11 98888-7777")).toBe("(11) 98888-7777");
    expect(telefoneNacional("+55 (11) 3333-4444")).toBe("(11) 3333-4444");
  });

  it("sem '+', 55 é sempre DDD: nada é cortado nem trocado, e o excesso é recusado", async () => {
    const { telefoneNacional, telefoneCompleto } = await import("../pages/matricula/matricula-page");
    expect(telefoneNacional("(55")).toBe("(55");
    expect(telefoneNacional("55999998888")).toBe("(55) 99999-8888");
    // Colagem parcial de um dígito no fim de um número com DDD 55.
    const parcial = telefoneNacional("(55) 99999-88887");
    expect(parcial).toBe("559999988887");
    expect(telefoneCompleto(parcial)).toBe(false);
    // 55 do país sem "+": fica visível e é recusado, em vez de adivinhado.
    const semMais = telefoneNacional("5511988887777");
    expect(semMais).toBe("5511988887777");
    expect(telefoneCompleto(semMais)).toBe(false);
    // Número de outro país não vira nacional.
    expect(telefoneCompleto(telefoneNacional("+1 415 555 0100"))).toBe(false);
  });

  it("o WhatsApp preenchido com +55 chega inteiro na matrícula", async () => {
    const enviar = vi.spyOn(supabaseLib, "submeterMatriculaOnline").mockResolvedValue({ sucesso: true, matricula_id: "m1" } as never);
    render(<MatriculaPage slug="honor-demo-a" />);
    await screen.findByText(ACADEMIA);
    const anoAtual = new Date().getFullYear();
    fireEvent.change(screen.getByLabelText(/Nome completo do aluno/i), { target: { value: "Ana Lima" } });
    fireEvent.change(screen.getByLabelText(/Data de nascimento/i), { target: { value: `${anoAtual - 30}-05-15` } });
    fireEvent.change(screen.getByLabelText(/^WhatsApp/i), { target: { value: "+55 11 98888-7777" } });
    expect(screen.getByLabelText(/^WhatsApp/i)).toHaveValue("(11) 98888-7777");
    fireEvent.click(screen.getByRole("checkbox", { name: /Li e concordo/i }));
    enviarFormulario();
    await waitFor(() => expect(enviar).toHaveBeenCalled());
    expect(enviar.mock.calls[0][1]).toMatchObject({ telefone: "5511988887777" });
    vi.restoreAllMocks();
  });
});

describe("Telefone da matrícula: campo e envio", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("os campos de WhatsApp não têm limite nativo de caracteres (a colagem com +55 chega inteira)", async () => {
    render(<MatriculaPage slug="honor-demo-a" />);
    await screen.findByText(ACADEMIA);
    const anoAtual = new Date().getFullYear();
    expect(screen.getByLabelText(/^WhatsApp(?! do)/i)).not.toHaveAttribute("maxLength");
    fireEvent.change(screen.getByLabelText(/Data de nascimento/i), { target: { value: `${anoAtual - 10}-05-15` } });
    expect(await screen.findByLabelText(/WhatsApp do responsável/i)).not.toHaveAttribute("maxLength");
  });

  it("WhatsApp incompleto não é enviado", async () => {
    const enviar = vi.spyOn(supabaseLib, "submeterMatriculaOnline").mockResolvedValue({ sucesso: true, matricula_id: "m1" } as never);
    render(<MatriculaPage slug="honor-demo-a" />);
    await screen.findByText(ACADEMIA);
    const anoAtual = new Date().getFullYear();
    fireEvent.change(screen.getByLabelText(/Nome completo do aluno/i), { target: { value: "Ana Lima" } });
    fireEvent.change(screen.getByLabelText(/Data de nascimento/i), { target: { value: `${anoAtual - 30}-05-15` } });
    fireEvent.change(screen.getByLabelText(/^WhatsApp/i), { target: { value: "119888877" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /Li e concordo/i }));
    enviarFormulario();

    expect(await screen.findByText(/Confira o WhatsApp:/)).toBeInTheDocument();
    expect(enviar).not.toHaveBeenCalled();
  });

  it("WhatsApp do responsável incompleto não é enviado; vazio pode", async () => {
    const enviar = vi.spyOn(supabaseLib, "submeterMatriculaOnline").mockResolvedValue({ sucesso: true, matricula_id: "m1" } as never);
    render(<MatriculaPage slug="honor-demo-a" />);
    await screen.findByText(ACADEMIA);
    const anoAtual = new Date().getFullYear();
    fireEvent.change(screen.getByLabelText(/Nome completo do aluno/i), { target: { value: "Pedro Souza" } });
    fireEvent.change(screen.getByLabelText(/Data de nascimento/i), { target: { value: `${anoAtual - 10}-05-15` } });
    fireEvent.change(screen.getByLabelText(/^WhatsApp(?! do)/i), { target: { value: "11988887777" } });
    fireEvent.change(await screen.findByLabelText(/Nome completo do responsável/i), { target: { value: "Maria Souza" } });
    fireEvent.change(screen.getByLabelText(/CPF do responsável/i), { target: { value: "11144477735" } });
    fireEvent.change(screen.getByLabelText(/WhatsApp do responsável/i), { target: { value: "1196666" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /Li e concordo/i }));
    enviarFormulario();
    expect(await screen.findByText(/Confira o WhatsApp do responsável/)).toBeInTheDocument();
    expect(enviar).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText(/WhatsApp do responsável/i), { target: { value: "" } });
    enviarFormulario();
    await waitFor(() => expect(enviar).toHaveBeenCalledTimes(1));
  });

  it("telefoneCompleto: 10 ou 11 dígitos", async () => {
    const { telefoneCompleto } = await import("../pages/matricula/matricula-page");
    expect(telefoneCompleto("(11) 3333-4444")).toBe(true);
    expect(telefoneCompleto("(55) 99999-8888")).toBe(true);
    expect(telefoneCompleto("(11) 98888-77")).toBe(false);
    expect(telefoneCompleto("")).toBe(false);
  });
});

describe("Telefone da matrícula: número longo demais", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    ["aluno", /^WhatsApp(?! do)/i, /Confira o WhatsApp:/],
    ["responsável", /WhatsApp do responsável/i, /Confira o WhatsApp do responsável/],
  ])("WhatsApp do %s com dígitos a mais não é enviado nem cortado", async (_quem, campo, mensagem) => {
    const enviar = vi.spyOn(supabaseLib, "submeterMatriculaOnline").mockResolvedValue({ sucesso: true, matricula_id: "m1" } as never);
    render(<MatriculaPage slug="honor-demo-a" />);
    await screen.findByText(ACADEMIA);
    const anoAtual = new Date().getFullYear();
    fireEvent.change(screen.getByLabelText(/Nome completo do aluno/i), { target: { value: "Pedro Souza" } });
    fireEvent.change(screen.getByLabelText(/Data de nascimento/i), { target: { value: `${anoAtual - 10}-05-15` } });
    fireEvent.change(screen.getByLabelText(/^WhatsApp(?! do)/i), { target: { value: "11988887777" } });
    fireEvent.change(await screen.findByLabelText(/Nome completo do responsável/i), { target: { value: "Maria Souza" } });
    fireEvent.change(screen.getByLabelText(/CPF do responsável/i), { target: { value: "11144477735" } });
    fireEvent.change(screen.getByLabelText(campo), { target: { value: "+1 415 555 0100 22" } });
    expect(screen.getByLabelText(campo)).toHaveValue("+1415555010022");
    fireEvent.click(screen.getByRole("checkbox", { name: /Li e concordo/i }));
    enviarFormulario();

    expect(await screen.findByText(mensagem)).toBeInTheDocument();
    expect(enviar).not.toHaveBeenCalled();
  });
});

describe("Telefone da matrícula: E.164 e erro junto do campo", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("os dois telefones vão em E.164 (55 + DDD + número), inclusive com DDD 55", async () => {
    const enviar = vi.spyOn(supabaseLib, "submeterMatriculaOnline").mockResolvedValue({ sucesso: true, matricula_id: "m1" } as never);
    render(<MatriculaPage slug="honor-demo-a" />);
    await screen.findByText(ACADEMIA);
    const anoAtual = new Date().getFullYear();
    fireEvent.change(screen.getByLabelText(/Nome completo do aluno/i), { target: { value: "Pedro Souza" } });
    fireEvent.change(screen.getByLabelText(/Data de nascimento/i), { target: { value: `${anoAtual - 10}-05-15` } });
    fireEvent.change(screen.getByLabelText(/^WhatsApp(?! do)/i), { target: { value: "55999998888" } });
    fireEvent.change(await screen.findByLabelText(/Nome completo do responsável/i), { target: { value: "Maria Souza" } });
    fireEvent.change(screen.getByLabelText(/CPF do responsável/i), { target: { value: "11144477735" } });
    fireEvent.change(screen.getByLabelText(/WhatsApp do responsável/i), { target: { value: "+55 11 3333-4444" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /Li e concordo/i }));
    enviarFormulario();

    await waitFor(() => expect(enviar).toHaveBeenCalled());
    expect(enviar.mock.calls[0][1]).toMatchObject({
      telefone: "5555999998888",
      responsavel_telefone: "551133334444",
    });
  });

  it.each([
    ["aluno", /^WhatsApp(?! do)/i, "telefoneErro"],
    ["responsável", /WhatsApp do responsável/i, "responsavelTelefoneErro"],
  ])("WhatsApp do %s recusado: o erro fica junto do campo e o foco vai para ele", async (_quem, campo, idErro) => {
    vi.spyOn(supabaseLib, "submeterMatriculaOnline").mockResolvedValue({ sucesso: true, matricula_id: "m1" } as never);
    render(<MatriculaPage slug="honor-demo-a" />);
    await screen.findByText(ACADEMIA);
    const anoAtual = new Date().getFullYear();
    fireEvent.change(screen.getByLabelText(/Nome completo do aluno/i), { target: { value: "Pedro Souza" } });
    fireEvent.change(screen.getByLabelText(/Data de nascimento/i), { target: { value: `${anoAtual - 10}-05-15` } });
    fireEvent.change(screen.getByLabelText(/^WhatsApp(?! do)/i), { target: { value: "11988887777" } });
    fireEvent.change(await screen.findByLabelText(/Nome completo do responsável/i), { target: { value: "Maria Souza" } });
    fireEvent.change(screen.getByLabelText(/CPF do responsável/i), { target: { value: "11144477735" } });
    fireEvent.change(screen.getByLabelText(campo), { target: { value: "5511988887777" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /Li e concordo/i }));
    enviarFormulario();

    const input = screen.getByLabelText(campo);
    await waitFor(() => expect(input).toHaveFocus());
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAttribute("aria-describedby", idErro);
    expect(document.getElementById(idErro)).toHaveTextContent(/sem o código do país/);

    // Corrigir o campo tira o erro.
    fireEvent.change(input, { target: { value: "11988887777" } });
    expect(document.getElementById(idErro)).toBeNull();
  });

  it("aviso geral (sem campo) recebe o foco", async () => {
    render(<MatriculaPage slug="honor-demo-a" />);
    await screen.findByText(ACADEMIA);
    fireEvent.change(screen.getByLabelText(/Nome completo do aluno/i), { target: { value: "Ana" } });
    fireEvent.submit(screen.getByRole("button", { name: "Enviar matrícula" }).closest("form")!);
    expect(await screen.findByRole("alert")).toHaveFocus();
  });
});

describe("Telefone da matrícula: DDD e formato", () => {
  it("telefoneCompleto exige DDD em uso e celular com 9 ou fixo de 2 a 5", async () => {
    const { telefoneCompleto } = await import("../pages/matricula/matricula-page");
    expect(telefoneCompleto("(11) 98888-7777")).toBe(true);
    expect(telefoneCompleto("(55) 99999-8888")).toBe(true);
    expect(telefoneCompleto("(21) 3333-4444")).toBe(true);
    expect(telefoneCompleto("(00) 00000-0000")).toBe(false);
    expect(telefoneCompleto("(20) 98888-7777")).toBe(false);
    expect(telefoneCompleto("(11) 88888-7777")).toBe(false);
    expect(telefoneCompleto("(11) 9888-7777")).toBe(false);
  });
});

describe("Maioridade: o banco (data da academia) prevalece", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("recusa menor_sem_responsavel mostra os campos do responsável, preserva o formulário e reenvia com eles", async () => {
    const enviar = vi
      .spyOn(supabaseLib, "submeterMatriculaOnline")
      .mockResolvedValueOnce({ sucesso: false, codigo: "menor_sem_responsavel", mensagem: "Menor sem responsável." } as never)
      .mockResolvedValueOnce({ sucesso: true, matricula_id: "m1" } as never);
    render(<MatriculaPage slug="honor-demo-a" />);
    await screen.findByText(ACADEMIA);

    // Para o navegador já fez 18 anos hoje.
    const hoje = new Date();
    const aniversario = `${hoje.getFullYear() - 18}-${String(hoje.getMonth() + 1).padStart(2, "0")}-${String(hoje.getDate()).padStart(2, "0")}`;
    fireEvent.change(screen.getByLabelText(/Nome completo do aluno/i), { target: { value: "Ana Lima" } });
    fireEvent.change(screen.getByLabelText(/Data de nascimento/i), { target: { value: aniversario } });
    fireEvent.change(screen.getByLabelText(/^WhatsApp(?! do)/i), { target: { value: "11988887777" } });
    expect(screen.queryByLabelText(/Nome completo do responsável/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox", { name: /Li e concordo/i }));
    enviarFormulario();

    // O banco, na data da academia, ainda vê 17 anos.
    expect(await screen.findByRole("alert")).toHaveTextContent(/responsável legal/);
    expect(await screen.findByLabelText(/Nome completo do responsável/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Nome completo do aluno/i)).toHaveValue("Ana Lima");

    fireEvent.change(screen.getByLabelText(/Nome completo do responsável/i), { target: { value: "Maria Lima" } });
    fireEvent.change(screen.getByLabelText(/CPF do responsável/i), { target: { value: "11144477735" } });
    enviarFormulario();
    await waitFor(() => expect(enviar).toHaveBeenCalledTimes(2));
    expect(enviar.mock.calls[1][1]).toMatchObject({ responsavel_nome: "Maria Lima", responsavel_cpf: "111.444.777-35" });
  });

  it("mudar a data de nascimento depois da recusa volta à conta local", async () => {
    vi.spyOn(supabaseLib, "submeterMatriculaOnline").mockResolvedValue(
      { sucesso: false, codigo: "menor_sem_responsavel", mensagem: "x" } as never
    );
    render(<MatriculaPage slug="honor-demo-a" />);
    await screen.findByText(ACADEMIA);
    const anoAtual = new Date().getFullYear();
    fireEvent.change(screen.getByLabelText(/Nome completo do aluno/i), { target: { value: "Ana Lima" } });
    fireEvent.change(screen.getByLabelText(/Data de nascimento/i), { target: { value: `${anoAtual - 30}-01-01` } });
    fireEvent.change(screen.getByLabelText(/^WhatsApp(?! do)/i), { target: { value: "11988887777" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /Li e concordo/i }));
    enviarFormulario();
    expect(await screen.findByLabelText(/Nome completo do responsável/i)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Data de nascimento/i), { target: { value: `${anoAtual - 31}-01-01` } });
    expect(screen.queryByLabelText(/Nome completo do responsável/i)).not.toBeInTheDocument();
  });
});

describe("Envio pendente: o formulário fica travado", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function preencherEEnviar() {
    render(<MatriculaPage slug="honor-demo-a" />);
    await screen.findByText(ACADEMIA);
    const hoje = new Date();
    const aniversario = `${hoje.getFullYear() - 18}-${String(hoje.getMonth() + 1).padStart(2, "0")}-${String(hoje.getDate()).padStart(2, "0")}`;
    fireEvent.change(screen.getByLabelText(/Nome completo do aluno/i), { target: { value: "Ana Lima" } });
    fireEvent.change(screen.getByLabelText(/Data de nascimento/i), { target: { value: aniversario } });
    fireEvent.change(screen.getByLabelText(/^WhatsApp(?! do)/i), { target: { value: "11988887777" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /Li e concordo/i }));
    enviarFormulario();
  }

  it("enquanto a resposta não chega, nenhum campo se edita; recusada, tudo volta a ser editável", async () => {
    let responder: (r: unknown) => void = () => {};
    vi.spyOn(supabaseLib, "submeterMatriculaOnline").mockImplementationOnce(
      () => new Promise((r) => (responder = r)) as never
    );
    await preencherEEnviar();

    expect(await screen.findByRole("button", { name: "Enviando..." })).toBeDisabled();
    for (const campo of [/Data de nascimento/i, /^WhatsApp(?! do)/i, /Nome completo do aluno/i, /Observações médicas/i]) {
      expect(screen.getByLabelText(campo)).toBeDisabled();
    }
    expect(screen.getByRole("checkbox", { name: /Muay Thai Fundamental/i })).toBeDisabled();
    expect(screen.getByRole("checkbox", { name: /Li e concordo/i })).toBeDisabled();

    responder({ sucesso: false, codigo: "menor_sem_responsavel", mensagem: "x" });
    expect(await screen.findByLabelText(/Nome completo do responsável/i)).toBeEnabled();
    expect(screen.getByLabelText(/Data de nascimento/i)).toBeEnabled();
    expect(screen.getByRole("button", { name: "Enviar matrícula" })).toBeEnabled();
  });

  it("a recusa por responsável vale só para a data recusada: trocar a data tira a exigência", async () => {
    vi.spyOn(supabaseLib, "submeterMatriculaOnline").mockResolvedValueOnce(
      { sucesso: false, codigo: "menor_sem_responsavel", mensagem: "x" } as never
    );
    await preencherEEnviar();
    expect(await screen.findByLabelText(/Nome completo do responsável/i)).toBeInTheDocument();

    const adulto = `${new Date().getFullYear() - 30}-01-01`;
    fireEvent.change(screen.getByLabelText(/Data de nascimento/i), { target: { value: adulto } });
    expect(screen.queryByLabelText(/Nome completo do responsável/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
