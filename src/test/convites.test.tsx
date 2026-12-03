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
  academia_ativa: true,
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
    const aceitar = vi.spyOn(lib, "aceitarConvite").mockResolvedValue({ sucesso: true, sessaoRenovada: true });
    const { aoAceitar } = montar();

    expect(await screen.findByText("Academia Leão quer você na equipe como professor.")).toBeInTheDocument();
    expect(screen.getByText("O convite vale até 9 de dezembro.")).toBeInTheDocument();
    expect(screen.queryByText("Crie sua senha")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^Aceitar o convite/ }));
    await waitFor(() => expect(aoAceitar).toHaveBeenCalledWith("acad-leao"));
    expect(aceitar).toHaveBeenCalledWith("c1", "acad-leao");
  });

  it("conta marcada para definir senha: etapa 1 antes, aceite só depois da senha salva", async () => {
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: true });
    const definir = vi.spyOn(lib, "definirSenha").mockResolvedValue({ sucesso: true, sessaoRenovada: true });
    montar();

    expect(await screen.findByRole("heading", { name: "Crie sua senha" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Aceite o convite" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Aceitar o convite/ })).toBeDisabled();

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
    expect(screen.getByRole("button", { name: /^Aceitar o convite/ })).toBeEnabled();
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
    expect(screen.getByRole("button", { name: /^Aceitar o convite/ })).toBeDisabled();
  });

  it("aceite recusado por senha_pendente traz de volta a etapa da senha", async () => {
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: false });
    vi.spyOn(lib, "aceitarConvite").mockResolvedValue({
      sucesso: false,
      hint: "senha_pendente",
      mensagem: "Crie sua senha antes de aceitar.",
    });
    const { aoAceitar } = montar();

    fireEvent.click(await screen.findByRole("button", { name: /^Aceitar o convite/ }));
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

    fireEvent.click(await screen.findByRole("button", { name: /^Aceitar o convite/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("entre pelo link que chegou no seu e-mail");
  });

  it("recusar pede confirmação e recarrega a lista", async () => {
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: false });
    const recusar = vi.spyOn(lib, "recusarConvite").mockResolvedValue({ sucesso: true, sessaoRenovada: true });
    montar();

    fireEvent.click(await screen.findByRole("button", { name: /^Recusar o convite/ }));
    expect(screen.getByText(/Recusar o convite de Academia Leão\?/)).toBeInTheDocument();
    vi.spyOn(lib, "listarMeusConvites").mockResolvedValue([]);
    const lista = screen.getByRole("list", { name: "Convites pendentes" });
    fireEvent.click(within(lista).getByRole("button", { name: /^Confirmar a recusa/ }));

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

  it("convite que não vale mais sai da lista e o aviso fica no topo", async () => {
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: false });
    vi.spyOn(lib, "aceitarConvite").mockResolvedValue({
      sucesso: false, hint: "convite_invalido", mensagem: "Este convite não vale mais. Peça um novo à academia.",
    });
    montar();

    const aceitar = await screen.findByRole("button", { name: /^Aceitar o convite/ });
    vi.spyOn(lib, "listarMeusConvites").mockResolvedValue([]);
    fireEvent.click(aceitar);

    await waitFor(() => expect(screen.getByText("Nenhum convite pendente para o seu e-mail.")).toBeInTheDocument());
    expect(screen.getByRole("alert")).toHaveTextContent("Este convite não vale mais.");
  });

  it("aceite sem a sessão renovada não abre o painel e renova de novo sem repetir o aceite", async () => {
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: false });
    const aceitar = vi.spyOn(lib, "aceitarConvite").mockResolvedValue({ sucesso: true, sessaoRenovada: false });
    const renovar = vi.spyOn(lib, "renovarSessao").mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const { aoAceitar } = montar();

    const botao = await screen.findByRole("button", { name: /^Aceitar o convite/ });
    vi.spyOn(lib, "listarMeusConvites").mockResolvedValue([]);
    fireEvent.click(botao);
    expect(await screen.findByRole("alert")).toHaveTextContent("Convite de Academia Leão aceito, mas a sua sessão");
    expect(aoAceitar).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Atualizar a sessão" }));
    expect(await screen.findByText("Ainda não foi possível atualizar a sessão.")).toBeInTheDocument();
    expect(aoAceitar).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Atualizar a sessão" }));
    await waitFor(() => expect(aoAceitar).toHaveBeenCalledWith("acad-leao"));
    expect(renovar).toHaveBeenCalledWith("acad-leao");
    expect(aceitar).toHaveBeenCalledTimes(1);
  });

  it("senha salva sem a sessão renovada mantém o aceite bloqueado até renovar", async () => {
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: true });
    const definir = vi.spyOn(lib, "definirSenha").mockResolvedValue({ sucesso: true, sessaoRenovada: false });
    const renovar = vi.spyOn(lib, "renovarSessao").mockResolvedValue(true);
    montar();

    fireEvent.change(await screen.findByLabelText("Senha"), { target: { value: "senha-forte-1" } });
    fireEvent.change(screen.getByLabelText("Repita a senha"), { target: { value: "senha-forte-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar senha" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Senha salva, mas a sua sessão ainda não foi atualizada");
    expect(screen.queryByLabelText("Senha")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ir para o painel" })).toBeDisabled();
    expect(screen.getByRole("button", { name: /^Aceitar o convite/ })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Atualizar a sessão" }));
    await waitFor(() => expect(screen.getByRole("button", { name: /^Aceitar o convite/ })).toBeEnabled());
    expect(screen.getByRole("button", { name: "Ir para o painel" })).toBeEnabled();
    expect(renovar).toHaveBeenCalledWith(undefined);
    expect(definir).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("status")).toHaveTextContent("Senha salva. Agora é só aceitar o convite.");
  });

  it("convite de academia suspensa aparece sem aceitar nem recusar", async () => {
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: false });
    vi.spyOn(lib, "listarMeusConvites").mockResolvedValue([{ ...CONVITE, academia_ativa: false }]);
    montar();

    expect(await screen.findByText(/A assinatura de Academia Leão está suspensa/)).toBeInTheDocument();
    const lista = screen.getByRole("list", { name: "Convites pendentes" });
    expect(within(lista).queryByRole("button")).not.toBeInTheDocument();
  });

  it("sessão recusada pelo servidor leva à tela sem sessão", async () => {
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: true });
    vi.spyOn(lib, "definirSenha").mockResolvedValue({ sucesso: false, hint: "sem_sessao", mensagem: "Sua sessão terminou." });
    montar();

    fireEvent.change(await screen.findByLabelText("Senha"), { target: { value: "senha-forte-1" } });
    fireEvent.change(screen.getByLabelText("Repita a senha"), { target: { value: "senha-forte-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar senha" }));

    expect(await screen.findByText(/abra o link que chegou no seu e-mail/)).toBeInTheDocument();
  });

  it("aceite com a resposta perdida: repete; já respondido e aceito por este login, pede para atualizar a sessão", async () => {
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: false });
    const aceitar = vi.spyOn(lib, "aceitarConvite")
      .mockResolvedValueOnce({ sucesso: false, hint: null, mensagem: "Não foi possível concluir." })
      .mockResolvedValueOnce({ sucesso: false, hint: "convite_invalido", mensagem: "Este convite não vale mais." });
    const aceito = vi.spyOn(lib, "meuConviteAceito").mockResolvedValue(true);
    vi.spyOn(lib, "renovarSessao").mockResolvedValue(false);
    const { aoAceitar } = montar();

    fireEvent.click(await screen.findByRole("button", { name: /^Aceitar o convite/ }));
    expect(await screen.findByText(/Convite de Academia Leão aceito, mas a sua sessão/)).toBeInTheDocument();
    expect(aceitar).toHaveBeenCalledTimes(2);
    expect(aceito).toHaveBeenCalledWith("c1");
    expect(aoAceitar).not.toHaveBeenCalled();
  });

  it("aceite com a resposta perdida e a repetição aceita: abre a academia sem consultar o convite", async () => {
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: false });
    vi.spyOn(lib, "aceitarConvite")
      .mockResolvedValueOnce({ sucesso: false, hint: null, mensagem: "Não foi possível concluir." })
      .mockResolvedValueOnce({ sucesso: true, sessaoRenovada: true });
    const aceito = vi.spyOn(lib, "meuConviteAceito").mockResolvedValue(false);
    const { aoAceitar } = montar();

    fireEvent.click(await screen.findByRole("button", { name: /^Aceitar o convite/ }));
    await waitFor(() => expect(aoAceitar).toHaveBeenCalledWith("acad-leao"));
    expect(aceito).not.toHaveBeenCalled();
  });

  it("vínculo reativado pela equipe: a repetição recusa com ja_membro, mas o convite não foi aceito por este login; não abre", async () => {
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: false });
    vi.spyOn(lib, "aceitarConvite")
      .mockResolvedValueOnce({ sucesso: false, hint: null, mensagem: "Não foi possível concluir." })
      .mockResolvedValueOnce({ sucesso: false, hint: "ja_membro", mensagem: "Você já faz parte da equipe desta academia." });
    vi.spyOn(lib, "meuConviteAceito").mockResolvedValue(false);
    const renovar = vi.spyOn(lib, "renovarSessao").mockResolvedValue(true);
    const { aoAceitar } = montar();

    fireEvent.click(await screen.findByRole("button", { name: /^Aceitar o convite/ }));
    expect(await screen.findByText("Você já faz parte da equipe desta academia.")).toBeInTheDocument();
    expect(screen.queryByText(/aceito, mas a sua sessão/)).not.toBeInTheDocument();
    expect(aoAceitar).not.toHaveBeenCalled();
    expect(renovar).not.toHaveBeenCalled();
  });

  it("repetição recusada e o convite não aceito por este login: mostra a recusa", async () => {
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: false });
    vi.spyOn(lib, "aceitarConvite")
      .mockResolvedValueOnce({ sucesso: false, hint: null, mensagem: "Não foi possível concluir." })
      .mockResolvedValueOnce({ sucesso: false, hint: "convite_invalido", mensagem: "Este convite não vale mais." });
    vi.spyOn(lib, "meuConviteAceito").mockResolvedValue(false);
    const { aoAceitar } = montar();

    fireEvent.click(await screen.findByRole("button", { name: /^Aceitar o convite/ }));
    expect(await screen.findByText("Este convite não vale mais.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Atualizar a sessão" })).not.toBeInTheDocument();
    expect(aoAceitar).not.toHaveBeenCalled();
  });

  it("aceite incerto (repetição também perdida): só uma resposta definitiva resolve; nenhuma leitura sozinha libera o aceite", async () => {
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: false });
    const perdida = { sucesso: false as const, hint: null, mensagem: "Não foi possível concluir." };
    const aceitar = vi.spyOn(lib, "aceitarConvite")
      .mockResolvedValueOnce(perdida)
      .mockResolvedValueOnce(perdida)
      .mockResolvedValueOnce(perdida)
      .mockResolvedValueOnce({ sucesso: false, hint: "convite_invalido", mensagem: "Este convite não vale mais." });
    const aceito = vi.spyOn(lib, "meuConviteAceito").mockResolvedValue(true);
    const renovar = vi.spyOn(lib, "renovarSessao").mockResolvedValue(true);
    const { aoAceitar } = montar();

    fireEvent.click(await screen.findByRole("button", { name: /^Aceitar o convite/ }));
    expect(await screen.findByText(/A conexão caiu durante o aceite do convite de Academia Leão/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Aceitar o convite/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: /^Ir para o painel/ })).toBeDisabled();
    expect(aceito).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(await screen.findByText("A conexão ainda não voltou. Tente de novo em instantes.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    await waitFor(() => expect(aoAceitar).toHaveBeenCalledWith("acad-leao"));
    expect(aceitar).toHaveBeenCalledTimes(4);
    expect(aceito).toHaveBeenCalledWith("c1");
    expect(renovar).toHaveBeenCalledWith("acad-leao");
  });

  it("senha com a resposta perdida: repete com a mesma senha; senha já gravada (senha_repetida) e a prova desta sessão decide", async () => {
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: true });
    const definir = vi.spyOn(lib, "definirSenha")
      .mockResolvedValueOnce({ sucesso: false, hint: null, mensagem: "Não foi possível concluir." })
      .mockResolvedValueOnce({ sucesso: false, hint: "senha_repetida", mensagem: "Essa já é a sua senha atual. Escolha outra." });
    vi.spyOn(lib, "senhaGravada").mockResolvedValue(true);
    vi.spyOn(lib, "renovarSessao").mockResolvedValue(false);
    montar();

    fireEvent.change(await screen.findByLabelText("Senha"), { target: { value: "senha-forte-1" } });
    fireEvent.change(screen.getByLabelText("Repita a senha"), { target: { value: "senha-forte-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar senha" }));

    expect(await screen.findByText(/Senha salva, mas a sua sessão ainda não foi atualizada/)).toBeInTheDocument();
    expect(definir).toHaveBeenCalledTimes(2);
    expect(definir).toHaveBeenLastCalledWith("senha-forte-1");
    expect(screen.getByRole("button", { name: /^Aceitar o convite/ })).toBeDisabled();
  });

  it("senha com a resposta perdida: uma leitura sem prova (antes da gravação terminar) não encerra; a repetição decide", async () => {
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: true });
    vi.spyOn(lib, "definirSenha")
      .mockResolvedValueOnce({ sucesso: false, hint: null, mensagem: "Não foi possível concluir." })
      .mockResolvedValueOnce({ sucesso: true, sessaoRenovada: true });
    const prova = vi.spyOn(lib, "senhaGravada").mockResolvedValue(false);
    montar();

    fireEvent.change(await screen.findByLabelText("Senha"), { target: { value: "senha-forte-1" } });
    fireEvent.change(screen.getByLabelText("Repita a senha"), { target: { value: "senha-forte-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar senha" }));

    expect(await screen.findByText("Senha salva. Agora é só aceitar o convite.")).toBeInTheDocument();
    expect(prova).not.toHaveBeenCalled();
  });

  it("senha incerta (repetição também perdida): trava o aceite e o painel; Tentar de novo reenvia; senha repetida sem prova é a recusa de sempre", async () => {
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: true });
    const perdida = { sucesso: false as const, hint: null, mensagem: "Não foi possível concluir." };
    const definir = vi.spyOn(lib, "definirSenha")
      .mockResolvedValueOnce(perdida)
      .mockResolvedValueOnce(perdida)
      .mockResolvedValueOnce(perdida)
      .mockResolvedValueOnce({ sucesso: false, hint: "senha_repetida", mensagem: "Essa já é a sua senha atual. Escolha outra." });
    vi.spyOn(lib, "senhaGravada").mockResolvedValue(false);
    montar();

    fireEvent.change(await screen.findByLabelText("Senha"), { target: { value: "senha-forte-1" } });
    fireEvent.change(screen.getByLabelText("Repita a senha"), { target: { value: "senha-forte-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar senha" }));

    expect(await screen.findByText(/A conexão caiu ao salvar a senha/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Aceitar o convite/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: /^Ir para o painel/ })).toBeDisabled();
    expect(screen.queryByText(/Senha salva/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(await screen.findByText("A conexão ainda não voltou. Tente de novo em instantes.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(await screen.findByText("Essa já é a sua senha atual. Escolha outra.")).toBeInTheDocument();
    expect(screen.queryByText(/A conexão caiu ao salvar a senha/)).not.toBeInTheDocument();
    expect(definir).toHaveBeenCalledTimes(4);
    expect(definir.mock.calls.every(([s]) => s === "senha-forte-1")).toBe(true);
  });


  it("quinta tentativa gravada com a resposta perdida e a repetição barrada pelo limite: segue incerta até a prova aparecer", async () => {
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: true });
    const limite = { sucesso: false as const, hint: "limite_tentativas", mensagem: "Muitas tentativas. Espere 15 minutos e tente de novo." };
    vi.spyOn(lib, "definirSenha")
      .mockResolvedValueOnce({ sucesso: false, hint: null, mensagem: "Não foi possível concluir." })
      .mockResolvedValueOnce(limite)
      .mockResolvedValueOnce(limite);
    vi.spyOn(lib, "senhaGravada").mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    vi.spyOn(lib, "renovarSessao").mockResolvedValue(true);
    montar();

    fireEvent.change(await screen.findByLabelText("Senha"), { target: { value: "senha-forte-1" } });
    fireEvent.change(screen.getByLabelText("Repita a senha"), { target: { value: "senha-forte-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar senha" }));

    expect(await screen.findByText(/A conexão caiu ao salvar a senha/)).toBeInTheDocument();
    expect(screen.getByText("Muitas tentativas. Espere 15 minutos e tente de novo.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Ir para o painel/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: /^Aceitar o convite/ })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(await screen.findByText("Senha salva. Agora é só aceitar o convite.")).toBeInTheDocument();
    expect(screen.queryByText(/A conexão caiu ao salvar a senha/)).not.toBeInTheDocument();
  });

  it("senha incerta guardada: o formulário some e só o \"Tentar de novo\" (com a mesma senha) resolve", async () => {
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: true });
    const perdida = { sucesso: false as const, hint: null, mensagem: "Não foi possível concluir." };
    vi.spyOn(lib, "definirSenha").mockResolvedValue(perdida);
    montar();

    fireEvent.change(await screen.findByLabelText("Senha"), { target: { value: "senha-forte-1" } });
    fireEvent.change(screen.getByLabelText("Repita a senha"), { target: { value: "senha-forte-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar senha" }));

    expect(await screen.findByText(/A conexão caiu ao salvar a senha/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Senha")).not.toBeInTheDocument();
    expect(screen.getByText(/A senha enviada ainda está sendo conferida/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Tentar de novo" })).toBeInTheDocument();
  });

  it("senha incerta herdada (sem a senha): a senha atual recusada (senha_repetida) sem prova não encerra a incerteza", async () => {
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: false });
    vi.spyOn(lib, "definirSenha")
      .mockResolvedValueOnce({ sucesso: false, hint: "senha_repetida", mensagem: "Essa já é a sua senha atual. Escolha outra." })
      .mockResolvedValueOnce({ sucesso: false, hint: "limite_tentativas", mensagem: "Muitas tentativas. Espere 15 minutos e tente de novo." });
    vi.spyOn(lib, "senhaGravada").mockResolvedValue(false);
    render(<ConvitesTela aoAceitar={vi.fn()} aoIrParaPainel={vi.fn()} gravacaoAnterior={Promise.resolve({ incerto: true })} />);

    expect(await screen.findByText(/A conexão caiu ao salvar a senha/)).toBeInTheDocument();
    expect(screen.getByText(/Digite a senha de novo no formulário/)).toBeInTheDocument();
    const salvar = (senha: string) => {
      fireEvent.change(screen.getByLabelText("Senha"), { target: { value: senha } });
      fireEvent.change(screen.getByLabelText("Repita a senha"), { target: { value: senha } });
      fireEvent.click(screen.getByRole("button", { name: "Salvar senha" }));
    };

    salvar("senha-atual-a");
    expect(await screen.findByText("Essa já é a sua senha atual. Escolha outra.")).toBeInTheDocument();
    expect(screen.getByText(/A conexão caiu ao salvar a senha/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Ir para o painel/ })).toBeDisabled();

    salvar("senha-forte-1");
    expect(await screen.findByText("Muitas tentativas. Espere 15 minutos e tente de novo.")).toBeInTheDocument();
    expect(screen.getByText(/A conexão caiu ao salvar a senha/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Ir para o painel/ })).toBeDisabled();
  });

  it("senha incerta herdada e a nova senha também sem resposta: o \"Tentar de novo\" com senha_repetida sem prova não encerra; a prova encerra", async () => {
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: false });
    const perdida = { sucesso: false as const, hint: null, mensagem: "Não foi possível concluir." };
    const repetida = { sucesso: false as const, hint: "senha_repetida", mensagem: "Essa já é a sua senha atual. Escolha outra." };
    vi.spyOn(lib, "definirSenha")
      .mockResolvedValueOnce(perdida)
      .mockResolvedValueOnce(perdida)
      .mockResolvedValueOnce(repetida)
      .mockResolvedValueOnce(repetida);
    vi.spyOn(lib, "senhaGravada").mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    vi.spyOn(lib, "renovarSessao").mockResolvedValue(true);
    render(<ConvitesTela aoAceitar={vi.fn()} aoIrParaPainel={vi.fn()} gravacaoAnterior={Promise.resolve({ incerto: true })} />);

    fireEvent.change(await screen.findByLabelText("Senha"), { target: { value: "senha-nova-c" } });
    fireEvent.change(screen.getByLabelText("Repita a senha"), { target: { value: "senha-nova-c" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar senha" }));
    expect(await screen.findByText(/A senha enviada ainda está sendo conferida/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(await screen.findByText("Essa já é a sua senha atual. Escolha outra.")).toBeInTheDocument();
    expect(screen.getByText(/A conexão caiu ao salvar a senha/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Ir para o painel/ })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(await screen.findByText("Senha salva. Agora é só aceitar o convite.")).toBeInTheDocument();
    expect(screen.queryByText(/A conexão caiu ao salvar a senha/)).not.toBeInTheDocument();
  });
});
