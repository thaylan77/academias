import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { EquipeSecao } from "../pages/painel/equipe";
import { PainelContexto } from "../pages/painel/contexto";
import * as lib from "../lib/equipe";
import * as painel from "../lib/painel";
import { AcademiaDoMembro, PapelPainel } from "../lib/painel";

const futuro = (dias: number) => new Date(Date.now() + dias * 24 * 60 * 60 * 1000 + 60_000).toISOString();

const MEMBROS: lib.Membro[] = [
  { user_id: "u-dono", email: "dono@x.test", papel: "dono", ativo: true },
  { user_id: "u-admin", email: "admin@x.test", papel: "admin", ativo: true },
  { user_id: "u-prof", email: "carla@x.test", papel: "professor", ativo: true },
  { user_id: "u-antigo", email: null, papel: "recepcao", ativo: true },
  { user_id: "u-inativo", email: "pedro@x.test", papel: "professor", ativo: false },
  { user_id: "u-dono-inativo", email: "velho@x.test", papel: "dono", ativo: false },
  { user_id: "u-totem", email: "totem@x.test", papel: "totem", ativo: true },
];

const CONVITES: lib.ConvitePendente[] = [
  { id: "c-ana", email: "ana@x.test", papel: "professor", expira_em: futuro(6), de_quem_pode: true },
  { id: "c-dono", email: "socio@x.test", papel: "dono", expira_em: futuro(3), de_quem_pode: true },
  { id: "c-vencido", email: "lia@x.test", papel: "recepcao", expira_em: futuro(-1), de_quem_pode: true },
];

function montar(papel: PapelPainel, eu = "u-dono", ativa = true) {
  vi.spyOn(painel, "usuarioDaSessao").mockResolvedValue(eu);
  const academia: AcademiaDoMembro = { academia_id: "acad-a", nome: "A", slug: "a", papel, ativa, fuso: "America/Fortaleza" };
  vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([academia]);
  render(
    <PainelContexto.Provider value={{ academia, item: null, abrir: vi.fn() }}>
      <EquipeSecao />
    </PainelContexto.Provider>
  );
}

const grupo = (nome: string) => screen.findByRole("region", { name: nome });

