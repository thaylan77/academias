import { describe, it, expect, beforeEach, vi } from "vitest";
import { act, render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { PainelApp } from "../pages/painel/painel-app";
import * as painel from "../lib/painel";
import * as convites from "../lib/convites";
import * as equipe from "../lib/equipe";
import { AcademiaDoMembro } from "../lib/painel";

const A: AcademiaDoMembro = { academia_id: "a", nome: "Academia Alpha", slug: "alpha", papel: "dono", ativa: true, fuso: "America/Fortaleza" };
const B: AcademiaDoMembro = { academia_id: "b", nome: "Academia Beta", slug: "beta", papel: "professor", ativa: false, fuso: "America/Fortaleza" };

function abrir(caminho: string) {
  window.history.pushState({}, "", caminho);
}

describe("Painel da equipe: entrada e escolha de academia", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(convites, "enviarLinkPara").mockImplementation(async (email) => ({ sucesso: true, email }));
    localStorage.clear();
    abrir("/painel");
  });

  it("sem sessão, mostra o login; login sem academia mostra a recusa", async () => {
    vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([]);
    vi.spyOn(painel, "entrarNoPainel").mockResolvedValue({
      sucesso: false,
      mensagem: "Este login não faz parte da equipe de nenhuma academia.",
    });
    render(<PainelApp />);

    await waitFor(() => expect(screen.getByText("Painel da equipe")).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText("E-mail"), { target: { value: "x@a.test" } });
    fireEvent.change(screen.getByLabelText("Senha"), { target: { value: "senha" } });
    fireEvent.click(screen.getByRole("button", { name: "Entrar" }));

    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("Este login não faz parte da equipe de nenhuma academia.")
    );
  });

  it("com uma academia só, entra direto e a URL ganha o slug", async () => {
    vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([A]);
    render(<PainelApp />);

    await waitFor(() => expect(screen.getByRole("heading", { name: "Academia Alpha" })).toBeInTheDocument());
    expect(window.location.pathname).toBe("/painel/alpha");
    expect(screen.queryByText(/Trocar de academia/)).not.toBeInTheDocument();
  });

  it("com várias, pergunta; a escolha fica guardada para a próxima vez", async () => {
    vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([A, B]);
    const { unmount } = render(<PainelApp />);

    await waitFor(() => expect(screen.getByText("Em qual academia você quer entrar?")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /Academia Beta/ }));

    await waitFor(() => expect(screen.getByRole("heading", { name: "Academia Beta" })).toBeInTheDocument());
    expect(window.location.pathname).toBe("/painel/beta");
    unmount();

    // Voltando ao painel sem slug, abre a guardada.
    abrir("/painel");
    render(<PainelApp />);
    await waitFor(() => expect(screen.getByRole("heading", { name: "Academia Beta" })).toBeInTheDocument());
  });

  it("login pelo formulário repassa e-mail e senha e abre a academia", async () => {
    // Sem sessão na carga inicial; depois do login, a carga normal relê.
    vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValueOnce([]).mockResolvedValue([A]);
    const entrar = vi
      .spyOn(painel, "entrarNoPainel")
      .mockResolvedValue({ sucesso: true, academias: [A], usuarioId: "user-a" });
    render(<PainelApp />);

    await waitFor(() => expect(screen.getByText("Painel da equipe")).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText("E-mail"), { target: { value: "  dono@a.test " } });
    fireEvent.change(screen.getByLabelText("Senha"), { target: { value: "segredo" } });
    fireEvent.click(screen.getByRole("button", { name: "Entrar" }));

    await waitFor(() => expect(screen.getByRole("heading", { name: "Academia Alpha" })).toBeInTheDocument());
    expect(entrar).toHaveBeenCalledWith("dono@a.test", "segredo", expect.anything());
    expect(window.location.pathname).toBe("/painel/alpha");
  });

  it("login pelo formulário passa pela verificação de renovação: sem a resposta do banco, não abre a academia", async () => {
    vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([]);
    vi.spyOn(painel, "entrarNoPainel").mockResolvedValue({ sucesso: true, academias: [A], usuarioId: "user-a" });
    // Carga inicial (sem sessão) segue; depois do login, o banco não responde
    // sobre a renovação (por exemplo, sem a função: PGRST202).
    const renovar = vi.spyOn(convites, "renovarSeFaltar").mockResolvedValueOnce(true).mockResolvedValue(false);
    render(<PainelApp />);

    await waitFor(() => expect(screen.getByText("Painel da equipe")).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText("E-mail"), { target: { value: "dono@a.test" } });
    fireEvent.change(screen.getByLabelText("Senha"), { target: { value: "segredo" } });
    fireEvent.click(screen.getByRole("button", { name: "Entrar" }));

    expect(await screen.findByText(/A sua sessão ainda não foi atualizada/)).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Academia Alpha" })).not.toBeInTheDocument();
    expect(renovar).toHaveBeenCalledTimes(2);
  });

  it("login pelo formulário abre pela lista relida depois da verificação, não pela do cliente isolado", async () => {
    // O cliente isolado viu A; rebaixado no meio, a releitura não traz mais nada.
    vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([]);
    vi.spyOn(painel, "entrarNoPainel").mockResolvedValue({ sucesso: true, academias: [A], usuarioId: "user-a" });
    vi.spyOn(painel, "usuarioDaSessao").mockResolvedValueOnce(null).mockResolvedValue("user-a");
    render(<PainelApp />);

    await waitFor(() => expect(screen.getByText("Painel da equipe")).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText("E-mail"), { target: { value: "dono@a.test" } });
    fireEvent.change(screen.getByLabelText("Senha"), { target: { value: "segredo" } });
    fireEvent.click(screen.getByRole("button", { name: "Entrar" }));

    expect(await screen.findByText("Você ainda não faz parte de nenhuma equipe")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Academia Alpha" })).not.toBeInTheDocument();
  });

  it("troca de academia sem sair, inclusive entrando pela guardada em /painel", async () => {
    vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([A, B]);
    localStorage.setItem("honorteam.painel.academia", "alpha");
    abrir("/painel");
    render(<PainelApp />);

    await waitFor(() => expect(screen.getByRole("heading", { name: "Academia Alpha" })).toBeInTheDocument());
    expect(window.location.pathname).toBe("/painel/alpha");
    fireEvent.click(screen.getByRole("button", { name: /Trocar de academia/ }));

    await waitFor(() => expect(screen.getByText("Em qual academia você quer entrar?")).toBeInTheDocument());
    expect(screen.queryByRole("heading", { name: "Academia Alpha" })).not.toBeInTheDocument();
    expect(window.location.pathname).toBe("/painel");
    expect(localStorage.getItem("honorteam.painel.academia")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Academia Beta/ }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Academia Beta" })).toBeInTheDocument());
    expect(window.location.pathname).toBe("/painel/beta");
    expect(localStorage.getItem("honorteam.painel.academia")).toBe("beta");
    expect(screen.getByText(/Você entrou como/)).toHaveTextContent("Professor");
  });

  it("usuário da academia A não abre o painel da B trocando a URL", async () => {
    vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([A]);
    abrir("/painel/beta");
    render(<PainelApp />);

    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("Você não faz parte da equipe da academia beta")
    );
    expect(screen.queryByRole("navigation", { name: "Menu do painel" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Academia Alpha" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Ver minhas academias" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Academia Alpha" })).toBeInTheDocument());
    expect(window.location.pathname).toBe("/painel/alpha");
  });

  it("academia suspensa ou com teste vencido mostra o aviso de só leitura", async () => {
    vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([B]);
    render(<PainelApp />);

    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("Você pode consultar os dados, mas não alterar")
    );
  });

  it("o menu mostra só o que o papel pode ver; seção proibida pela URL cai no início", async () => {
    vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([B]);
    abrir("/painel/beta/cobrancas");
    render(<PainelApp />);

    const menu = await screen.findByRole("navigation", { name: "Menu do painel" });
    const itens = within(menu).getAllByRole("link").map((l) => l.textContent);
    expect(itens).toEqual(["Início", "Alunos", "Turmas", "Graduações"]);
    expect(within(menu).getByRole("link", { name: "Início" })).toHaveAttribute("aria-current", "page");
    // A seção de cobranças não chega a montar (a URL cai no início).
    expect(await screen.findByText("Escolha uma seção no menu.")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Cobranças" })).not.toBeInTheDocument();
    await waitFor(() => expect(window.location.pathname).toBe("/painel/beta"));
  });

  it("voltar do navegador muda a seção na tela", async () => {
    vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([A]);
    abrir("/painel/alpha/alunos");
    render(<PainelApp />);

    const menu = await screen.findByRole("navigation", { name: "Menu do painel" });
    fireEvent.click(within(menu).getByRole("link", { name: "Turmas" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Turmas" })).toBeInTheDocument());

    window.history.pushState({}, "", "/painel/alpha/alunos");
    fireEvent(window, new PopStateEvent("popstate"));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Alunos" })).toBeInTheDocument());
  });

  it("Ctrl+clique no menu fica com o navegador (nova aba), sem navegar aqui", async () => {
    vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([A]);
    abrir("/painel/alpha");
    render(<PainelApp />);

    const menu = await screen.findByRole("navigation", { name: "Menu do painel" });
    const turmas = within(menu).getByRole("link", { name: "Turmas" });
    expect(turmas).toHaveAttribute("href", "/painel/alpha/turmas");
    // Depois do React: anota se o painel cancelou o clique e impede o jsdom de navegar.
    let canceladoPeloPainel: boolean | null = null;
    const depois = (e: Event) => {
      canceladoPeloPainel = e.defaultPrevented;
      e.preventDefault();
    };
    window.addEventListener("click", depois);
    fireEvent.click(turmas, { ctrlKey: true });
    window.removeEventListener("click", depois);
    expect(canceladoPeloPainel).toBe(false);
    expect(window.location.pathname).toBe("/painel/alpha");
  });

  it("se a sessão pode ter ficado guardada, não finge que saiu: esconde a academia e pede nova tentativa", async () => {
    vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([A]);
    const sair = vi.spyOn(painel, "sairDoPainel").mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    localStorage.setItem("honorteam.painel.academia", "alpha");
    render(<PainelApp />);

    await waitFor(() => expect(screen.getByRole("heading", { name: "Academia Alpha" })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /Sair/ }));

    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("Não foi possível encerrar a sessão neste aparelho")
    );
    expect(screen.queryByText("Painel da equipe")).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Academia Alpha" })).not.toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Menu do painel" })).not.toBeInTheDocument();
    expect(localStorage.getItem("honorteam.painel.academia")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Tentar sair de novo" }));
    await waitFor(() => expect(screen.getByText("Painel da equipe")).toBeInTheDocument());
    expect(sair).toHaveBeenCalledTimes(2);
  });

  it("sessão guardada que não deu para confirmar: sem dados nem formulário; tenta de novo ou sai", async () => {
    const listar = vi
      .spyOn(painel, "listarMinhasAcademias")
      .mockRejectedValueOnce(Object.assign(new Error("Failed to fetch"), { name: "AuthRetryableFetchError" }))
      .mockResolvedValueOnce([A]);
    render(<PainelApp />);

    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("Não foi possível confirmar a sua sessão")
    );
    expect(screen.queryByText("Painel da equipe")).not.toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Menu do painel" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Academia Alpha" })).toBeInTheDocument());
    expect(listar).toHaveBeenCalledTimes(2);
  });

  it("sessão que não deu para confirmar: 'Sair deste aparelho' encerra (ou avisa que não conseguiu)", async () => {
    vi.spyOn(painel, "listarMinhasAcademias").mockRejectedValue(new Error("Failed to fetch"));
    const sair = vi.spyOn(painel, "sairDoPainel").mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    render(<PainelApp />);

    await waitFor(() => expect(screen.getByRole("button", { name: "Sair deste aparelho" })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Sair deste aparelho" }));
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("Não foi possível encerrar a sessão neste aparelho")
    );
    fireEvent.click(screen.getByRole("button", { name: "Tentar sair de novo" }));
    await waitFor(() => expect(screen.getByText("Painel da equipe")).toBeInTheDocument());
    expect(sair).toHaveBeenCalledTimes(2);
  });

  it("saída em outra aba leva esta aba ao login", async () => {
    let avisar: (id: string | null, sessao?: string | null) => void = () => {};
    vi.spyOn(painel, "observarSessao").mockImplementation((cb) => {
      avisar = (id, sessao) => cb(id, sessao === undefined ? (id ? `s-${id}` : null) : sessao);
      cb("user-a", "s-user-a");
      return () => {};
    });
    vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([A]);
    render(<PainelApp />);

    await waitFor(() => expect(screen.getByRole("heading", { name: "Academia Alpha" })).toBeInTheDocument());
    act(() => avisar(null));
    await waitFor(() => expect(screen.getByText("Painel da equipe")).toBeInTheDocument());
    expect(screen.queryByRole("heading", { name: "Academia Alpha" })).not.toBeInTheDocument();
  });

  it("troca de usuário em outra aba recarrega academias e papel; resposta atrasada do anterior é descartada", async () => {
    let avisar: (id: string | null, sessao?: string | null) => void = () => {};
    vi.spyOn(painel, "observarSessao").mockImplementation((cb) => {
      avisar = (id, sessao) => cb(id, sessao === undefined ? (id ? `s-${id}` : null) : sessao);
      cb("dono-a", "s-dono-a");
      return () => {};
    });
    let soltarAntiga: (v: AcademiaDoMembro[]) => void = () => {};
    vi.spyOn(painel, "listarMinhasAcademias")
      .mockImplementationOnce(() => new Promise((r) => (soltarAntiga = r)))
      .mockResolvedValueOnce([B]);
    render(<PainelApp />);

    // Carga do dono ainda pendente quando o login troca para o professor.
    act(() => avisar("professor-b"));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Academia Beta" })).toBeInTheDocument());

    await act(async () => soltarAntiga([A]));
    expect(screen.getByRole("heading", { name: "Academia Beta" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Academia Alpha" })).not.toBeInTheDocument();
    const menu = screen.getByRole("navigation", { name: "Menu do painel" });
    expect(within(menu).queryByRole("link", { name: "Cobranças" })).not.toBeInTheDocument();
  });

  describe("login pelo formulário ainda pendente quando a sessão muda", () => {
    // Imita entrarNoPainel: consulta os vínculos (pendente até `concluirA`),
    // pergunta se pode gravar a sessão, grava (avisando SIGNED_IN) e confere de novo.
    async function comLoginPendente() {
      let avisar: (id: string | null, sessao?: string | null) => void = () => {};
      vi.spyOn(painel, "observarSessao").mockImplementation((cb) => {
        avisar = (id, sessao) => cb(id, sessao === undefined ? (id ? `s-${id}` : null) : sessao);
        cb(null, null);
        return () => {};
      });
      // Carga inicial sem sessão; a carga normal depois do login relê com A.
      const listar = vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValueOnce([]).mockResolvedValue([A]);
      const gravadas: string[] = [];
      let concluirA: () => Promise<void> = async () => {};
      vi.spyOn(painel, "entrarNoPainel").mockImplementation(
        (_email, _senha, controle) =>
          new Promise((resolve) => {
            concluirA = async () => {
              const mudou = { sucesso: false as const, mensagem: "A sessão deste navegador mudou em outra aba. Entre de novo." };
              if (!controle!.podePublicar("dono-a")) return resolve(mudou);
              gravadas.push("dono-a");
              avisar("dono-a"); // SIGNED_IN da própria gravação
              resolve(controle!.continuaValida() ? { sucesso: true, academias: [A], usuarioId: "dono-a" } : mudou);
            };
          })
      );
      render(<PainelApp />);

      await waitFor(() => expect(screen.getByText("Painel da equipe")).toBeInTheDocument());
      fireEvent.change(screen.getByLabelText("E-mail"), { target: { value: "dono@a.test" } });
      fireEvent.change(screen.getByLabelText("Senha"), { target: { value: "senha" } });
      fireEvent.click(screen.getByRole("button", { name: "Entrar" }));
      await waitFor(() => expect(screen.getByRole("button", { name: "Entrando..." })).toBeInTheDocument());
      return { avisar: (id: string | null) => act(() => avisar(id)), listar, gravadas, concluirA: () => act(concluirA) };
    }

    it("B entra e sai em outra aba: a tentativa de A não grava a sessão nem mostra academias", async () => {
      const { avisar, listar, gravadas, concluirA } = await comLoginPendente();
      // B sem academias, e sem sessão depois da saída: nenhuma lista.
      listar.mockResolvedValue([]);

      avisar("professor-b");
      avisar(null);
      await waitFor(() => expect(screen.getByText("Painel da equipe")).toBeInTheDocument());
      await concluirA();

      expect(gravadas).toEqual([]);
      expect(screen.queryByRole("heading", { name: "Academia Alpha" })).not.toBeInTheDocument();
    });

    it("B entra em outra aba: A não grava por cima de B, e a tela mostra B", async () => {
      const { avisar, listar, gravadas, concluirA } = await comLoginPendente();
      listar.mockResolvedValue([B]);

      avisar("professor-b");
      await waitFor(() => expect(screen.getByRole("heading", { name: "Academia Beta" })).toBeInTheDocument());
      await concluirA();

      expect(gravadas).toEqual([]);
      expect(screen.getByRole("heading", { name: "Academia Beta" })).toBeInTheDocument();
      expect(screen.queryByRole("heading", { name: "Academia Alpha" })).not.toBeInTheDocument();
    });

    it("B entra e a consulta de A termina no mesmo tique (antes da recarga): A não grava", async () => {
      const { avisar, listar, gravadas, concluirA } = await comLoginPendente();
      listar.mockResolvedValue([B]);

      avisar("professor-b");
      await concluirA(); // sem esperar o setTimeout da recarga

      expect(gravadas).toEqual([]);
      // Deixa a recarga de B terminar aqui, sem vazar para o próximo teste.
      await waitFor(() => expect(screen.getByRole("heading", { name: "Academia Beta" })).toBeInTheDocument());
    });

    it("sem mudança: grava, e o SIGNED_IN da própria tentativa não recarrega nem descarta", async () => {
      const { listar, gravadas, concluirA } = await comLoginPendente();

      await concluirA();

      expect(gravadas).toEqual(["dono-a"]);
      await waitFor(() => expect(screen.getByRole("heading", { name: "Academia Alpha" })).toBeInTheDocument());
      // A carga inicial e a carga normal do próprio login (o SIGNED_IN dela não recarrega).
      expect(listar).toHaveBeenCalledTimes(2);
    });
  });

  it("tentativa que gravou a sessão e não conseguiu desfazê-la vai para 'Tentar sair de novo'", async () => {
    vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([]);
    vi.spyOn(painel, "entrarNoPainel").mockResolvedValue({
      sucesso: false,
      mensagem: "A sessão deste navegador mudou em outra aba. Entre de novo.",
      sessaoPodeTerFicado: true,
    });
    const sair = vi.spyOn(painel, "sairDoPainel").mockResolvedValue(true);
    render(<PainelApp />);

    await waitFor(() => expect(screen.getByText("Painel da equipe")).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText("E-mail"), { target: { value: "x@a.test" } });
    fireEvent.change(screen.getByLabelText("Senha"), { target: { value: "senha" } });
    fireEvent.click(screen.getByRole("button", { name: "Entrar" }));

    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("Não foi possível encerrar a sessão neste aparelho")
    );
    expect(screen.queryByText("Painel da equipe")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Tentar sair de novo" }));
    await waitFor(() => expect(screen.getByText("Painel da equipe")).toBeInTheDocument());
    expect(sair).toHaveBeenCalledTimes(1);
  });

  it("recusa do formulário mostra a mensagem", async () => {
    vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([]);
    vi.spyOn(painel, "entrarNoPainel").mockResolvedValue({
      sucesso: false,
      mensagem: "Este login não faz parte da equipe de nenhuma academia.",
    });
    render(<PainelApp />);

    await waitFor(() => expect(screen.getByText("Painel da equipe")).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText("E-mail"), { target: { value: "totem@a.test" } });
    fireEvent.change(screen.getByLabelText("Senha"), { target: { value: "senha" } });
    fireEvent.click(screen.getByRole("button", { name: "Entrar" }));

    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("Este login não faz parte da equipe de nenhuma academia.")
    );
  });

  it("navega pelo menu e a URL acompanha", async () => {
    vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([A]);
    abrir("/painel/alpha");
    render(<PainelApp />);

    const menu = await screen.findByRole("navigation", { name: "Menu do painel" });
    fireEvent.click(within(menu).getByRole("link", { name: "Turmas" }));
    await waitFor(() => expect(window.location.pathname).toBe("/painel/alpha/turmas"));
    expect(await screen.findByRole("heading", { name: "Turmas" })).toBeInTheDocument();
  });

  it("sair volta ao login e esquece a escolha", async () => {
    vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([A, B]);
    const sair = vi.spyOn(painel, "sairDoPainel").mockResolvedValue(true);
    localStorage.setItem("honorteam.painel.academia", "alpha");
    render(<PainelApp />);

    await waitFor(() => expect(screen.getByRole("heading", { name: "Academia Alpha" })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /Sair/ }));

    await waitFor(() => expect(screen.getByText("Painel da equipe")).toBeInTheDocument());
    expect(sair).toHaveBeenCalled();
    expect(localStorage.getItem("honorteam.painel.academia")).toBeNull();
    expect(window.location.pathname).toBe("/painel");
  });
});

