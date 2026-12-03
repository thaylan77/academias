import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { ConvitesTela } from "../pages/painel/convites";
import * as lib from "../lib/convites";

const CONVITE: lib.MeuConvite = {
  convite_id: "c1",
  academia_id: "acad-leao",
  academia_nome: "Academia Leão",
  papel: "professor",
  expira_em: "2026-12-09T15:00:00Z",
};

function montar() {
  const aoAceitar = vi.fn();
  const aoIrParaPainel = vi.fn();
  render(<ConvitesTela aoAceitar={aoAceitar} aoIrParaPainel={aoIrParaPainel} />);
  return { aoAceitar, aoIrParaPainel };
}

describe("Painel: /painel/convites", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(lib, "listarMeusConvites").mockResolvedValue([CONVITE]);
  });

  it("sem sessão, pede o link do e-mail e não oferece login com senha", async () => {
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: false });
    montar();

    expect(await screen.findByText(/abra o link que chegou no seu e-mail/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Senha")).not.toBeInTheDocument();
    expect(lib.listarMeusConvites).not.toHaveBeenCalled();
  });

  it("mostra o convite como frase, com a validade, e aceita", async () => {
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: false });
    const aceitar = vi.spyOn(lib, "aceitarConvite").mockResolvedValue({ sucesso: true });
    const { aoAceitar } = montar();

    expect(await screen.findByText("Academia Leão quer você na equipe como professor.")).toBeInTheDocument();
    expect(screen.getByText("O convite vale até 9 de dezembro.")).toBeInTheDocument();
    expect(screen.queryByText("Crie sua senha")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Aceitar convite" }));
    await waitFor(() => expect(aoAceitar).toHaveBeenCalledWith("acad-leao"));
    expect(aceitar).toHaveBeenCalledWith("c1");
  });

  it("conta marcada para definir senha: etapa 1 antes, aceite só depois da senha salva", async () => {
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: true });
    const definir = vi.spyOn(lib, "definirSenha").mockResolvedValue({ sucesso: true });
    montar();

    expect(await screen.findByRole("heading", { name: "Crie sua senha" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Aceite o convite" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Aceitar convite" })).toBeDisabled();

    // Validação local antes de chamar a função.
    fireEvent.change(screen.getByLabelText("Senha"), { target: { value: "senha-forte-1" } });
    fireEvent.change(screen.getByLabelText("Repita a senha"), { target: { value: "senha-forte-2" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar senha" }));
    expect(screen.getByRole("alert")).toHaveTextContent("As duas senhas não são iguais.");
    expect(definir).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Repita a senha"), { target: { value: "senha-forte-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar senha" }));

    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Senha salva."));
    expect(definir).toHaveBeenCalledWith("senha-forte-1");
    expect(screen.queryByRole("heading", { name: "Crie sua senha" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Aceitar convite" })).toBeEnabled();
  });

  it("recusa da senha pelo servidor aparece pelo hint", async () => {
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: true });
    vi.spyOn(lib, "definirSenha").mockResolvedValue({
      sucesso: false,
      hint: "limite_tentativas",
      mensagem: "Muitas tentativas. Espere 15 minutos e tente de novo.",
    });
    montar();

    fireEvent.change(await screen.findByLabelText("Senha"), { target: { value: "senha-forte-1" } });
    fireEvent.change(screen.getByLabelText("Repita a senha"), { target: { value: "senha-forte-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar senha" }));

    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Muitas tentativas"));
    expect(screen.getByRole("button", { name: "Aceitar convite" })).toBeDisabled();
  });

  it("aceite recusado por senha_pendente traz de volta a etapa da senha", async () => {
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: false });
    vi.spyOn(lib, "aceitarConvite").mockResolvedValue({
      sucesso: false,
      hint: "senha_pendente",
      mensagem: "Crie sua senha antes de aceitar.",
    });
    const { aoAceitar } = montar();

    fireEvent.click(await screen.findByRole("button", { name: "Aceitar convite" }));
    expect(await screen.findByRole("heading", { name: "Crie sua senha" })).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Crie sua senha antes de aceitar.");
    expect(aoAceitar).not.toHaveBeenCalled();
  });

  it("aceite numa sessão aberta sem o link mostra convite_exige_link", async () => {
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: false });
    vi.spyOn(lib, "aceitarConvite").mockResolvedValue({
      sucesso: false,
      hint: "convite_exige_link",
      mensagem: "Para aceitar, entre pelo link que chegou no seu e-mail. O login com senha não serve aqui.",
    });
    montar();

    fireEvent.click(await screen.findByRole("button", { name: "Aceitar convite" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("entre pelo link que chegou no seu e-mail");
  });

  it("recusar pede confirmação e recarrega a lista", async () => {
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: false });
    const recusar = vi.spyOn(lib, "recusarConvite").mockResolvedValue({ sucesso: true });
    montar();

    fireEvent.click(await screen.findByRole("button", { name: "Recusar" }));
    expect(screen.getByText(/Recusar o convite de Academia Leão\?/)).toBeInTheDocument();
    vi.spyOn(lib, "listarMeusConvites").mockResolvedValue([]);
    const lista = screen.getByRole("list", { name: "Convites pendentes" });
    fireEvent.click(within(lista).getByRole("button", { name: "Recusar" }));

    await waitFor(() => expect(screen.getByText("Nenhum convite pendente para o seu e-mail.")).toBeInTheDocument());
    expect(recusar).toHaveBeenCalledWith("c1");
    expect(screen.getByRole("status")).toHaveTextContent("Convite de Academia Leão recusado.");
  });

  it("sem convites, oferece o painel", async () => {
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: false });
    vi.spyOn(lib, "listarMeusConvites").mockResolvedValue([]);
    const { aoIrParaPainel } = montar();

    fireEvent.click(await screen.findByRole("button", { name: "Ir para o painel" }));
    expect(aoIrParaPainel).toHaveBeenCalled();
  });
});