describe("Painel: equipe", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(lib, "listarEquipe").mockResolvedValue(MEMBROS);
    vi.spyOn(lib, "listarConvitesPendentes").mockResolvedValue(CONVITES);
  });

  it("agrupa por papel, com os convites pendentes no grupo do papel e o resto fora da equipe", async () => {
    montar("dono");

    const professores = await grupo("Professores");
    expect(lib.listarEquipe).toHaveBeenCalledWith("acad-a");
    expect(professores).toHaveTextContent("carla@x.test");
    expect(professores).toHaveTextContent("ana@x.test convite enviado, vence em 6 dias");
    expect(await grupo("Dono")).toHaveTextContent("dono@x.test (você)");
    expect(await grupo("Recepção")).toHaveTextContent("sem e-mail confirmado");
    expect(await grupo("Totem")).toHaveTextContent("totem@x.test");

    const fora = await grupo("Fora da equipe");
    expect(fora).toHaveTextContent("pedro@x.test professor, inativo");
    expect(fora).toHaveTextContent("lia@x.test recepcionista, convite vencido");
    expect(within(fora).getAllByRole("button", { name: /^Reativar/ })).toHaveLength(2);
    expect(within(fora).getByRole("button", { name: /^Convidar de novo/ })).toBeInTheDocument();
  });

  it("o dono convida qualquer papel, inclusive dono", async () => {
    montar("dono");
    expect(await screen.findByRole("button", { name: "+ Convidar dono" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "+ Convidar administrador" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "+ Convidar professor" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "+ Convidar recepcionista" })).toBeInTheDocument();
  });

  it("o admin não convida dono nem age sobre dono (membro, convite ou inativo)", async () => {
    montar("admin", "u-admin");

    const dono = await grupo("Dono");
    expect(within(dono).queryByRole("button")).not.toBeInTheDocument();
    expect(dono).toHaveTextContent("socio@x.test");
    expect(screen.getByRole("button", { name: "+ Convidar administrador" })).toBeInTheDocument();

    const fora = await grupo("Fora da equipe");
    expect(within(fora).getAllByRole("button", { name: /^Reativar/ })).toHaveLength(1);

    // Trocar papel não oferece dono.
    const prof = await grupo("Professores");
    fireEvent.click(within(prof).getAllByRole("button", { name: /^Trocar o papel/ })[0]);
    const opcoes = within(screen.getByRole("combobox", { name: /^Novo papel/ })).getAllByRole("option");
    expect(opcoes.map((o) => o.textContent)).toEqual(["Administração", "Professor", "Recepção"]);
  });

  it("academia suspensa mostra a equipe sem nenhuma ação", async () => {
    montar("dono", "u-dono", false);
    await grupo("Professores");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("convida pela linha do grupo e mostra a mesma mensagem, saia ou não o e-mail", async () => {
    const convidar = vi.spyOn(lib, "convidar").mockResolvedValue({ sucesso: true });
    montar("dono");

    fireEvent.click(await screen.findByRole("button", { name: "+ Convidar professor" }));
    fireEvent.change(screen.getByLabelText("E-mail do novo professor"), { target: { value: " bia@x.test " } });
    fireEvent.click(screen.getByRole("button", { name: "Enviar convite" }));

    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        "Convite criado. Se o e-mail não chegar em alguns minutos, reenvie."
      )
    );
    expect(convidar).toHaveBeenCalledWith("acad-a", "bia@x.test", "professor");
    expect(lib.listarEquipe).toHaveBeenCalledTimes(2);
  });

  it("reenvia e cancela um convite pendente; o erro aparece na linha dele", async () => {
    const convidar = vi.spyOn(lib, "convidar").mockResolvedValue({
      sucesso: false,
      mensagem: lib.mensagemDoHint("convite_reenvio_cedo"),
    });
    const cancelar = vi.spyOn(lib, "cancelarConvite").mockResolvedValue({ sucesso: true });
    montar("dono");

    const prof = await grupo("Professores");
    fireEvent.click(within(prof).getByRole("button", { name: /^Reenviar o convite/ }));
    await waitFor(() => expect(within(prof).getByRole("alert")).toHaveTextContent("Espere um minuto"));
    // O reenvio leva o id do convite visto: o servidor confere papel e status.
    expect(convidar).toHaveBeenCalledWith("acad-a", "ana@x.test", "professor", "c-ana");

    fireEvent.click(within(prof).getByRole("button", { name: /^Cancelar o convite/ }));
    await waitFor(() => expect(within(prof).getByRole("status")).toHaveTextContent("Convite cancelado."));
    expect(cancelar).toHaveBeenCalledWith("c-ana", "professor");
  });

  it("troca o papel de um membro", async () => {
    const trocar = vi.spyOn(lib, "trocarPapel").mockResolvedValue({ sucesso: true });
    montar("dono");

    const prof = await grupo("Professores");
    fireEvent.click(within(prof).getAllByRole("button", { name: /^Trocar o papel/ })[0]);
    const salvar = screen.getByRole("button", { name: "Salvar" });
    expect(salvar).toBeDisabled();
    fireEvent.change(screen.getByRole("combobox", { name: /^Novo papel/ }), { target: { value: "admin" } });
    fireEvent.click(salvar);

    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Papel trocado para Administração."));
    expect(trocar).toHaveBeenCalledWith("acad-a", "u-prof", "admin", { papel: "professor", ativo: true });
  });

  it("dono rebaixado a admin durante uma troca recusada: o formulário perde a opção dono e não reenvia", async () => {
    const trocar = vi.spyOn(lib, "trocarPapel").mockResolvedValue({
      sucesso: false,
      mensagem: "Você não pode atribuir esse papel.",
    });
    montar("dono");
    const prof = await grupo("Professores");
    fireEvent.click(within(prof).getAllByRole("button", { name: /^Trocar o papel/ })[0]);
    fireEvent.change(screen.getByRole("combobox", { name: /^Novo papel/ }), { target: { value: "dono" } });

    // Rebaixado em outra sessão: a releitura depois da recusa traz admin.
    vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([
      { academia_id: "acad-a", nome: "A", slug: "a", papel: "admin", ativa: true, fuso: "America/Fortaleza" },
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));

    await waitFor(() =>
      expect(screen.queryByRole("option", { name: "Dono" })).not.toBeInTheDocument()
    );
    const combo = screen.queryByRole("combobox", { name: /^Novo papel/ });
    if (combo) {
      expect((combo as HTMLSelectElement).value).not.toBe("dono");
      const salvar = screen.getByRole("button", { name: "Salvar" });
      expect(salvar).toBeDisabled();
      fireEvent.click(salvar);
    }
    expect(trocar).toHaveBeenCalledTimes(1);
  });

  it("desativar pede confirmação e mostra o último dono pelo hint", async () => {
    const desativar = vi.spyOn(lib, "definirAtivo").mockResolvedValue({
      sucesso: false,
      mensagem: lib.mensagemDoHint("ultimo_dono"),
    });
    montar("dono");

    const dono = await grupo("Dono");
    fireEvent.click(within(dono).getByRole("button", { name: /^Desativar/ }));
    expect(dono).toHaveTextContent("Tirar você mesmo da equipe?");
    fireEvent.click(within(dono).getByRole("button", { name: /^Confirmar: desativar/ }));

    await waitFor(() => expect(within(dono).getByRole("alert")).toHaveTextContent("pelo menos um dono ativo"));
    expect(desativar).toHaveBeenCalledWith("acad-a", "u-dono", false, { papel: "dono", ativo: true });
  });

  it("vínculos sem e-mail: código da conta distingue os dois e nenhum sobe a dono ou admin por aqui", async () => {
    vi.spyOn(lib, "listarEquipe").mockResolvedValue([
      ...MEMBROS,
      { user_id: "abc12300-0000-0000-0000-000000000000", email: null, papel: "professor", ativo: true },
      { user_id: "def45600-0000-0000-0000-000000000000", email: null, papel: "professor", ativo: true },
      { user_id: "fff99900-0000-0000-0000-000000000000", email: null, papel: "admin", ativo: false },
    ]);
    montar("dono");

    const prof = await grupo("Professores");
    expect(prof).toHaveTextContent("conta abc123");
    expect(prof).toHaveTextContent("conta def456");
    const trocas = within(prof).getAllByRole("button", { name: /^Trocar o papel/ });
    fireEvent.click(trocas.find((b) => b.getAttribute("aria-label")?.includes("abc123"))!);
    const opcoes = within(screen.getByRole("combobox", { name: /^Novo papel/ }))
      .getAllByRole("option")
      .map((o) => o.textContent);
    expect(opcoes).not.toContain("Dono");
    expect(opcoes).not.toContain("Administração");

    const fora = await grupo("Fora da equipe");
    expect(within(fora).queryByRole("button", { name: /Reativar .*fff999/ })).not.toBeInTheDocument();
    expect(fora).toHaveTextContent("convide pelo e-mail");
  });

  it("reenvio de um convite que mudou em outra sessão: avisa e recarrega a lista", async () => {
    vi.spyOn(lib, "convidar").mockResolvedValue({ sucesso: false, mensagem: lib.mensagemDoHint("convite_mudou") });
    montar("dono");
    const dono = await grupo("Dono");
    const antes = vi.mocked(lib.listarConvitesPendentes).mock.calls.length;
    fireEvent.click(within(dono).getByRole("button", { name: /^Reenviar o convite de socio/ }));
    await waitFor(() => expect(within(dono).getByRole("alert")).toHaveTextContent("mudou desde que a lista foi aberta"));
    expect(lib.convidar).toHaveBeenCalledWith("acad-a", "socio@x.test", "dono", "c-dono");
    await waitFor(() => expect(vi.mocked(lib.listarConvitesPendentes).mock.calls.length).toBeGreaterThan(antes));
  });

  it("cancelar um convite reenviado com outro papel: avisa e recarrega a lista", async () => {
    const cancelar = vi.spyOn(lib, "cancelarConvite").mockResolvedValue({ sucesso: false, mensagem: lib.mensagemDoHint("convite_mudou") });
    montar("dono");
    const prof = await grupo("Professores");
    const antes = vi.mocked(lib.listarConvitesPendentes).mock.calls.length;
    fireEvent.click(within(prof).getByRole("button", { name: /^Cancelar o convite de ana/ }));
    await waitFor(() => expect(within(prof).getByRole("alert")).toHaveTextContent("mudou desde que a lista foi aberta"));
    expect(cancelar).toHaveBeenCalledWith("c-ana", "professor");
    await waitFor(() => expect(vi.mocked(lib.listarConvitesPendentes).mock.calls.length).toBeGreaterThan(antes));
  });

  it("falha ao carregar mostra o erro e deixa tentar de novo", async () => {
    vi.spyOn(lib, "listarEquipe").mockRejectedValueOnce(new Error("rede"));
    montar("dono");

    expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível carregar a equipe");
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(await grupo("Professores")).toHaveTextContent("carla@x.test");
  });

  it("convite cancelado sai do quadro e o aviso vai para o topo", async () => {
    vi.spyOn(lib, "cancelarConvite").mockResolvedValue({ sucesso: true });
    montar("dono");

    const prof = await grupo("Professores");
    vi.spyOn(lib, "listarConvitesPendentes").mockResolvedValue(CONVITES.filter((c) => c.id !== "c-ana"));
    fireEvent.click(within(prof).getByRole("button", { name: /^Cancelar o convite de ana/ }));

    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Convite cancelado."));
    expect(await grupo("Professores")).not.toHaveTextContent("ana@x.test");
  });

  it("exceção na ação libera os botões e mostra o erro", async () => {
    vi.spyOn(lib, "cancelarConvite").mockRejectedValue(new Error("rede"));
    montar("dono");

    const prof = await grupo("Professores");
    fireEvent.click(within(prof).getByRole("button", { name: /^Cancelar o convite de ana/ }));

    await waitFor(() => expect(within(prof).getByRole("alert")).toHaveTextContent("Não foi possível concluir"));
    expect(within(prof).getByRole("button", { name: /^Reenviar o convite de ana/ })).toBeEnabled();
  });

  it("falha ao recarregar depois de uma ação não apaga o quadro", async () => {
    vi.spyOn(lib, "convidar").mockResolvedValue({ sucesso: true });
    montar("dono");

    const prof = await grupo("Professores");
    vi.spyOn(lib, "listarEquipe").mockRejectedValue(new Error("rede"));
    fireEvent.click(within(prof).getByRole("button", { name: /^Reenviar o convite de ana/ }));

    await waitFor(() => expect(screen.getByText(/Não foi possível atualizar a lista/)).toBeInTheDocument());
    expect(await grupo("Professores")).toHaveTextContent("carla@x.test");
    // Falha passageira: a lista fica, mas só para leitura.
    expect(screen.queryByRole("button", { name: /Convidar/ })).not.toBeInTheDocument();
  });

  it("admin rebaixado em outra sessão: a recusa sem_permissao da releitura tira e-mails e convites da tela", async () => {
    vi.spyOn(lib, "convidar").mockResolvedValue({ sucesso: true });
    montar("admin", "u-admin");

    const prof = await grupo("Professores");
    vi.spyOn(lib, "listarEquipe").mockRejectedValue({ message: "sem permissão", hint: "sem_permissao" });
    fireEvent.click(within(prof).getByRole("button", { name: /^Reenviar o convite de ana/ }));

    expect(await screen.findByText(/Você não tem mais acesso à equipe desta academia/)).toBeInTheDocument();
    expect(screen.queryByText("carla@x.test")).not.toBeInTheDocument();
    expect(screen.queryByText(/ana@x.test/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Recarregar o painel" })).toBeInTheDocument();
  });

  it("permissões relidas ao entrar: trial vencido ou papel rebaixado em outra sessão escondem as ações", async () => {
    vi.spyOn(painel, "usuarioDaSessao").mockResolvedValue("u-dono");
    const academia: AcademiaDoMembro = { academia_id: "acad-a", nome: "A", slug: "a", papel: "dono", ativa: true, fuso: "America/Fortaleza" };
    const minhas = vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([{ ...academia, ativa: false }]);
    const { unmount } = render(
      <PainelContexto.Provider value={{ academia, item: null, abrir: vi.fn() }}>
        <EquipeSecao />
      </PainelContexto.Provider>
    );
    await grupo("Professores");
    expect(screen.queryByRole("button", { name: /Convidar/ })).not.toBeInTheDocument();
    unmount();

    // Dono que virou admin: não age sobre donos nem convida dono.
    minhas.mockResolvedValue([{ ...academia, papel: "admin" }]);
    render(
      <PainelContexto.Provider value={{ academia, item: null, abrir: vi.fn() }}>
        <EquipeSecao />
      </PainelContexto.Provider>
    );
    await grupo("Professores");
    expect(screen.queryByRole("button", { name: "+ Convidar dono" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Convidar professor/ })).toBeInTheDocument();
  });

  it("falha de rede que chega antes da negativa: a perda de acesso confirmada vence", async () => {
    vi.spyOn(lib, "convidar").mockResolvedValue({ sucesso: true });
    montar("admin", "u-admin");
    const prof = await grupo("Professores");

    // Convites falham por rede na hora; a equipe nega depois.
    vi.spyOn(lib, "listarConvitesPendentes").mockRejectedValue(new Error("rede"));
    vi.spyOn(lib, "listarEquipe").mockImplementation(
      () => new Promise((_, rejeitar) => setTimeout(() => rejeitar({ hint: "sem_permissao" }), 20))
    );
    fireEvent.click(within(prof).getByRole("button", { name: /^Reenviar o convite de ana/ }));
    expect(await screen.findByText(/Você não tem mais acesso à equipe/)).toBeInTheDocument();
    expect(screen.queryByText("carla@x.test")).not.toBeInTheDocument();
  });

  it("negativa que chega com outra leitura ainda pendente: tira os dados na hora", async () => {
    vi.spyOn(lib, "convidar").mockResolvedValue({ sucesso: true });
    montar("admin", "u-admin");
    const prof = await grupo("Professores");

    // Convites nunca respondem; a equipe nega na hora.
    vi.spyOn(lib, "listarConvitesPendentes").mockImplementation(() => new Promise(() => {}));
    vi.spyOn(lib, "listarEquipe").mockRejectedValue({ hint: "sem_permissao" });
    fireEvent.click(within(prof).getByRole("button", { name: /^Reenviar o convite de ana/ }));
    expect(await screen.findByText(/Você não tem mais acesso à equipe/)).toBeInTheDocument();
    expect(screen.queryByText("carla@x.test")).not.toBeInTheDocument();
  });

  it("vínculo relido como recepção com outra leitura falhando: nada da equipe na tela", async () => {
    vi.spyOn(lib, "convidar").mockResolvedValue({ sucesso: true });
    montar("admin", "u-admin");
    const prof = await grupo("Professores");

    vi.spyOn(lib, "listarEquipe").mockRejectedValue(new Error("rede"));
    vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([
      { academia_id: "acad-a", nome: "A", slug: "a", papel: "recepcao", ativa: true, fuso: "America/Fortaleza" },
    ]);
    fireEvent.click(within(prof).getByRole("button", { name: /^Reenviar o convite de ana/ }));
    expect(await screen.findByText(/Você não tem mais acesso à equipe/)).toBeInTheDocument();
    expect(screen.queryByText("carla@x.test")).not.toBeInTheDocument();
  });

  it("vínculo que não lê mais a equipe (ausente ou rebaixado a professor): nada da equipe na tela", async () => {
    vi.spyOn(painel, "usuarioDaSessao").mockResolvedValue("u-dono");
    const academia: AcademiaDoMembro = { academia_id: "acad-a", nome: "A", slug: "a", papel: "dono", ativa: true, fuso: "America/Fortaleza" };
    const minhas = vi.spyOn(painel, "listarMinhasAcademias").mockResolvedValue([]);
    const { unmount } = render(
      <PainelContexto.Provider value={{ academia, item: null, abrir: vi.fn() }}>
        <EquipeSecao />
      </PainelContexto.Provider>
    );
    expect(await screen.findByText(/Você não tem mais acesso à equipe/)).toBeInTheDocument();
    expect(screen.queryByText("carla@x.test")).not.toBeInTheDocument();
    unmount();

    minhas.mockResolvedValue([{ ...academia, papel: "professor" }]);
    render(
      <PainelContexto.Provider value={{ academia, item: null, abrir: vi.fn() }}>
        <EquipeSecao />
      </PainelContexto.Provider>
    );
    expect(await screen.findByText(/Você não tem mais acesso à equipe/)).toBeInTheDocument();
    expect(screen.queryByText("carla@x.test")).not.toBeInTheDocument();
  });
});