describe("Painel da equipe: convites", () => {
  const CONVITE: convites.MeuConvite = {
    convite_id: "c1", academia_id: "a", academia_nome: "Academia Alpha", papel: "professor", expira_em: "2026-12-09T15:00:00Z",
    academia_ativa: true,
  };

  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(convites, "enviarLinkPara").mockImplementation(async (email) => ({ sucesso: true, email }));
    localStorage.clear();
    abrir("/painel");
    vi.spyOn(convites, "listarMeusConvites").mockResolvedValue([]);
  });

  it("login sem academia não cai no formulário: mostra o aviso e leva aos convites", async () => {
    vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([]);
    vi.spyOn(painel, "usuarioDaSessao").mockResolvedValue("user-novo");
    vi.spyOn(convites, "listarMeusConvites").mockResolvedValue([CONVITE]);
    vi.spyOn(convites, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: false });
    render(<PainelApp />);

    expect(await screen.findByRole("heading", { name: "Você ainda não faz parte de nenhuma equipe" })).toBeInTheDocument();
    expect(screen.queryByText("Painel da equipe")).not.toBeInTheDocument();
    expect(await screen.findByRole("link", { name: "Convites (1)" })).toHaveAttribute("href", "/painel/convites");

    fireEvent.click(screen.getByRole("link", { name: "Ver seus convites" }));
    expect(await screen.findByText("Academia Alpha quer você na equipe como professor.")).toBeInTheDocument();
    expect(window.location.pathname).toBe("/painel/convites");
  });

  it("/painel/convites sem sessão mostra a tela de convites, não o login, e não oferece Sair", async () => {
    vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([]);
    vi.spyOn(painel, "usuarioDaSessao").mockResolvedValue(null);
    vi.spyOn(convites, "situacaoDaConta").mockResolvedValue({ sessao: false });
    abrir("/painel/convites");
    render(<PainelApp />);

    expect(await screen.findByText(/abra o link que chegou no seu e-mail/)).toBeInTheDocument();
    expect(screen.queryByText("Painel da equipe")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Sair/ })).not.toBeInTheDocument();
  });

  it("/painel/convites de quem já é da equipe não vira academia de slug convites", async () => {
    vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([A]);
    vi.spyOn(convites, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: false });
    vi.spyOn(convites, "listarMeusConvites").mockResolvedValue([{ ...CONVITE, academia_id: "b", academia_nome: "Academia Beta" }]);
    abrir("/painel/convites");
    render(<PainelApp />);

    expect(await screen.findByText("Academia Beta quer você na equipe como professor.")).toBeInTheDocument();
    expect(screen.queryByText(/Você não faz parte da equipe da academia/)).not.toBeInTheDocument();
    expect(window.location.pathname).toBe("/painel/convites");
  });

  it("depois do aceite, recarrega as academias e abre a aceita", async () => {
    const listar = vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValueOnce([]).mockResolvedValue([A, B]);
    vi.spyOn(painel, "usuarioDaSessao").mockResolvedValue("user-novo");
    vi.spyOn(convites, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: false });
    vi.spyOn(convites, "listarMeusConvites").mockResolvedValue([{ ...CONVITE, academia_id: "b", academia_nome: "Academia Beta" }]);
    vi.spyOn(convites, "aceitarConvite").mockResolvedValue({ sucesso: true, sessaoRenovada: true });
    abrir("/painel/convites");
    render(<PainelApp />);

    fireEvent.click(await screen.findByRole("button", { name: /^Aceitar o convite/ }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Academia Beta" })).toBeInTheDocument());
    expect(window.location.pathname).toBe("/painel/beta");
    expect(localStorage.getItem("honorteam.painel.academia")).toBe("beta");
    expect(listar).toHaveBeenCalledTimes(2);
  });

  it("o cabeçalho mostra os convites pendentes de quem já está numa academia", async () => {
    vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([A]);
    vi.spyOn(convites, "listarMeusConvites").mockResolvedValue([CONVITE, { ...CONVITE, convite_id: "c2" }]);
    render(<PainelApp />);

    expect(await screen.findByRole("link", { name: "Convites (2)" })).toBeInTheDocument();
  });

  it("Equipe aparece no menu só para dono e admin e abre a seção", async () => {
    vi.spyOn(equipe, "listarEquipe").mockResolvedValue([]);
    vi.spyOn(equipe, "listarConvitesPendentes").mockResolvedValue([]);
    vi.spyOn(painel, "usuarioDaSessao").mockResolvedValue("user-a");
    vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([A, B]);
    abrir("/painel/alpha/equipe");
    const { unmount } = render(<PainelApp />);

    const menu = await screen.findByRole("navigation", { name: "Menu do painel" });
    expect(within(menu).getByRole("link", { name: "Equipe" })).toHaveAttribute("aria-current", "page");
    expect(await screen.findByRole("heading", { name: "Equipe" })).toBeInTheDocument();
    unmount();

    // Professor na B: sem o item, e a URL da seção cai no início.
    abrir("/painel/beta/equipe");
    render(<PainelApp />);
    const menuB = await screen.findByRole("navigation", { name: "Menu do painel" });
    expect(within(menuB).queryByRole("link", { name: "Equipe" })).not.toBeInTheDocument();
    await waitFor(() => expect(window.location.pathname).toBe("/painel/beta"));
  });

  it("/painel/convites abre mesmo quando as academias não carregam", async () => {
    vi.spyOn(painel, "listarMinhasAcademias").mockRejectedValue(new Error("rede"));
    vi.spyOn(convites, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: false });
    vi.spyOn(convites, "listarMeusConvites").mockResolvedValue([CONVITE]);
    abrir("/painel/convites");
    render(<PainelApp />);

    expect(await screen.findByText("Academia Alpha quer você na equipe como professor.")).toBeInTheDocument();
  });

  it("o contador do cabeçalho é relido ao voltar dos convites", async () => {
    vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([A]);
    vi.spyOn(convites, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: false });
    vi.spyOn(convites, "listarMeusConvites").mockResolvedValue([CONVITE]);
    abrir("/painel/alpha");
    render(<PainelApp />);

    fireEvent.click(await screen.findByRole("link", { name: "Convites (1)" }));
    expect(await screen.findByText("Academia Alpha quer você na equipe como professor.")).toBeInTheDocument();
    vi.spyOn(convites, "listarMeusConvites").mockResolvedValue([]);
    fireEvent.click(screen.getByRole("button", { name: "Ir para o painel" }));

    await waitFor(() => expect(screen.getByRole("heading", { name: "Academia Alpha" })).toBeInTheDocument());
    await waitFor(() => expect(screen.queryByRole("link", { name: /Convites \(/ })).not.toBeInTheDocument());
  });

  it("Ir para o painel relê as academias em vez de voltar à lista de antes", async () => {
    const listar = vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValueOnce([A]).mockResolvedValue([A, B]);
    vi.spyOn(convites, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: false });
    abrir("/painel/convites");
    render(<PainelApp />);

    fireEvent.click(await screen.findByRole("button", { name: "Ir para o painel" }));
    await waitFor(() => expect(listar).toHaveBeenCalledTimes(2));
    expect(window.location.pathname).not.toBe("/painel/convites");
  });

  it("aceite que termina depois da troca de login em outra aba não abre a academia", async () => {
    let avisar: (id: string | null, sessao?: string | null) => void = () => {};
    vi.spyOn(painel, "observarSessao").mockImplementation((cb) => {
      avisar = (id, sessao) => cb(id, sessao === undefined ? (id ? `s-${id}` : null) : sessao);
      cb("convidado", "s-convidado");
      return () => {};
    });
    vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValueOnce([]).mockResolvedValue([B]);
    vi.spyOn(painel, "usuarioDaSessao").mockResolvedValue("convidado");
    vi.spyOn(convites, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: false });
    vi.spyOn(convites, "listarMeusConvites").mockResolvedValue([{ ...CONVITE, academia_id: "b", academia_nome: "Academia Beta" }]);
    let soltar: (r: convites.Resultado) => void = () => {};
    vi.spyOn(convites, "aceitarConvite").mockImplementation(() => new Promise((r) => (soltar = r)));
    abrir("/painel/convites");
    render(<PainelApp />);

    fireEvent.click(await screen.findByRole("button", { name: /^Aceitar o convite/ }));
    act(() => avisar("outra-pessoa"));
    await act(async () => soltar({ sucesso: true, sessaoRenovada: true }));

    expect(window.location.pathname).toBe("/painel/convites");
    expect(screen.queryByText("Abrindo a academia...")).not.toBeInTheDocument();
  });

  // Voltar do navegador: o caminho muda sem passar pelos botões da tela.
  const voltarPara = (caminho: string) =>
    act(() => {
      window.history.pushState({}, "", caminho);
      window.dispatchEvent(new PopStateEvent("popstate"));
    });

  it("Voltar com a renovação pendente depois da senha renova a sessão antes de reler as academias", async () => {
    const listar = vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([A]);
    vi.spyOn(convites, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: true });
    vi.spyOn(convites, "listarMeusConvites").mockResolvedValue([CONVITE]);
    vi.spyOn(convites, "definirSenha").mockResolvedValue({ sucesso: true, sessaoRenovada: false });
    const renovar = vi.spyOn(convites, "renovarSeFaltar").mockResolvedValue(true);
    abrir("/painel/alpha");
    render(<PainelApp />);

    fireEvent.click(await screen.findByRole("link", { name: "Convites (1)" }));
    fireEvent.change(await screen.findByLabelText("Senha"), { target: { value: "senha-forte-1" } });
    fireEvent.change(screen.getByLabelText("Repita a senha"), { target: { value: "senha-forte-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar senha" }));
    expect(await screen.findByText(/Senha salva, mas a sua sessão/)).toBeInTheDocument();
    // A carga inicial do painel já conferiu uma vez; a da senha vem depois.
    const renovacoes = renovar.mock.calls.length;
    const antes = listar.mock.calls.length;

    voltarPara("/painel/alpha");
    await waitFor(() => expect(listar.mock.calls.length).toBeGreaterThan(antes));
    expect(renovar.mock.calls.length).toBeGreaterThan(renovacoes);
    expect(renovar.mock.invocationCallOrder[renovacoes]).toBeLessThan(listar.mock.invocationCallOrder[antes]);
    expect(await screen.findByRole("heading", { name: "Academia Alpha" })).toBeInTheDocument();
  });

  it("Voltar durante a carga depois do aceite: a resposta atrasada não leva à academia aceita", async () => {
    let soltar: (v: AcademiaDoMembro[]) => void = () => {};
    vi.spyOn(painel, "listarMinhasAcademias")
      .mockResolvedValueOnce([A])
      .mockImplementationOnce(() => new Promise((r) => (soltar = r)))
      .mockResolvedValue([A]);
    vi.spyOn(convites, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: false });
    vi.spyOn(convites, "listarMeusConvites").mockResolvedValue([{ ...CONVITE, academia_id: "b", academia_nome: "Academia Beta" }]);
    vi.spyOn(convites, "aceitarConvite").mockResolvedValue({ sucesso: true, sessaoRenovada: true });
    const renovar = vi.spyOn(convites, "renovarSessao").mockResolvedValue(true);
    abrir("/painel/convites");
    render(<PainelApp />);

    fireEvent.click(await screen.findByRole("button", { name: /^Aceitar o convite/ }));
    expect(await screen.findByText("Abrindo a academia...")).toBeInTheDocument();
    voltarPara("/painel/alpha");
    expect(await screen.findByRole("heading", { name: "Academia Alpha" })).toBeInTheDocument();

    await act(async () => soltar([A, B]));
    expect(window.location.pathname).toBe("/painel/alpha");
    expect(renovar).not.toHaveBeenCalled();
  });

  it("Voltar com a renovação falhando não abre o painel: pede para atualizar a sessão", async () => {
    const listar = vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([A]);
    vi.spyOn(convites, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: true });
    vi.spyOn(convites, "listarMeusConvites").mockResolvedValue([CONVITE]);
    vi.spyOn(convites, "definirSenha").mockResolvedValue({ sucesso: true, sessaoRenovada: false });
    const renovar = vi.spyOn(convites, "renovarSeFaltar")
      .mockResolvedValueOnce(true) // carga inicial do painel
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(false)
      .mockResolvedValue(true);
    abrir("/painel/alpha");
    render(<PainelApp />);

    fireEvent.click(await screen.findByRole("link", { name: "Convites (1)" }));
    fireEvent.change(await screen.findByLabelText("Senha"), { target: { value: "senha-forte-1" } });
    fireEvent.change(screen.getByLabelText("Repita a senha"), { target: { value: "senha-forte-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar senha" }));
    expect(await screen.findByText(/Senha salva, mas a sua sessão/)).toBeInTheDocument();
    const antes = listar.mock.calls.length;

    voltarPara("/painel/alpha");
    expect(await screen.findByText(/A sua sessão ainda não foi atualizada depois da senha ou do convite/)).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Academia Alpha" })).not.toBeInTheDocument();
    expect(listar.mock.calls.length).toBe(antes);

    fireEvent.click(screen.getByRole("button", { name: "Atualizar a sessão" }));
    expect(await screen.findByText("Ainda não foi possível atualizar a sessão.")).toBeInTheDocument();
    expect(listar.mock.calls.length).toBe(antes);

    fireEvent.click(screen.getByRole("button", { name: "Atualizar a sessão" }));
    expect(await screen.findByRole("heading", { name: "Academia Alpha" })).toBeInTheDocument();
    expect(renovar).toHaveBeenCalledTimes(5);
  });

  it("aceite que termina durante um Sair que falha não reabre o painel", async () => {
    const listar = vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([A]);
    let concluirSaida: (saiu: boolean) => void = () => {};
    vi.spyOn(painel, "sairDoPainel").mockImplementation(() => new Promise((r) => (concluirSaida = r)));
    vi.spyOn(convites, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: false });
    vi.spyOn(convites, "listarMeusConvites").mockResolvedValue([{ ...CONVITE, academia_id: "a" }]);
    let soltarAceite: (r: convites.Resultado) => void = () => {};
    vi.spyOn(convites, "aceitarConvite").mockImplementation(() => new Promise((r) => (soltarAceite = r)));
    abrir("/painel/convites");
    render(<PainelApp />);

    fireEvent.click(await screen.findByRole("button", { name: /^Aceitar o convite/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Sair/ }));
    await act(async () => soltarAceite({ sucesso: true, sessaoRenovada: true }));
    await act(async () => concluirSaida(false));

    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("Não foi possível encerrar a sessão neste aparelho")
    );
    await act(async () => {});
    expect(screen.queryByRole("heading", { name: "Academia Alpha" })).not.toBeInTheDocument();
    expect(listar).toHaveBeenCalledTimes(1);
  });

  it("Voltar com o aceite ainda em voo espera o aceite e renova o vínculo aceito antes de reler", async () => {
    const listar = vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValueOnce([]).mockResolvedValue([B]);
    vi.spyOn(painel, "usuarioDaSessao").mockResolvedValue("convidado");
    vi.spyOn(convites, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: false });
    vi.spyOn(convites, "listarMeusConvites").mockResolvedValue([{ ...CONVITE, academia_id: "b", academia_nome: "Academia Beta" }]);
    let soltar: (r: convites.Resultado) => void = () => {};
    vi.spyOn(convites, "aceitarConvite").mockImplementation(() => new Promise((r) => (soltar = r)));
    const renovar = vi.spyOn(convites, "renovarSessao").mockResolvedValue(true);
    abrir("/painel/convites");
    render(<PainelApp />);

    fireEvent.click(await screen.findByRole("button", { name: /^Aceitar o convite/ }));
    await waitFor(() => expect(listar).toHaveBeenCalledTimes(1));
    voltarPara("/painel");
    // O aceite ainda não terminou: nada de reler as academias.
    await act(async () => {});
    expect(listar).toHaveBeenCalledTimes(1);

    await act(async () => soltar({ sucesso: true, sessaoRenovada: false }));
    await waitFor(() => expect(listar).toHaveBeenCalledTimes(2));
    expect(renovar).toHaveBeenCalledWith("b");
    expect(renovar.mock.invocationCallOrder[0]).toBeLessThan(listar.mock.invocationCallOrder[1]);
    expect(await screen.findByRole("heading", { name: "Academia Beta" })).toBeInTheDocument();
  });

  it("Sair que falha em /painel/convites não vira carga que reabre o painel", async () => {
    const listar = vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([A]);
    vi.spyOn(painel, "sairDoPainel").mockResolvedValue(false);
    vi.spyOn(convites, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: false });
    abrir("/painel/convites");
    render(<PainelApp />);

    await screen.findByText("Nenhum convite pendente para o seu e-mail.");
    fireEvent.click(await screen.findByRole("button", { name: /Sair/ }));

    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("Não foi possível encerrar a sessão neste aparelho")
    );
    await act(async () => {});
    expect(listar).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("heading", { name: "Academia Alpha" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Tentar sair de novo" })).toBeInTheDocument();
  });

  it("Voltar, Avançar e Voltar com o aceite pendente: a segunda saída espera a mesma gravação", async () => {
    const listar = vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([A]);
    vi.spyOn(convites, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: false });
    vi.spyOn(convites, "listarMeusConvites").mockResolvedValue([{ ...CONVITE, academia_id: "b", academia_nome: "Academia Beta" }]);
    let soltar: (r: convites.Resultado) => void = () => {};
    vi.spyOn(convites, "aceitarConvite").mockImplementation(() => new Promise((r) => (soltar = r)));
    const renovar = vi.spyOn(convites, "renovarSessao").mockResolvedValue(false);
    abrir("/painel/convites");
    render(<PainelApp />);

    fireEvent.click(await screen.findByRole("button", { name: /^Aceitar o convite/ }));
    await waitFor(() => expect(listar).toHaveBeenCalledTimes(1));
    voltarPara("/painel/alpha");
    voltarPara("/painel/convites");
    voltarPara("/painel/alpha");
    await act(async () => {});
    expect(listar).toHaveBeenCalledTimes(1);

    await act(async () => soltar({ sucesso: true, sessaoRenovada: false }));
    expect(await screen.findByText(/O convite foi aceito, mas a sua sessão ainda não foi atualizada/)).toBeInTheDocument();
    expect(renovar).toHaveBeenCalledWith("b");
    expect(listar).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("heading", { name: "Academia Alpha" })).not.toBeInTheDocument();
  });

  it("Sair que falha em /painel/convites, depois Voltar e Avançar: continua pedindo para sair", async () => {
    const listar = vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([A]);
    vi.spyOn(painel, "sairDoPainel").mockResolvedValue(false);
    vi.spyOn(convites, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: false });
    abrir("/painel/convites");
    render(<PainelApp />);

    await screen.findByText("Nenhum convite pendente para o seu e-mail.");
    fireEvent.click(await screen.findByRole("button", { name: /Sair/ }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Tentar sair de novo" })).toBeInTheDocument());

    voltarPara("/painel/convites");
    voltarPara("/painel");
    await act(async () => {});
    expect(listar).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Tentar sair de novo" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Academia Alpha" })).not.toBeInTheDocument();
  });

  it("voltar aos convites com o aceite ainda em voo: a tela nova espera e herda a renovação pendente", async () => {
    vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([A]);
    vi.spyOn(convites, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: false });
    vi.spyOn(convites, "listarMeusConvites").mockResolvedValue([
      { ...CONVITE, academia_id: "b", academia_nome: "Academia Beta" },
      { ...CONVITE, convite_id: "c2", academia_id: "c", academia_nome: "Academia Gama" },
    ]);
    let soltar: (r: convites.Resultado) => void = () => {};
    const aceitar = vi.spyOn(convites, "aceitarConvite").mockImplementation(() => new Promise((r) => (soltar = r)));
    vi.spyOn(convites, "renovarSessao").mockResolvedValue(false);
    abrir("/painel/convites");
    render(<PainelApp />);

    fireEvent.click(await screen.findByRole("button", { name: "Aceitar o convite de Academia Beta" }));
    voltarPara("/painel/alpha");
    voltarPara("/painel/convites");

    const gama = await screen.findByRole("button", { name: "Aceitar o convite de Academia Gama" });
    expect(gama).toBeDisabled();
    fireEvent.click(gama);
    expect(aceitar).toHaveBeenCalledTimes(1);

    await act(async () => soltar({ sucesso: true, sessaoRenovada: false }));
    expect(await screen.findByText(/Convite aceito, mas a sua sessão ainda não foi atualizada/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Atualizar a sessão" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Aceitar o convite de Academia Gama" })).toBeDisabled();
  });

  it("aceite gravado com a resposta perdida e depois Voltar: não abre outra academia com a sessão antiga", async () => {
    const listar = vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([A]);
    vi.spyOn(convites, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: false });
    vi.spyOn(convites, "listarMeusConvites").mockResolvedValue([{ ...CONVITE, academia_id: "b", academia_nome: "Academia Beta" }]);
    // A primeira resposta se perde; a repetição encontra o convite já respondido.
    vi.spyOn(convites, "aceitarConvite")
      .mockResolvedValueOnce({ sucesso: false, hint: null, mensagem: "Não foi possível concluir." })
      .mockResolvedValueOnce({ sucesso: false, hint: "convite_invalido", mensagem: "Este convite não vale mais." });
    const aceito = vi.spyOn(convites, "meuConviteAceito").mockResolvedValue(true);
    const renovar = vi.spyOn(convites, "renovarSessao").mockResolvedValue(false);
    abrir("/painel/convites");
    render(<PainelApp />);

    fireEvent.click(await screen.findByRole("button", { name: /^Aceitar o convite/ }));
    expect(await screen.findByText(/Convite de Academia Beta aceito, mas a sua sessão/)).toBeInTheDocument();
    expect(aceito).toHaveBeenCalledWith(CONVITE.convite_id);
    const antes = listar.mock.calls.length;

    voltarPara("/painel/alpha");
    expect(await screen.findByText(/O convite foi aceito, mas a sua sessão ainda não foi atualizada/)).toBeInTheDocument();
    expect(renovar).toHaveBeenCalledWith("b");
    expect(listar.mock.calls.length).toBe(antes);
    expect(screen.queryByRole("heading", { name: "Academia Alpha" })).not.toBeInTheDocument();
  });

  it("aceite incerto e depois Voltar: o painel repete o aceite antes de abrir; recusado e não aceito por este login, abre sem renovar", async () => {
    const listar = vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([A]);
    vi.spyOn(convites, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: false });
    vi.spyOn(convites, "listarMeusConvites").mockResolvedValue([{ ...CONVITE, academia_id: "b", academia_nome: "Academia Beta" }]);
    const perdida = { sucesso: false as const, hint: null, mensagem: "Não foi possível concluir." };
    const aceitar = vi.spyOn(convites, "aceitarConvite")
      .mockResolvedValueOnce(perdida)
      .mockResolvedValueOnce(perdida)
      .mockResolvedValueOnce(perdida)
      .mockResolvedValueOnce({ sucesso: false, hint: "convite_invalido", mensagem: "Este convite não vale mais." });
    vi.spyOn(convites, "meuConviteAceito").mockResolvedValue(false);
    const renovar = vi.spyOn(convites, "renovarSessao").mockResolvedValue(false);
    abrir("/painel/convites");
    render(<PainelApp />);

    fireEvent.click(await screen.findByRole("button", { name: /^Aceitar o convite/ }));
    await screen.findByRole("button", { name: "Tentar de novo" });
    const antes = listar.mock.calls.length;

    voltarPara("/painel/alpha");
    expect(await screen.findByText(/A conexão caiu durante o aceite do convite/)).toBeInTheDocument();
    expect(listar.mock.calls.length).toBe(antes);
    expect(aceitar).toHaveBeenCalledTimes(3);

    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(await screen.findByRole("heading", { name: "Academia Alpha" })).toBeInTheDocument();
    expect(aceitar).toHaveBeenCalledTimes(4);
    expect(renovar).not.toHaveBeenCalled();
  });

  it("senha incerta e depois Voltar: leitura sem prova não abre o painel; só o link novo, que sai de todas as sessões", async () => {
    const listar = vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([A]);
    vi.spyOn(convites, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: true, sessaoId: "s1" });
    vi.spyOn(convites, "listarMeusConvites").mockResolvedValue([CONVITE]);
    const definir = vi.spyOn(convites, "definirSenha").mockResolvedValue({ sucesso: false, hint: null, mensagem: "Não foi possível concluir.", operacao: "op1" });
    vi.spyOn(convites, "senhaGravada").mockResolvedValue(null);
    const prova = vi.spyOn(convites, "senhaResolvida").mockResolvedValue(false);
    const renovar = vi.spyOn(convites, "renovarSessao").mockResolvedValue(true);
    const sair = vi.spyOn(painel, "sairDoPainel").mockResolvedValue(true);
    vi.spyOn(convites, "idDaSessao").mockResolvedValue("s1");
    vi.spyOn(convites, "emailDaSessao").mockResolvedValue({ sucesso: true, email: "ana@a.test" });
    abrir("/painel/convites");
    render(<PainelApp />);

    fireEvent.change(await screen.findByLabelText("Senha"), { target: { value: "senha-forte-1" } });
    fireEvent.change(screen.getByLabelText("Repita a senha"), { target: { value: "senha-forte-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar senha" }));
    await screen.findByText(/A conexão caiu ao salvar a senha/);
    const antes = listar.mock.calls.length;

    voltarPara("/painel/alpha");
    expect(await screen.findByText(/peça um link novo/i)).toBeInTheDocument();
    expect(prova).toHaveBeenCalled();
    expect(listar.mock.calls.length).toBe(antes);
    expect(renovar).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Voltar aos convites" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Tentar de novo" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Conferir de novo" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Receber um link novo" }));
    await waitFor(() => expect(screen.getByText("Painel da equipe")).toBeInTheDocument());
    expect(sair).toHaveBeenCalledWith("global", "s1");
    expect(screen.getByText(/Enviamos um link novo para ana@a.test/)).toBeInTheDocument();
    expect(definir).toHaveBeenCalledTimes(1);
  });

  it("senha incerta na tela de convites: o link novo do aviso sai de todas as sessões e a tela de login avisa", async () => {
    vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([A]);
    vi.spyOn(convites, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: true, sessaoId: "s1" });
    vi.spyOn(convites, "listarMeusConvites").mockResolvedValue([CONVITE]);
    vi.spyOn(convites, "definirSenha").mockResolvedValue({ sucesso: false, hint: null, mensagem: "Não foi possível concluir.", operacao: "op1" });
    vi.spyOn(convites, "senhaGravada").mockResolvedValue(null);
    vi.spyOn(convites, "senhaResolvida").mockResolvedValue(false);
    const sair = vi.spyOn(painel, "sairDoPainel").mockResolvedValue(true);
    vi.spyOn(convites, "idDaSessao").mockResolvedValue("s1");
    vi.spyOn(convites, "emailDaSessao").mockResolvedValue({ sucesso: true, email: "ana@a.test" });
    abrir("/painel/convites");
    render(<PainelApp />);

    fireEvent.change(await screen.findByLabelText("Senha"), { target: { value: "senha-forte-1" } });
    fireEvent.change(screen.getByLabelText("Repita a senha"), { target: { value: "senha-forte-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar senha" }));
    const aviso = (await screen.findByText(/A conexão caiu ao salvar a senha/)).closest("[role=alert]") as HTMLElement;

    fireEvent.click(within(aviso).getByRole("button", { name: "Receber um link novo" }));
    await waitFor(() => expect(screen.getByText("Painel da equipe")).toBeInTheDocument());
    expect(sair).toHaveBeenCalledWith("global", "s1");
    expect(screen.getByText(/Enviamos um link novo para ana@a.test/)).toBeInTheDocument();
  });

  it("link novo da senha incerta: primeiro sai de todos os aparelhos pela sessão da tentativa, depois manda o link", async () => {
    vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([A]);
    vi.spyOn(convites, "pendenciaDaSenha").mockResolvedValue({ sessaoId: "s1" });
    vi.spyOn(convites, "emailDaSessao").mockResolvedValue({ sucesso: true, email: "ana@a.test" });
    const ordem: string[] = [];
    vi.spyOn(painel, "sairDoPainel").mockImplementation(async (escopo, sessao) => {
      ordem.push(`sair:${escopo}:${sessao}`);
      return true;
    });
    vi.spyOn(convites, "enviarLinkPara").mockImplementation(async (email) => {
      ordem.push(`link:${email}`);
      return { sucesso: true, email };
    });
    abrir("/painel/alpha");
    render(<PainelApp />);

    fireEvent.click(await screen.findByRole("button", { name: "Receber um link novo" }));
    expect(await screen.findByText(/Enviamos um link novo para ana@a.test/)).toBeInTheDocument();
    expect(ordem).toEqual(["sair:global:s1", "link:ana@a.test"]);
  });

  it("link que falha depois da saída: a tela de login avisa e reenvia para o mesmo e-mail", async () => {
    vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([A]);
    vi.spyOn(convites, "pendenciaDaSenha").mockResolvedValue({ sessaoId: "s1" });
    vi.spyOn(convites, "emailDaSessao").mockResolvedValue({ sucesso: true, email: "ana@a.test" });
    vi.spyOn(painel, "sairDoPainel").mockResolvedValue(true);
    const link = vi
      .spyOn(convites, "enviarLinkPara")
      .mockResolvedValueOnce({ sucesso: false, mensagem: "Muitos pedidos seguidos. Espere um minuto e peça o link de novo." })
      .mockImplementation(async (email) => ({ sucesso: true, email }));
    abrir("/painel/alpha");
    render(<PainelApp />);

    fireEvent.click(await screen.findByRole("button", { name: "Receber um link novo" }));
    expect(await screen.findByText(/o link novo para ana@a.test não foi enviado/)).toBeInTheDocument();
    expect(screen.getByText(/Espere um minuto/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reenviar o link" }));
    expect(await screen.findByText(/Enviamos um link novo para ana@a.test/)).toBeInTheDocument();
    expect(link.mock.calls).toEqual([["ana@a.test"], ["ana@a.test"]]);
  });

  it("login do painel sem sessão (depois de recarregar, por exemplo): pede um link de acesso pelo e-mail, com resposta que não revela a conta", async () => {
    const pedir = vi.spyOn(convites, "pedirLinkDeAcesso").mockResolvedValue({ sucesso: true });
    render(<PainelApp />);

    fireEvent.click(await screen.findByRole("button", { name: /Receber um link de acesso/ }));
    fireEvent.change(screen.getByLabelText("E-mail do convite"), { target: { value: " ana@a.test " } });
    fireEvent.click(screen.getByRole("button", { name: "Enviar link" }));
    expect(await screen.findByText(/Se houver uma conta com esse e-mail, o link chega em instantes/)).toBeInTheDocument();
    expect(pedir).toHaveBeenCalledWith("ana@a.test");
  });

  it("reenvio do link que termina depois de um login: a resposta não leva de volta ao login", async () => {
    vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([A]);
    vi.spyOn(convites, "pendenciaDaSenha").mockResolvedValueOnce({ sessaoId: "s1" }).mockResolvedValue(null);
    vi.spyOn(convites, "emailDaSessao").mockResolvedValue({ sucesso: true, email: "ana@a.test" });
    vi.spyOn(painel, "sairDoPainel").mockResolvedValue(true);
    let reenvio: (r: { sucesso: true; email: string }) => void = () => {};
    vi.spyOn(convites, "enviarLinkPara")
      .mockResolvedValueOnce({ sucesso: false, mensagem: "Sem conexão." })
      .mockImplementation(() => new Promise((r) => (reenvio = r)));
    vi.spyOn(painel, "entrarNoPainel").mockResolvedValue({ sucesso: true, academias: [A], usuarioId: "ana" });
    abrir("/painel/alpha");
    render(<PainelApp />);

    fireEvent.click(await screen.findByRole("button", { name: "Receber um link novo" }));
    fireEvent.click(await screen.findByRole("button", { name: "Reenviar o link" }));
    fireEvent.change(screen.getByLabelText("E-mail"), { target: { value: "ana@a.test" } });
    fireEvent.change(screen.getByLabelText("Senha"), { target: { value: "senha" } });
    fireEvent.click(screen.getByRole("button", { name: "Entrar" }));
    expect(await screen.findByRole("heading", { name: "Academia Alpha" })).toBeInTheDocument();

    await act(async () => reenvio({ sucesso: true, email: "ana@a.test" }));
    expect(screen.getByRole("heading", { name: "Academia Alpha" })).toBeInTheDocument();
    expect(screen.queryByText("Painel da equipe")).not.toBeInTheDocument();
  });

  it("senha incerta e depois Voltar: link novo que não sai mostra o erro e não sai", async () => {
    vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([A]);
    vi.spyOn(convites, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: true, sessaoId: "s1" });
    vi.spyOn(convites, "listarMeusConvites").mockResolvedValue([CONVITE]);
    vi.spyOn(convites, "definirSenha").mockResolvedValue({ sucesso: false, hint: null, mensagem: "Não foi possível concluir.", operacao: "op1" });
    vi.spyOn(convites, "senhaGravada").mockResolvedValue(null);
    vi.spyOn(convites, "senhaResolvida").mockResolvedValue(false);
    vi.spyOn(convites, "idDaSessao").mockResolvedValue("s1");
    vi.spyOn(convites, "emailDaSessao").mockResolvedValue({ sucesso: false, mensagem: "Não foi possível enviar o link. Verifique a conexão e tente de novo." });
    const sair = vi.spyOn(painel, "sairDoPainel").mockResolvedValue(true);
    abrir("/painel/convites");
    render(<PainelApp />);

    fireEvent.change(await screen.findByLabelText("Senha"), { target: { value: "senha-forte-1" } });
    fireEvent.change(screen.getByLabelText("Repita a senha"), { target: { value: "senha-forte-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar senha" }));
    await screen.findByText(/A conexão caiu ao salvar a senha/);
    voltarPara("/painel/alpha");

    fireEvent.click(await screen.findByRole("button", { name: "Receber um link novo" }));
    expect(await screen.findByText(/Não foi possível enviar o link/)).toBeInTheDocument();
    expect(sair).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Receber um link novo" })).toBeEnabled();
  });

  it("senha incerta: a saída global que falha é repetida global, com o aviso do link, sem outro e-mail", async () => {
    vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([A]);
    vi.spyOn(convites, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: true, sessaoId: "s1" });
    vi.spyOn(convites, "listarMeusConvites").mockResolvedValue([CONVITE]);
    vi.spyOn(convites, "definirSenha").mockResolvedValue({ sucesso: false, hint: null, mensagem: "Não foi possível concluir.", operacao: "op1" });
    vi.spyOn(convites, "senhaGravada").mockResolvedValue(null);
    vi.spyOn(convites, "senhaResolvida").mockResolvedValue(false);
    vi.spyOn(convites, "idDaSessao").mockResolvedValue("s1");
    const link = vi.spyOn(convites, "emailDaSessao").mockResolvedValue({ sucesso: true, email: "ana@a.test" });
    const sair = vi.spyOn(painel, "sairDoPainel").mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    abrir("/painel/convites");
    render(<PainelApp />);

    fireEvent.change(await screen.findByLabelText("Senha"), { target: { value: "senha-forte-1" } });
    fireEvent.change(screen.getByLabelText("Repita a senha"), { target: { value: "senha-forte-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar senha" }));
    fireEvent.click(await screen.findByRole("button", { name: "Receber um link novo" }));

    fireEvent.click(await screen.findByRole("button", { name: "Tentar sair de novo" }));
    await waitFor(() => expect(screen.getByText("Painel da equipe")).toBeInTheDocument());
    expect(sair.mock.calls).toEqual([["global", "s1"], ["global", "s1"]]);
    expect(link).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/Enviamos um link novo para ana@a.test/)).toBeInTheDocument();
  });

  it("senha incerta: clique repetido em 'Tentar sair de novo' faz uma só revogação e um só envio do link", async () => {
    vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([A]);
    vi.spyOn(convites, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: true, sessaoId: "s1" });
    vi.spyOn(convites, "listarMeusConvites").mockResolvedValue([CONVITE]);
    vi.spyOn(convites, "definirSenha").mockResolvedValue({ sucesso: false, hint: null, mensagem: "Não foi possível concluir.", operacao: "op1" });
    vi.spyOn(convites, "senhaGravada").mockResolvedValue(null);
    vi.spyOn(convites, "senhaResolvida").mockResolvedValue(false);
    vi.spyOn(convites, "idDaSessao").mockResolvedValue("s1");
    vi.spyOn(convites, "emailDaSessao").mockResolvedValue({ sucesso: true, email: "ana@a.test" });
    let soltarSaida!: (v: boolean) => void;
    const sair = vi
      .spyOn(painel, "sairDoPainel")
      .mockResolvedValueOnce(false)
      .mockImplementationOnce(() => new Promise((r) => (soltarSaida = r)))
      .mockResolvedValue(true);
    let soltarLink!: (v: { sucesso: true; email: string }) => void;
    const link = vi
      .spyOn(convites, "enviarLinkPara")
      .mockImplementationOnce(() => new Promise((r) => (soltarLink = r)))
      .mockResolvedValue({ sucesso: false, hint: "limite", mensagem: "Muitos pedidos." } as never);
    abrir("/painel/convites");
    render(<PainelApp />);

    fireEvent.change(await screen.findByLabelText("Senha"), { target: { value: "senha-forte-1" } });
    fireEvent.change(screen.getByLabelText("Repita a senha"), { target: { value: "senha-forte-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar senha" }));
    fireEvent.click(await screen.findByRole("button", { name: "Receber um link novo" }));

    const botao = await screen.findByRole("button", { name: "Tentar sair de novo" });
    fireEvent.click(botao);
    fireEvent.click(botao);
    await waitFor(() => expect(screen.getByRole("button", { name: "Tentar sair de novo" })).toBeDisabled());
    soltarSaida(true);
    await waitFor(() => expect(link).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "Tentar sair de novo" }));
    soltarLink({ sucesso: true, email: "ana@a.test" });
    expect(await screen.findByText(/Enviamos um link novo para ana@a.test/)).toBeInTheDocument();
    expect(sair).toHaveBeenCalledTimes(2);
    expect(link).toHaveBeenCalledTimes(1);
  });

  it("senha incerta no painel: Conferir de novo sem prova continua travado; com a prova, abre", async () => {
    const listar = vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([A]);
    vi.spyOn(convites, "pendenciaDaSenha").mockResolvedValueOnce({ sessaoId: "s1" }).mockResolvedValue(null);
    const resolvida = vi.spyOn(convites, "senhaResolvida").mockResolvedValueOnce(false).mockResolvedValue(true);
    abrir("/painel/alpha");
    render(<PainelApp />);

    fireEvent.click(await screen.findByRole("button", { name: "Conferir de novo" }));
    expect(await screen.findByText(/A senha ainda não aparece como salva/)).toBeInTheDocument();
    expect(listar).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Conferir de novo" }));
    expect(await screen.findByRole("heading", { name: "Academia Alpha" })).toBeInTheDocument();
    expect(resolvida).toHaveBeenCalledTimes(2);
  });

  it("recarregada com a senha desta sessão sem resposta: o painel não abre e só oferece o link novo", async () => {
    const listar = vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([A]);
    vi.spyOn(convites, "pendenciaDaSenha").mockResolvedValue({ sessaoId: "s1" });
    abrir("/painel/alpha");
    render(<PainelApp />);

    expect(await screen.findByText(/A conexão caiu ao salvar a senha/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Receber um link novo" })).toBeInTheDocument();
    expect(listar).not.toHaveBeenCalled();
  });

  it("senha incerta no painel: o link novo vai pela sessão da tentativa, não pela que estiver no navegador no clique", async () => {
    vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([A]);
    vi.spyOn(convites, "pendenciaDaSenha").mockResolvedValue({ sessaoId: "s1" });
    vi.spyOn(convites, "idDaSessao").mockResolvedValueOnce("s1").mockResolvedValue("s2");
    const link = vi.spyOn(convites, "emailDaSessao").mockResolvedValue({ sucesso: false, mensagem: "O login mudou em outra aba." });
    abrir("/painel/alpha");
    render(<PainelApp />);

    fireEvent.click(await screen.findByRole("button", { name: "Receber um link novo" }));
    await waitFor(() => expect(link).toHaveBeenCalledWith("s1"));
    expect(link).not.toHaveBeenCalledWith("s2");
  });

  it("outra sessão do mesmo login com o aviso da senha aberto: o painel recarrega pela sessão nova", async () => {
    let avisar: (id: string | null, sessao: string | null) => void = () => {};
    vi.spyOn(painel, "observarSessao").mockImplementation((cb) => {
      avisar = cb;
      cb("u1", "s1");
      return () => {};
    });
    vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([A]);
    const semResposta = vi
      .spyOn(convites, "pendenciaDaSenha")
      .mockResolvedValueOnce({ sessaoId: "s1" })
      .mockResolvedValue({ sessaoId: "s2" });
    const link = vi.spyOn(convites, "emailDaSessao").mockResolvedValue({ sucesso: false, mensagem: "falhou" });
    const sair = vi.spyOn(painel, "sairDoPainel");
    abrir("/painel/alpha");
    render(<PainelApp />);
    await screen.findByText(/A conexão caiu ao salvar a senha/);

    act(() => avisar("u1", "s2"));
    await waitFor(() => expect(semResposta).toHaveBeenCalledTimes(2));
    fireEvent.click(await screen.findByRole("button", { name: "Receber um link novo" }));
    await waitFor(() => expect(link).toHaveBeenCalledWith("s2"));
    expect(link).not.toHaveBeenCalledWith("s1");
    expect(sair).not.toHaveBeenCalled();
  });

  it("Sair com a senha incerta: saída global presa à sessão da tentativa; sem saber a sessão, não sai", async () => {
    vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([A]);
    const pendencia = vi.spyOn(convites, "pendenciaDaSenha").mockResolvedValue({ sessaoId: "s1" });
    const sair = vi.spyOn(painel, "sairDoPainel").mockResolvedValue(true);
    abrir("/painel/alpha");
    const { unmount } = render(<PainelApp />);
    await screen.findByText(/A conexão caiu ao salvar a senha/);
    fireEvent.click(screen.getByRole("button", { name: "Sair" }));
    await waitFor(() => expect(sair).toHaveBeenCalledWith("global", "s1"));
    unmount();

    sair.mockClear();
    pendencia.mockResolvedValue({ sessaoId: null });
    abrir("/painel/alpha");
    render(<PainelApp />);
    await screen.findByText(/A conexão caiu ao salvar a senha/);
    fireEvent.click(screen.getByRole("button", { name: "Sair" }));
    expect(await screen.findByText(/Recarregue a página e tente de novo/)).toBeInTheDocument();
    expect(sair).not.toHaveBeenCalled();
  });

  it("outra sessão assume o painel durante a saída global: a conclusão da saída antiga não derruba a carga nova", async () => {
    let avisar: (id: string | null, sessao: string | null) => void = () => {};
    vi.spyOn(painel, "observarSessao").mockImplementation((cb) => {
      avisar = cb;
      cb("u1", "s1");
      return () => {};
    });
    vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([A]);
    vi.spyOn(convites, "pendenciaDaSenha").mockResolvedValueOnce({ sessaoId: "s1" }).mockResolvedValue(null);
    vi.spyOn(convites, "emailDaSessao").mockResolvedValue({ sucesso: true, email: "ana@a.test" });
    let soltarSaida: (v: boolean) => void = () => {};
    vi.spyOn(painel, "sairDoPainel").mockImplementation(() => new Promise((r) => (soltarSaida = r)));
    abrir("/painel/alpha");
    render(<PainelApp />);

    fireEvent.click(await screen.findByRole("button", { name: "Receber um link novo" }));
    await waitFor(() => expect(painel.sairDoPainel).toHaveBeenCalledWith("global", "s1"));
    act(() => avisar("u1", "s2"));
    expect(await screen.findByRole("heading", { name: "Academia Alpha" })).toBeInTheDocument();
    await act(async () => soltarSaida(true));

    expect(screen.getByRole("heading", { name: "Academia Alpha" })).toBeInTheDocument();
    expect(screen.queryByText("Painel da equipe")).not.toBeInTheDocument();
    expect(window.location.pathname).toBe("/painel/alpha");
  });

  it("outra sessão assume durante a saída global: o Sair da sessão nova encerra antes da antiga terminar", async () => {
    let avisar: (id: string | null, sessao: string | null) => void = () => {};
    vi.spyOn(painel, "observarSessao").mockImplementation((cb) => {
      avisar = cb;
      cb("u1", "s1");
      return () => {};
    });
    vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([A]);
    vi.spyOn(convites, "pendenciaDaSenha").mockResolvedValueOnce({ sessaoId: "s1" }).mockResolvedValue(null);
    vi.spyOn(convites, "emailDaSessao").mockResolvedValue({ sucesso: true, email: "ana@a.test" });
    let soltarAntiga: (v: boolean) => void = () => {};
    let soltarNova: (v: boolean) => void = () => {};
    const sair = vi
      .spyOn(painel, "sairDoPainel")
      .mockImplementationOnce(() => new Promise((r) => (soltarAntiga = r)))
      .mockImplementationOnce(() => new Promise((r) => (soltarNova = r)));
    abrir("/painel/alpha");
    render(<PainelApp />);

    fireEvent.click(await screen.findByRole("button", { name: "Receber um link novo" }));
    await waitFor(() => expect(sair).toHaveBeenCalledWith("global", "s1"));
    act(() => avisar("u1", "s2"));
    expect(await screen.findByRole("heading", { name: "Academia Alpha" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Sair" }));
    await waitFor(() => expect(sair).toHaveBeenCalledTimes(2));
    expect(sair.mock.calls[1]).toEqual(["local", undefined]);
    // A conclusão da saída antiga não libera a trava da nova: outro clique é ignorado.
    await act(async () => soltarAntiga(true));
    fireEvent.click(screen.queryByRole("button", { name: "Sair" }) ?? document.body);
    expect(sair).toHaveBeenCalledTimes(2);

    act(() => avisar(null, null));
    await act(async () => soltarNova(true));
    expect(await screen.findByText("Painel da equipe")).toBeInTheDocument();
  });

  it("senha incerta em /painel/convites: o Sair do cabeçalho é a saída global pela sessão da tentativa", async () => {
    vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([A]);
    vi.spyOn(convites, "pendenciaDaSenha").mockResolvedValue({ sessaoId: "s1" });
    vi.spyOn(convites, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: false, sessaoId: "s1" });
    vi.spyOn(convites, "listarMeusConvites").mockResolvedValue([CONVITE]);
    const sair = vi.spyOn(painel, "sairDoPainel").mockResolvedValue("sessao_trocada");
    abrir("/painel/convites");
    render(<PainelApp />);
    await screen.findByText(/A conexão caiu ao salvar a senha/);

    fireEvent.click(screen.getByRole("button", { name: "Sair" }));
    await waitFor(() => expect(sair).toHaveBeenCalledWith("global", "s1"));
    expect(sair).not.toHaveBeenCalledWith("local", undefined);
    // Login trocado em outra aba antes do clique: nada revogado, a tela avisa.
    expect(await screen.findByText(/O login mudou/)).toBeInTheDocument();
  });

  it("senha incerta achada pelo painel com a lista dos convites ainda carregando: o Sair nunca é local", async () => {
    vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([A]);
    vi.spyOn(convites, "pendenciaDaSenha").mockResolvedValue({ sessaoId: "s1" });
    vi.spyOn(convites, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: false, sessaoId: "s1" });
    vi.spyOn(convites, "listarMeusConvites").mockImplementation(() => new Promise(() => {}));
    const sair = vi.spyOn(painel, "sairDoPainel").mockResolvedValue(true);
    abrir("/painel/convites");
    render(<PainelApp />);

    fireEvent.click(await screen.findByRole("button", { name: "Sair" }));
    await waitFor(() => expect(sair).toHaveBeenCalled());
    expect(sair.mock.calls).toEqual([["global", "s1"]]);
  });

  it("senha a caminho em /painel/convites: o cabeçalho não oferece Sair até a resposta", async () => {
    vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([A]);
    vi.spyOn(convites, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: true, sessaoId: "s1" });
    vi.spyOn(convites, "listarMeusConvites").mockResolvedValue([CONVITE]);
    let responder: (r: convites.Resultado) => void = () => {};
    vi.spyOn(convites, "definirSenha").mockImplementation(() => new Promise((r) => (responder = r)));
    vi.spyOn(convites, "renovarSeFaltar").mockResolvedValue(true);
    const sair = vi.spyOn(painel, "sairDoPainel");
    abrir("/painel/convites");
    render(<PainelApp />);

    fireEvent.change(await screen.findByLabelText("Senha"), { target: { value: "senha-forte-1" } });
    fireEvent.change(screen.getByLabelText("Repita a senha"), { target: { value: "senha-forte-1" } });
    expect(screen.getByRole("button", { name: "Sair" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Salvar senha" }));
    expect(screen.queryByRole("button", { name: "Sair" })).not.toBeInTheDocument();

    await act(async () => responder({ sucesso: true, sessaoRenovada: true }));
    expect(await screen.findByRole("button", { name: "Sair" })).toBeInTheDocument();
    expect(sair).not.toHaveBeenCalled();
  });

  it("senha incerta resolvida na tela (Conferir de novo): o Sair volta a ser o local, sem a pendência antiga do painel", async () => {
    vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([A]);
    vi.spyOn(convites, "pendenciaDaSenha").mockResolvedValue({ sessaoId: "s1" });
    vi.spyOn(convites, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: false, sessaoId: "s1" });
    vi.spyOn(convites, "listarMeusConvites").mockResolvedValue([CONVITE]);
    vi.spyOn(convites, "senhaResolvida").mockResolvedValue(true);
    let renovada: (v: boolean) => void = () => {};
    vi.spyOn(convites, "renovarSessao").mockImplementation(() => new Promise((r) => (renovada = r)));
    const sair = vi.spyOn(painel, "sairDoPainel").mockResolvedValue(true);
    abrir("/painel/convites");
    render(<PainelApp />);
    await screen.findByText(/A conexão caiu ao salvar a senha/);

    fireEvent.click(screen.getByRole("button", { name: "Conferir de novo" }));
    // Com a reconferência em andamento (renovação lenta), nenhum Sair.
    expect(screen.queryByRole("button", { name: "Sair" })).not.toBeInTheDocument();
    await waitFor(() => expect(convites.renovarSessao).toHaveBeenCalled());
    expect(screen.queryByRole("button", { name: "Sair" })).not.toBeInTheDocument();
    await act(async () => renovada(true));
    await waitFor(() => expect(screen.queryByText(/A conexão caiu ao salvar a senha/)).not.toBeInTheDocument());
    fireEvent.click(await screen.findByRole("button", { name: "Sair" }));
    await waitFor(() => expect(sair).toHaveBeenCalled());
    expect(sair.mock.calls).toEqual([["local", undefined]]);
  });

  it("Conferir de novo sem a prova: sem Sair durante a consulta, e depois o global pela sessão da tentativa", async () => {
    vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([A]);
    vi.spyOn(convites, "pendenciaDaSenha").mockResolvedValue({ sessaoId: "s1" });
    vi.spyOn(convites, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: false, sessaoId: "s1" });
    vi.spyOn(convites, "listarMeusConvites").mockResolvedValue([CONVITE]);
    let resolvida: (v: boolean) => void = () => {};
    vi.spyOn(convites, "senhaResolvida").mockImplementation(() => new Promise((r) => (resolvida = r)));
    const sair = vi.spyOn(painel, "sairDoPainel").mockResolvedValue(true);
    abrir("/painel/convites");
    render(<PainelApp />);
    await screen.findByText(/A conexão caiu ao salvar a senha/);

    fireEvent.click(screen.getByRole("button", { name: "Conferir de novo" }));
    expect(screen.queryByRole("button", { name: "Sair" })).not.toBeInTheDocument();
    await act(async () => resolvida(false));
    fireEvent.click(await screen.findByRole("button", { name: "Sair" }));
    await waitFor(() => expect(sair).toHaveBeenCalled());
    expect(sair.mock.calls).toEqual([["global", "s1"]]);
  });

  it("senha incerta em /painel/convites sem saber a sessão: o cabeçalho não oferece Sair", async () => {
    vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([A]);
    vi.spyOn(convites, "pendenciaDaSenha").mockResolvedValue({ sessaoId: null });
    vi.spyOn(convites, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: false, sessaoId: "s1" });
    vi.spyOn(convites, "listarMeusConvites").mockResolvedValue([CONVITE]);
    const sair = vi.spyOn(painel, "sairDoPainel");
    abrir("/painel/convites");
    render(<PainelApp />);
    await screen.findByText(/A conexão caiu ao salvar a senha/);

    expect(screen.queryByRole("button", { name: "Sair" })).not.toBeInTheDocument();
    expect(sair).not.toHaveBeenCalled();
  });

  it("recarregada em /painel/convites com a senha sem resposta: Voltar ao painel (com outra academia) não abre o painel", async () => {
    const listar = vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([A]);
    vi.spyOn(convites, "pendenciaDaSenha").mockResolvedValue({ sessaoId: "s1" });
    vi.spyOn(convites, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: false });
    vi.spyOn(convites, "listarMeusConvites").mockResolvedValue([CONVITE]);
    abrir("/painel/convites");
    render(<PainelApp />);
    await screen.findByText(/A conexão caiu ao salvar a senha/);

    voltarPara("/painel/alpha");
    expect(await screen.findByText(/peça um link novo/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Receber um link novo" })).toBeInTheDocument();
    expect(listar).not.toHaveBeenCalled();
  });

  it("recarregada: antes de listar, renova se algum vínculo ainda não vale (o banco diz, sem marca do aceite)", async () => {
    const ordem: string[] = [];
    vi.spyOn(convites, "renovarSeFaltar").mockImplementation(async () => {
      ordem.push("renovar");
      return true;
    });
    vi.spyOn(painel, "listarMinhasAcademias").mockImplementation(async () => {
      ordem.push("listar");
      return [A];
    });
    abrir("/painel/alpha");
    render(<PainelApp />);

    await waitFor(() => expect(ordem).toEqual(["renovar", "listar"]));
  });

  it("senha sem resposta nesta sessão: não renova nem lista", async () => {
    const listar = vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([A]);
    const renovar = vi.spyOn(convites, "renovarSeFaltar").mockResolvedValue(true);
    vi.spyOn(convites, "pendenciaDaSenha").mockResolvedValue({ sessaoId: "s1" });
    abrir("/painel/alpha");
    render(<PainelApp />);

    expect(await screen.findByText(/peça um link novo/i)).toBeInTheDocument();
    expect(renovar).not.toHaveBeenCalled();
    expect(listar).not.toHaveBeenCalled();
  });

  it("renovação que não chega na carga (sem conexão): não abre; pede para atualizar a sessão e abre depois", async () => {
    const listar = vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([A]);
    const renovar = vi.spyOn(convites, "renovarSeFaltar").mockResolvedValueOnce(false).mockResolvedValue(true);
    abrir("/painel/alpha");
    render(<PainelApp />);

    fireEvent.click(await screen.findByRole("button", { name: "Atualizar a sessão" }));
    await waitFor(() => expect(listar).toHaveBeenCalled());
    expect(renovar).toHaveBeenCalledTimes(3);
  });

  it("recarregada com um aceite desta aba a caminho: repete o aceite antes de ler as academias", async () => {
    const ordem: string[] = [];
    vi.spyOn(convites, "aceiteNaAba").mockResolvedValue({ conviteId: "c1", academiaId: "b" });
    vi.spyOn(convites, "aceitarConvite").mockImplementation(async () => {
      ordem.push("aceitar");
      return { sucesso: true, sessaoRenovada: true };
    });
    vi.spyOn(convites, "renovarSeFaltar").mockResolvedValue(true);
    vi.spyOn(painel, "listarMinhasAcademias").mockImplementation(async () => {
      ordem.push("listar");
      return [A];
    });
    abrir("/painel/alpha");
    render(<PainelApp />);

    await waitFor(() => expect(ordem).toEqual(["aceitar", "listar"]));
  });

  it("aceite desta aba ainda sem resposta na carga: não abre e oferece tentar de novo", async () => {
    const listar = vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([A]);
    vi.spyOn(convites, "aceiteNaAba").mockResolvedValue({ conviteId: "c1", academiaId: "b" });
    vi.spyOn(convites, "aceitarConvite").mockResolvedValue({ sucesso: false, hint: null, mensagem: "x" });
    abrir("/painel/alpha");
    render(<PainelApp />);

    expect(await screen.findByText(/A conexão caiu durante o aceite do convite/)).toBeInTheDocument();
    expect(listar).not.toHaveBeenCalled();
  });
});
