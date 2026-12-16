import { describe, it, expect, beforeEach, vi } from "vitest";
import { act, render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { ConvitesTela, decidirRecusaDoAceite, retomarAceite } from "../pages/painel/convites";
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

    // Sem o link (venceu, ou a sessão caiu na senha incerta): pede um link de acesso.
    const pedir = vi.spyOn(lib, "pedirLinkDeAcesso").mockResolvedValue({ sucesso: true });
    fireEvent.click(screen.getByRole("button", { name: /Receber um link de acesso/ }));
    fireEvent.change(screen.getByLabelText("E-mail do convite"), { target: { value: "ana@a.test" } });
    fireEvent.click(screen.getByRole("button", { name: "Enviar link" }));
    expect(await screen.findByText(/Se houver uma conta com esse e-mail/)).toBeInTheDocument();
    expect(pedir).toHaveBeenCalledWith("ana@a.test");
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
    expect(aceitar).toHaveBeenCalledWith("c1", "acad-leao", "professor");
  });

  it("convite reenviado com outro papel enquanto a tela estava aberta: não aceita, avisa e mostra o papel novo", async () => {
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: false });
    const aceitar = vi.spyOn(lib, "aceitarConvite").mockResolvedValue({
      sucesso: false, hint: "convite_mudou", mensagem: "Este convite mudou de papel desde que a lista foi aberta. Confira o papel e aceite de novo.",
    });
    const { aoAceitar } = montar();
    await screen.findByText("Academia Leão quer você na equipe como professor.");
    vi.mocked(lib.listarMeusConvites).mockResolvedValue([{ ...CONVITE, papel: "dono" }]);

    fireEvent.click(screen.getByRole("button", { name: /^Aceitar o convite/ }));
    expect(await screen.findByText(/mudou de papel desde que a lista foi aberta/)).toBeInTheDocument();
    expect(await screen.findByText("Academia Leão quer você na equipe como dono.")).toBeInTheDocument();
    expect(aceitar).toHaveBeenCalledTimes(1);
    expect(aoAceitar).not.toHaveBeenCalled();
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
    expect(definir).toHaveBeenCalledWith("senha-forte-1", undefined);
    expect(screen.queryByRole("heading", { name: "Crie sua senha" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Aceitar o convite/ })).toBeEnabled();
  });

  it("vínculo já aceito com a senha trocada fora do fluxo: senha nova sem convite e o acesso volta", async () => {
    vi.spyOn(lib, "listarMeusConvites").mockResolvedValue([]);
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: false, esperaProva: true });
    const definir = vi.spyOn(lib, "definirSenha").mockResolvedValue({ sucesso: true, sessaoRenovada: true });
    const { aoIrParaPainel } = montar();

    expect(await screen.findByRole("heading", { name: "Crie uma senha nova" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Aceite o convite" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ir para o painel" })).toBeEnabled();

    fireEvent.change(screen.getByLabelText("Senha"), { target: { value: "senha-forte-1" } });
    fireEvent.change(screen.getByLabelText("Repita a senha"), { target: { value: "senha-forte-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar senha" }));

    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Senha salva. Seu acesso à equipe voltou."));
    expect(definir).toHaveBeenCalledWith("senha-forte-1", undefined);
    expect(screen.queryByRole("heading", { name: "Crie uma senha nova" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Ir para o painel" }));
    expect(aoIrParaPainel).toHaveBeenCalled();
  });

  it("conta com MFA: pede o código do app e reenvia a mesma senha depois da verificação", async () => {
    vi.spyOn(lib, "listarMeusConvites").mockResolvedValue([]);
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: false, esperaProva: true, sessaoId: "s1" });
    const definir = vi.spyOn(lib, "definirSenha")
      .mockResolvedValueOnce({ sucesso: false, hint: "mfa_necessario", mensagem: "x" })
      .mockResolvedValueOnce({ sucesso: true, sessaoRenovada: true });
    const verificar = vi.spyOn(lib, "verificarSegundoFator")
      .mockResolvedValueOnce({ sucesso: false, mensagem: "Código inválido ou vencido." })
      .mockResolvedValueOnce({ sucesso: true });
    montar();

    fireEvent.change(await screen.findByLabelText("Senha"), { target: { value: "senha-forte-1" } });
    fireEvent.change(screen.getByLabelText("Repita a senha"), { target: { value: "senha-forte-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar senha" }));

    const campo = await screen.findByLabelText("Código do app autenticador");
    fireEvent.change(campo, { target: { value: "12" } });
    fireEvent.click(screen.getByRole("button", { name: "Verificar e salvar a senha" }));
    expect(screen.getByRole("alert")).toHaveTextContent("6 números");
    expect(verificar).not.toHaveBeenCalled();

    fireEvent.change(campo, { target: { value: "000000" } });
    fireEvent.click(screen.getByRole("button", { name: "Verificar e salvar a senha" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Código inválido"));
    expect(definir).toHaveBeenCalledTimes(1);

    fireEvent.change(screen.getByLabelText("Código do app autenticador"), { target: { value: "123 456" } });
    fireEvent.click(screen.getByRole("button", { name: "Verificar e salvar a senha" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Senha salva. Seu acesso à equipe voltou."));
    expect(verificar).toHaveBeenLastCalledWith("123456", "s1", undefined);
    expect(definir).toHaveBeenLastCalledWith("senha-forte-1", "s1");
  });

  it("conta com dois apps autenticadores: escolhe o app e o código vai para ele", async () => {
    vi.spyOn(lib, "listarMeusConvites").mockResolvedValue([]);
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: false, esperaProva: true, sessaoId: "s1" });
    vi.spyOn(lib, "definirSenha")
      .mockResolvedValueOnce({ sucesso: false, hint: "mfa_necessario", mensagem: "x" })
      .mockResolvedValueOnce({ sucesso: true, sessaoRenovada: true });
    vi.spyOn(lib, "listarFatoresDoApp").mockResolvedValue([
      { id: "f1", nome: "Celular antigo" },
      { id: "f2", nome: "Celular novo" },
    ]);
    const verificar = vi.spyOn(lib, "verificarSegundoFator").mockResolvedValue({ sucesso: true });
    montar();

    fireEvent.change(await screen.findByLabelText("Senha"), { target: { value: "senha-forte-1" } });
    fireEvent.change(screen.getByLabelText("Repita a senha"), { target: { value: "senha-forte-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar senha" }));

    fireEvent.change(await screen.findByLabelText("Código do app autenticador"), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Verificar e salvar a senha" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Escolha o app");
    expect(verificar).not.toHaveBeenCalled();

    fireEvent.click(screen.getByLabelText("Celular novo"));
    fireEvent.click(screen.getByRole("button", { name: "Verificar e salvar a senha" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Senha salva."));
    expect(verificar).toHaveBeenCalledWith("123456", "s1", "f2");
  });

  it("lista dos apps falhou ao abrir o código: a verificação traz as opções e o fluxo segue sem repetir a senha", async () => {
    vi.spyOn(lib, "listarMeusConvites").mockResolvedValue([]);
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: false, esperaProva: true, sessaoId: "s1" });
    const definir = vi.spyOn(lib, "definirSenha")
      .mockResolvedValueOnce({ sucesso: false, hint: "mfa_necessario", mensagem: "x" })
      .mockResolvedValueOnce({ sucesso: true, sessaoRenovada: true });
    vi.spyOn(lib, "listarFatoresDoApp").mockRejectedValue(new Error("rede"));
    const verificar = vi.spyOn(lib, "verificarSegundoFator")
      .mockResolvedValueOnce({
        sucesso: false,
        mensagem: "Escolha o app autenticador que gerou o código.",
        fatores: [{ id: "f1", nome: "Celular antigo" }, { id: "f2", nome: "Celular novo" }],
      })
      .mockResolvedValueOnce({ sucesso: true });
    montar();

    fireEvent.change(await screen.findByLabelText("Senha"), { target: { value: "senha-forte-1" } });
    fireEvent.change(screen.getByLabelText("Repita a senha"), { target: { value: "senha-forte-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar senha" }));

    fireEvent.change(await screen.findByLabelText("Código do app autenticador"), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Verificar e salvar a senha" }));
    fireEvent.click(await screen.findByLabelText("Celular novo"));
    fireEvent.click(screen.getByRole("button", { name: "Verificar e salvar a senha" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Senha salva."));
    expect(verificar).toHaveBeenLastCalledWith("123456", "s1", "f2");
    expect(definir).toHaveBeenLastCalledWith("senha-forte-1", "s1");
  });

  it("aceite recusado com academia_suspensa: as ações saem da linha, mesmo se a releitura falhar", async () => {
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: false });
    vi.spyOn(lib, "aceitarConvite").mockResolvedValue({
      sucesso: false,
      hint: "academia_suspensa",
      mensagem: "A assinatura desta academia está suspensa. Fale com a academia.",
    });
    montar();
    const aceitar = await screen.findByRole("button", { name: /^Aceitar o convite/ });
    vi.spyOn(lib, "listarMeusConvites").mockRejectedValue(new Error("rede"));
    fireEvent.click(aceitar);

    expect(await screen.findByText(/está suspensa. O convite só pode ser respondido/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Aceitar o convite/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Recusar o convite/ })).not.toBeInTheDocument();
    expect(screen.getByText("A assinatura desta academia está suspensa. Fale com a academia.")).toBeInTheDocument();
  });

  it("senha nova num login com senha (não pelo link): explica como entrar pelo link", async () => {
    vi.spyOn(lib, "listarMeusConvites").mockResolvedValue([]);
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: false, esperaProva: true });
    vi.spyOn(lib, "definirSenha").mockResolvedValue({ sucesso: false, hint: "convite_exige_link", mensagem: "x" });
    montar();

    fireEvent.change(await screen.findByLabelText("Senha"), { target: { value: "senha-forte-1" } });
    fireEvent.change(screen.getByLabelText("Repita a senha"), { target: { value: "senha-forte-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar senha" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Receber um link de acesso"));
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

  it("recusa de um convite reenviado com outro papel: nada é recusado, a lista mostra o papel novo", async () => {
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: false });
    const recusar = vi.spyOn(lib, "recusarConvite").mockResolvedValue({
      sucesso: false, hint: "convite_mudou", mensagem: "Este convite mudou de papel desde que a lista foi aberta. Confira o papel e aceite de novo.",
    });
    montar();
    fireEvent.click(await screen.findByRole("button", { name: /^Recusar o convite/ }));
    vi.mocked(lib.listarMeusConvites).mockResolvedValue([{ ...CONVITE, papel: "admin" }]);
    const lista = screen.getByRole("list", { name: "Convites pendentes" });
    fireEvent.click(within(lista).getByRole("button", { name: /^Confirmar a recusa/ }));

    expect(await screen.findByText(/mudou de papel desde que a lista foi aberta/)).toBeInTheDocument();
    expect(await screen.findByText(/quer você na equipe como admin/)).toBeInTheDocument();
    expect(recusar).toHaveBeenCalledWith("c1", "professor");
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
    expect(recusar).toHaveBeenCalledWith("c1", "professor");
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

  it("repetição recusada e a conferência do convite falha: fica incerto, sem dar o aceite por recusado", async () => {
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: false });
    vi.spyOn(lib, "aceitarConvite")
      .mockResolvedValueOnce({ sucesso: false, hint: null, mensagem: "Não foi possível concluir." })
      .mockResolvedValueOnce({ sucesso: false, hint: "convite_invalido", mensagem: "Este convite não vale mais." });
    vi.spyOn(lib, "meuConviteAceito").mockRejectedValue(new Error("rede"));
    const { aoAceitar } = montar();

    fireEvent.click(await screen.findByRole("button", { name: /^Aceitar o convite/ }));
    expect(await screen.findByText(/A conexão caiu durante o aceite do convite de Academia Leão/)).toBeInTheDocument();
    expect(screen.queryByText("Este convite não vale mais.")).not.toBeInTheDocument();
    expect(aoAceitar).not.toHaveBeenCalled();
  });

  it("primeiro aceite recusado com convite_invalido: confere o convite antes de dar por recusado", async () => {
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: false });
    vi.spyOn(lib, "aceitarConvite").mockResolvedValue({
      sucesso: false, hint: "convite_invalido", mensagem: "Este convite não vale mais.",
    });
    const aceito = vi.spyOn(lib, "meuConviteAceito").mockResolvedValue(false);
    montar();

    fireEvent.click(await screen.findByRole("button", { name: /^Aceitar o convite/ }));
    expect(await screen.findByText("Este convite não vale mais.")).toBeInTheDocument();
    expect(aceito).toHaveBeenCalledWith("c1");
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
    const confirmar = vi.spyOn(lib, "aceiteGravado").mockResolvedValue({ sucesso: true, sessaoRenovada: true });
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
    expect(confirmar.mock.calls[0].slice(0, 2)).toEqual(["c1", "acad-leao"]);
  });

  const salvar = async (senha = "senha-forte-1") => {
    fireEvent.change(await screen.findByLabelText("Senha"), { target: { value: senha } });
    fireEvent.change(screen.getByLabelText("Repita a senha"), { target: { value: senha } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar senha" }));
  };
  const perdida = { sucesso: false as const, hint: null, mensagem: "Não foi possível concluir.", operacao: "op1" };
  const LINK_NOVO = { sucesso: true as const, email: "ana@a.test" };

  it("senha com a resposta perdida e a prova desta operação: dá por salva, sem repetir", async () => {
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: true });
    const definir = vi.spyOn(lib, "definirSenha").mockResolvedValue(perdida);
    const prova = vi.spyOn(lib, "senhaGravada").mockResolvedValue("desta");
    vi.spyOn(lib, "renovarSessao").mockResolvedValue(false);
    montar();

    await salvar();
    expect(await screen.findByText(/Senha salva, mas a sua sessão ainda não foi atualizada/)).toBeInTheDocument();
    expect(definir).toHaveBeenCalledTimes(1);
    expect(prova).toHaveBeenCalledWith("op1", undefined);
    expect(screen.getByRole("button", { name: /^Aceitar o convite/ })).toBeDisabled();
  });

  it("login trocado em outra aba: a tela trava, e o link novo pendente não sai de todos os aparelhos", async () => {
    let trocar!: () => void;
    const observar = vi.spyOn(lib, "observarTrocaDeSessao").mockImplementation((_s, fn) => {
      trocar = fn;
      return () => {};
    });
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: true, sessaoId: "s1" });
    vi.spyOn(lib, "pendenciaDaSenha").mockResolvedValue({ sessaoId: "s1" });
    let enviado!: (r: { sucesso: true; email: string }) => void;
    const link = vi.spyOn(lib, "emailDaSessao").mockImplementation(() => new Promise((r) => (enviado = r)));
    const aoRecuperarSenha = vi.fn();
    render(<ConvitesTela aoAceitar={vi.fn()} aoIrParaPainel={vi.fn()} aoRecuperarSenha={aoRecuperarSenha} />);

    fireEvent.click(await screen.findByRole("button", { name: "Receber um link novo" }));
    await waitFor(() => expect(link).toHaveBeenCalledWith("s1"));
    expect(observar).toHaveBeenCalledWith("s1", expect.any(Function));
    act(() => trocar());
    expect(await screen.findByText(/O login mudou em outra aba/)).toBeInTheDocument();
    await act(async () => enviado({ sucesso: true, email: "ana@a.test" }));
    expect(aoRecuperarSenha).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Continuar com o login atual" })).toBeInTheDocument();
  });

  it("login trocado durante uma recusa pendente: a resposta não desfaz a trava nem carrega a lista do login novo", async () => {
    let trocar!: () => void;
    vi.spyOn(lib, "observarTrocaDeSessao").mockImplementation((_s, fn) => {
      trocar = fn;
      return () => {};
    });
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: false, sessaoId: "s1" });
    let soltar!: (r: lib.Resultado) => void;
    vi.spyOn(lib, "recusarConvite").mockImplementation(() => new Promise((r) => (soltar = r)));
    const listar = vi.spyOn(lib, "listarMeusConvites");
    montar();

    fireEvent.click(await screen.findByRole("button", { name: /^Recusar o convite/ }));
    const lista = screen.getByRole("list", { name: "Convites pendentes" });
    fireEvent.click(within(lista).getByRole("button", { name: /^Confirmar a recusa/ }));
    act(() => trocar());
    expect(await screen.findByText(/O login mudou em outra aba/)).toBeInTheDocument();
    const cargas = listar.mock.calls.length;
    await act(async () => soltar({ sucesso: true, sessaoRenovada: true }));

    expect(screen.getByText(/O login mudou em outra aba/)).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Convites pendentes" })).not.toBeInTheDocument();
    expect(listar.mock.calls.length).toBe(cargas);
  });

  it("link novo com a mesma sessão: a saída global vai presa a ela", async () => {
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: true, sessaoId: "s1" });
    vi.spyOn(lib, "pendenciaDaSenha").mockResolvedValue({ sessaoId: "s1" });
    vi.spyOn(lib, "emailDaSessao").mockResolvedValue(LINK_NOVO);
    const aoRecuperarSenha = vi.fn();
    render(<ConvitesTela aoAceitar={vi.fn()} aoIrParaPainel={vi.fn()} aoRecuperarSenha={aoRecuperarSenha} />);

    fireEvent.click(await screen.findByRole("button", { name: "Receber um link novo" }));
    await waitFor(() => expect(aoRecuperarSenha).toHaveBeenCalledWith("ana@a.test", "s1"));
  });

  it("a senha vai só pela sessão que abriu a tela", async () => {
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: true, sessaoId: "s-da-tela" });
    const definir = vi.spyOn(lib, "definirSenha").mockResolvedValue(lib.recusaComHint("sessao_trocada"));
    montar();

    await salvar();
    expect(await screen.findByText(/O login mudou em outra aba/)).toBeInTheDocument();
    expect(definir).toHaveBeenCalledWith("senha-forte-1", "s-da-tela");
  });

  it("senha com a resposta perdida e o login trocado em outra aba: pede para recarregar, sem dar a senha por salva", async () => {
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: true, sessaoId: "s1" });
    vi.spyOn(lib, "definirSenha").mockResolvedValue({ ...perdida, sessaoId: "s1" });
    const prova = vi.spyOn(lib, "senhaGravada").mockResolvedValue("trocada");
    const renovar = vi.spyOn(lib, "renovarSessao");
    montar();

    await salvar();
    expect(await screen.findByText(/O login mudou em outra aba/)).toBeInTheDocument();
    expect(prova).toHaveBeenCalledWith("op1", "s1");
    expect(renovar).not.toHaveBeenCalled();
    expect(screen.queryByText(/Senha salva/)).not.toBeInTheDocument();
  });

  it("senha incerta: Conferir de novo, sem reenviar; sem prova continua travada, com a prova desta operação dá por salva", async () => {
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: true, sessaoId: "s1" });
    const definir = vi.spyOn(lib, "definirSenha").mockResolvedValue({ ...perdida, sessaoId: "s1" });
    const prova = vi.spyOn(lib, "senhaGravada").mockResolvedValueOnce(null).mockResolvedValueOnce(null).mockResolvedValue("desta");
    vi.spyOn(lib, "renovarSessao").mockResolvedValue(true);
    montar();

    await salvar();
    fireEvent.click(await screen.findByRole("button", { name: "Conferir de novo" }));
    expect(await screen.findByText(/A senha ainda não aparece como salva/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Senha")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Conferir de novo" }));
    expect(await screen.findByText(/Senha salva/)).toBeInTheDocument();
    expect(screen.queryByText(/A conexão caiu ao salvar a senha/)).not.toBeInTheDocument();
    expect(prova.mock.calls).toEqual([["op1", "s1"], ["op1", "s1"], ["op1", "s1"]]);
    expect(definir).toHaveBeenCalledTimes(1);
  });

  it("senha incerta herdada (sem a operação): Conferir de novo libera com uma prova desta sessão", async () => {
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: true, sessaoId: "s1" });
    vi.spyOn(lib, "pendenciaDaSenha").mockResolvedValue({ sessaoId: "s1" });
    const resolvida = vi.spyOn(lib, "senhaResolvida").mockResolvedValue(true);
    vi.spyOn(lib, "renovarSessao").mockResolvedValue(true);
    render(<ConvitesTela aoAceitar={vi.fn()} aoIrParaPainel={vi.fn()} aoRecuperarSenha={vi.fn()} />);

    fireEvent.click(await screen.findByRole("button", { name: "Conferir de novo" }));
    expect(await screen.findByText(/Senha salva/)).toBeInTheDocument();
    expect(resolvida).toHaveBeenCalledWith("s1");
  });

  it("senha com a resposta perdida e a prova de outra operação (outra aba criou a senha): avisa e tira o formulário", async () => {
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: true });
    const definir = vi.spyOn(lib, "definirSenha").mockResolvedValue(perdida);
    vi.spyOn(lib, "senhaGravada").mockResolvedValue("outra");
    const renovar = vi.spyOn(lib, "renovarSessao");
    montar();

    await salvar();
    expect(await screen.findByText("A senha desta sessão já foi criada em outra aba. Use a senha criada lá.")).toBeInTheDocument();
    expect(screen.queryByLabelText("Senha")).not.toBeInTheDocument();
    expect(screen.queryByText(/A conexão caiu ao salvar a senha/)).not.toBeInTheDocument();
    expect(definir).toHaveBeenCalledTimes(1);
    expect(renovar).not.toHaveBeenCalled();
  });

  it("senha_ja_definida na resposta: avisa e tira o formulário", async () => {
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: true });
    vi.spyOn(lib, "definirSenha").mockResolvedValue({
      sucesso: false,
      hint: "senha_ja_definida",
      mensagem: "A senha desta sessão já foi criada em outra aba. Use a senha criada lá.",
    });
    const prova = vi.spyOn(lib, "senhaGravada");
    montar();

    await salvar();
    expect(await screen.findByText("A senha desta sessão já foi criada em outra aba. Use a senha criada lá.")).toBeInTheDocument();
    expect(screen.queryByLabelText("Senha")).not.toBeInTheDocument();
    expect(prova).not.toHaveBeenCalled();
  });

  it("senha com a resposta perdida e sem a prova: não repete nem aceita outra senha; manda um link novo e sai de todos os aparelhos", async () => {
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: true });
    const definir = vi.spyOn(lib, "definirSenha").mockResolvedValue(perdida);
    vi.spyOn(lib, "senhaGravada").mockResolvedValue(null);
    const link = vi.spyOn(lib, "emailDaSessao").mockResolvedValue(LINK_NOVO);
    const aoRecuperarSenha = vi.fn();
    render(<ConvitesTela aoAceitar={vi.fn()} aoIrParaPainel={vi.fn()} aoRecuperarSenha={aoRecuperarSenha} />);

    await salvar();
    expect(await screen.findByText(/A conexão caiu ao salvar a senha/)).toBeInTheDocument();
    expect(screen.getByText(/peça um link novo/i)).toBeInTheDocument();
    expect(screen.queryByLabelText("Senha")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Tentar de novo" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Aceitar o convite/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: /^Ir para o painel/ })).toBeDisabled();
    expect(definir).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Receber um link novo" }));
    await waitFor(() => expect(aoRecuperarSenha).toHaveBeenCalledTimes(1));
    expect(link).toHaveBeenCalledTimes(1);
    expect(aoRecuperarSenha).toHaveBeenCalledWith("ana@a.test", undefined);
  });

  it("link novo que não sai: mostra o erro e não sai (a sessão segue travada)", async () => {
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: true });
    vi.spyOn(lib, "definirSenha").mockResolvedValue(perdida);
    vi.spyOn(lib, "senhaGravada").mockResolvedValue(null);
    vi.spyOn(lib, "emailDaSessao").mockResolvedValue({ sucesso: false, mensagem: "Muitos pedidos seguidos. Espere um minuto e peça o link de novo." });
    const aoRecuperarSenha = vi.fn();
    render(<ConvitesTela aoAceitar={vi.fn()} aoIrParaPainel={vi.fn()} aoRecuperarSenha={aoRecuperarSenha} />);

    await salvar();
    fireEvent.click(await screen.findByRole("button", { name: "Receber um link novo" }));
    expect(await screen.findByText(/Muitos pedidos seguidos/)).toBeInTheDocument();
    expect(aoRecuperarSenha).not.toHaveBeenCalled();
    expect(screen.queryByLabelText("Senha")).not.toBeInTheDocument();
  });

  it("senha com a resposta perdida e a prova sem resposta (sem conexão): também só o link novo", async () => {
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: true });
    vi.spyOn(lib, "definirSenha").mockResolvedValue(perdida);
    vi.spyOn(lib, "senhaGravada").mockRejectedValue(new Error("rede"));
    render(<ConvitesTela aoAceitar={vi.fn()} aoIrParaPainel={vi.fn()} aoRecuperarSenha={vi.fn()} />);

    await salvar();
    expect(await screen.findByText(/A conexão caiu ao salvar a senha/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Senha")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Receber um link novo" })).toBeInTheDocument();
  });

  it("senha_repetida sem resposta perdida antes é a recusa de sempre, sem consultar a prova", async () => {
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: true });
    vi.spyOn(lib, "definirSenha").mockResolvedValue({ sucesso: false, hint: "senha_repetida", mensagem: "Essa já é a sua senha atual. Escolha outra." });
    const prova = vi.spyOn(lib, "senhaGravada").mockResolvedValue("desta");
    montar();

    await salvar();
    expect(await screen.findByText("Essa já é a sua senha atual. Escolha outra.")).toBeInTheDocument();
    expect(prova).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Senha")).toBeInTheDocument();
  });

  it("senha incerta herdada de outra montagem: sem formulário, só o link novo", async () => {
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: true });
    vi.spyOn(lib, "pendenciaDaSenha").mockResolvedValue({ sessaoId: "s1" });
    const definir = vi.spyOn(lib, "definirSenha");
    vi.spyOn(lib, "emailDaSessao").mockResolvedValue(LINK_NOVO);
    const aoRecuperarSenha = vi.fn();
    render(<ConvitesTela aoAceitar={vi.fn()} aoIrParaPainel={vi.fn()} aoRecuperarSenha={aoRecuperarSenha}
      gravacaoAnterior={Promise.resolve({ incerto: true })} />);

    expect(await screen.findByText(/A conexão caiu ao salvar a senha/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Receber um link novo" })).toBeEnabled());
    expect(screen.queryByLabelText("Senha")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Tentar de novo" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Aceitar o convite/ })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Receber um link novo" }));
    await waitFor(() => expect(aoRecuperarSenha).toHaveBeenCalledTimes(1));
    expect(definir).not.toHaveBeenCalled();
  });

  it("página recarregada com a senha desta sessão sem resposta: trava de novo, sem formulário", async () => {
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: true });
    const pendente = vi.spyOn(lib, "pendenciaDaSenha").mockResolvedValue({ sessaoId: "s1" });
    render(<ConvitesTela aoAceitar={vi.fn()} aoIrParaPainel={vi.fn()} aoRecuperarSenha={vi.fn()} />);

    expect(await screen.findByText(/A conexão caiu ao salvar a senha/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Senha")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Aceitar o convite/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Receber um link novo" })).toBeInTheDocument();
    expect(pendente).toHaveBeenCalled();
  });

  it("carga junto com uma gravação herdada ainda a caminho não confere a senha antes de ela terminar", async () => {
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: true });
    const pendente = vi.spyOn(lib, "pendenciaDaSenha").mockResolvedValue(null);
    let terminar!: (v: null) => void;
    render(<ConvitesTela aoAceitar={vi.fn()} aoIrParaPainel={vi.fn()}
      gravacaoAnterior={new Promise((r) => (terminar = r))} />);

    await screen.findByLabelText("Senha");
    expect(pendente).not.toHaveBeenCalled();
    terminar(null);
    await waitFor(() => expect(pendente).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(/A conexão caiu ao salvar a senha/)).not.toBeInTheDocument();
  });

  it("primeira carga com erro e a nova tentativa: confere a senha sem resposta antes de liberar o formulário", async () => {
    vi.spyOn(lib, "situacaoDaConta")
      .mockRejectedValueOnce(new Error("rede"))
      .mockResolvedValue({ sessao: true, definirSenha: true });
    const pendente = vi.spyOn(lib, "pendenciaDaSenha").mockResolvedValue({ sessaoId: "s1" });
    render(<ConvitesTela aoAceitar={vi.fn()} aoIrParaPainel={vi.fn()} aoRecuperarSenha={vi.fn()} />);

    fireEvent.click(await screen.findByRole("button", { name: "Tentar de novo" }));
    expect(await screen.findByText(/A conexão caiu ao salvar a senha/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Senha")).not.toBeInTheDocument();
    expect(pendente).toHaveBeenCalledTimes(1);
  });

  it("recarga herdada que falha antes de a tela carregar: mostra o erro e o Tentar de novo, que confere a senha", async () => {
    let primeira!: (v: { sessao: true; definirSenha: boolean }) => void;
    vi.spyOn(lib, "situacaoDaConta")
      .mockImplementationOnce(() => new Promise((r) => (primeira = r)))
      .mockRejectedValueOnce(new Error("rede"))
      .mockResolvedValue({ sessao: true, definirSenha: true });
    const pendente = vi.spyOn(lib, "pendenciaDaSenha").mockResolvedValue({ sessaoId: "s1" });
    render(<ConvitesTela aoAceitar={vi.fn()} aoIrParaPainel={vi.fn()} aoRecuperarSenha={vi.fn()}
      gravacaoAnterior={Promise.resolve(null)} />);

    expect(await screen.findByText(/Não foi possível carregar os seus convites/)).toBeInTheDocument();
    primeira({ sessao: true, definirSenha: true });
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(await screen.findByText(/A conexão caiu ao salvar a senha/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Senha")).not.toBeInTheDocument();
    expect(pendente).toHaveBeenCalled();
  });

  it("retomada do aceite incerto recusada por suspensão: as ações saem, mesmo se a releitura falhar", async () => {
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: false });
    vi.spyOn(lib, "aceiteNaAba").mockResolvedValue({ conviteId: "c1", academiaId: "acad-leao", papel: "professor" });
    vi.spyOn(lib, "aceitarConvite").mockResolvedValue({
      sucesso: false,
      hint: "academia_suspensa",
      mensagem: "A assinatura desta academia está suspensa. Fale com a academia.",
    });
    montar();

    expect(await screen.findByText(/A conexão caiu durante o aceite do convite/)).toBeInTheDocument();
    vi.mocked(lib.listarMeusConvites).mockRejectedValue(new Error("rede"));
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));

    expect(await screen.findByText(/está suspensa. O convite só pode ser respondido/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Aceitar o convite/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Recusar o convite/ })).not.toBeInTheDocument();
  });

  it("aceite sem resposta: recusar o mesmo convite fica travado até a tentativa se resolver", async () => {
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: false });
    // Resposta perdida na tentativa e na repetição: o aceite fica incerto.
    vi.spyOn(lib, "aceitarConvite").mockResolvedValue({ sucesso: false, hint: null, mensagem: "x" });
    const recusar = vi.spyOn(lib, "recusarConvite").mockResolvedValue({ sucesso: true, sessaoRenovada: true });
    montar();

    fireEvent.click(await screen.findByRole("button", { name: /^Aceitar o convite/ }));
    expect(await screen.findByText(/A conexão caiu durante o aceite do convite/)).toBeInTheDocument();
    const botao = await screen.findByRole("button", { name: /^Recusar o convite/ });
    await waitFor(() => expect(botao).toBeDisabled());
    expect(screen.getByText(/Resolva acima antes de recusar/)).toBeInTheDocument();
    fireEvent.click(botao);
    expect(screen.queryByRole("button", { name: /^Confirmar a recusa/ })).not.toBeInTheDocument();
    expect(recusar).not.toHaveBeenCalled();
  });

  it("recarregada com marca de aceite e a sessão ilegível: fica no erro, sem oferecer recusar", async () => {
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: false });
    const naAba = vi.spyOn(lib, "aceiteNaAba").mockRejectedValueOnce(new Error("rede"));
    montar();

    expect(await screen.findByText(/Não foi possível/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Recusar o convite/ })).not.toBeInTheDocument();

    // A conexão volta: a próxima carga acha o aceite pendente e trava.
    naAba.mockResolvedValue({ conviteId: "c1", academiaId: "acad-leao", papel: "professor" });
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(await screen.findByText(/A conexão caiu durante o aceite do convite/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: /^Recusar o convite/ })).toBeDisabled());
  });

  it("recarregada com um aceite desta aba a caminho: trava e oferece repetir o aceite", async () => {
    vi.spyOn(lib, "situacaoDaConta").mockResolvedValue({ sessao: true, definirSenha: false });
    vi.spyOn(lib, "aceiteNaAba").mockResolvedValue({ conviteId: "c1", academiaId: "acad-leao" });
    const aceitar = vi.spyOn(lib, "aceitarConvite").mockResolvedValue({ sucesso: true, sessaoRenovada: true });
    const { aoAceitar } = montar();

    expect(await screen.findByText(/A conexão caiu durante o aceite do convite/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    await waitFor(() => expect(aoAceitar).toHaveBeenCalledWith("acad-leao"));
    expect(aceitar).toHaveBeenCalledWith("c1", "acad-leao", undefined);
  });
});

describe("convites: aceite confirmado depois de uma resposta perdida", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("repetição sem conseguir ler a sessão ou gravar a marca: continua incerta (a marca e a trava da recusa ficam)", async () => {
    vi.spyOn(lib, "aceitarConvite")
      .mockResolvedValueOnce({ sucesso: false, hint: "sessao_ilegivel", mensagem: "x" })
      .mockResolvedValueOnce({ sucesso: false, hint: "sem_armazenamento", mensagem: "x" });
    expect(await retomarAceite("c1", "a")).toBeNull();
    expect(await retomarAceite("c1", "a")).toBeNull();
  });

  it("passa pela mesma transição do aceite normal (marca de renovação da sessão da tentativa)", async () => {
    vi.spyOn(lib, "meuConviteAceito").mockResolvedValue(true);
    const gravado = vi.spyOn(lib, "aceiteGravado").mockResolvedValue({ sucesso: true, sessaoRenovada: false });
    const esquecer = vi.spyOn(lib, "esquecerAceite");
    const res = await decidirRecusaDoAceite("c1", "a", { sucesso: false, hint: "ja_membro", mensagem: "x", sessaoId: "s1" });
    expect(res).toEqual({ sucesso: true, sessaoRenovada: false });
    expect(gravado).toHaveBeenCalledWith("c1", "a", "s1");
    expect(esquecer).not.toHaveBeenCalled();
  });
});
