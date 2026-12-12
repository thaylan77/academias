// renovarSessao: o refresh sem erro não basta; a sessão só conta como renovada
// quando o banco já mostra as academias dos vínculos (o marco vale_a_partir
// é o segundo inteiro seguinte ao aceite e à senha).
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

type Vinculo = { academia_id: string; papel: string; academias: { id: string } | null };

const falso = vi.hoisted(() => ({
  refresh: vi.fn(),
  vinculos: vi.fn(),
  token: { valor: "" },
  usuario: vi.fn(),
  rpc: vi.fn(),
  invoke: vi.fn(),
  otp: vi.fn(),
  email: { valor: "ana@a.test" as string | undefined },
  semSessao: { valor: false },
}));

vi.mock("../lib/supabase", () => ({
  supabase: {
    auth: {
      getSession: async () => ({
        data: {
          session: falso.semSessao.valor
            ? null
            : { user: { id: "u1", email: falso.email.valor }, access_token: falso.token.valor },
        },
        error: null,
      }),
      signInWithOtp: falso.otp,
      getUser: falso.usuario,
      refreshSession: falso.refresh,
    },
    rpc: falso.rpc,
    functions: { invoke: falso.invoke },
    from: () => {
      // Consulta encadeada (.select().eq()...): qualquer número de filtros.
      const consulta = {
        select: () => consulta,
        eq: () => consulta,
        then: (resolver: (r: unknown) => unknown) => resolver({ data: falso.vinculos(), error: null }),
      };
      return consulta;
    },
  },
}));

import {
  aceitarConvite,
  aceiteNaAba,
  definirSenha,
  enviarLinkNovo,
  esquecerAceite,
  meuConviteAceito,
  renovarSeFaltar,
  renovarSessao,
  senhaGravada,
  senhaSemResposta,
} from "../lib/convites";

const valendo = (id: string, papel = "professor"): Vinculo => ({ academia_id: id, papel, academias: { id } });
const antesDoMarco = (id: string, papel = "professor"): Vinculo => ({ academia_id: id, papel, academias: null });

describe("convites: renovarSessao", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    falso.refresh.mockReset().mockResolvedValue({ error: null });
    falso.vinculos.mockReset();
  });
  afterEach(() => vi.useRealTimers());

  it("token emitido ainda antes do marco: espera e renova de novo até a academia aparecer", async () => {
    falso.vinculos.mockReturnValueOnce([antesDoMarco("a")]).mockReturnValueOnce([valendo("a")]);
    const promessa = renovarSessao("a");
    await vi.advanceTimersByTimeAsync(1000);
    expect(await promessa).toBe(true);
    expect(falso.refresh).toHaveBeenCalledTimes(2);
  });

  it("academia aceita que ainda não aparece na lista não conta como renovada", async () => {
    falso.vinculos.mockReturnValue([valendo("outra"), antesDoMarco("a")]);
    const promessa = renovarSessao("a");
    await vi.advanceTimersByTimeAsync(5000);
    expect(await promessa).toBe(false);
    expect(falso.refresh).toHaveBeenCalledTimes(4);
  });

  it("vínculo aceito desativado ou removido pela equipe: a renovação termina, sem esperar", async () => {
    falso.vinculos.mockReturnValue([valendo("outra")]);
    expect(await renovarSessao("a")).toBe(true);
    expect(falso.refresh).toHaveBeenCalledTimes(1);
  });

  it("no aceite, outro vínculo que não vale nesta sessão não segura a academia aceita", async () => {
    falso.vinculos.mockReturnValue([valendo("a"), antesDoMarco("outra", "admin")]);
    expect(await renovarSessao("a")).toBe(true);
    expect(falso.refresh).toHaveBeenCalledTimes(1);
  });

  it("depois da senha, um vínculo de equipe ainda antes do marco faz tentar de novo", async () => {
    falso.vinculos.mockReturnValueOnce([valendo("a", "dono"), antesDoMarco("b")]).mockReturnValueOnce([valendo("a", "dono"), valendo("b")]);
    const promessa = renovarSessao();
    await vi.advanceTimersByTimeAsync(1000);
    expect(await promessa).toBe(true);
    expect(falso.refresh).toHaveBeenCalledTimes(2);
  });

  it("sem academia (depois da senha), confere todos os vínculos de equipe; aluno e totem não contam", async () => {
    falso.vinculos.mockReturnValue([valendo("a", "dono"), antesDoMarco("b", "aluno"), antesDoMarco("c", "totem")]);
    expect(await renovarSessao()).toBe(true);
    expect(falso.refresh).toHaveBeenCalledTimes(1);
  });

  it("refresh com erro tenta de novo e desiste depois de 4 tentativas", async () => {
    falso.refresh.mockResolvedValue({ error: new Error("rede") });
    const promessa = renovarSessao("a");
    await vi.advanceTimersByTimeAsync(5000);
    expect(await promessa).toBe(false);
    expect(falso.refresh).toHaveBeenCalledTimes(4);
    expect(falso.vinculos).not.toHaveBeenCalled();
  });
});

// Token com as claims que a conferência da senha lê (o resto não importa).
const tokenCom = (claims: Record<string, unknown>) =>
  `x.${btoa(JSON.stringify(claims)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}.y`;

describe("convites: senhaGravada (resposta perdida da concluir-senha)", () => {
  const LINK = 1_700_000_000;
  beforeEach(() => {
    falso.token.valor = tokenCom({ session_id: "s1", amr: [{ method: "otp", timestamp: LINK }] });
    falso.usuario.mockReset();
  });
  const comApp = (app: Record<string, unknown>) =>
    falso.usuario.mockResolvedValue({ data: { user: { app_metadata: app } }, error: null });

  it("prova desta sessão, depois do link e sem a marca: gravada", async () => {
    comApp({ senha_redefinida_sessao: "s1", senha_redefinida_em: LINK + 30 });
    expect(await senhaGravada()).toBe(true);
  });

  it("sem a marca definir_senha, mas sem prova (senha_pendente): não gravada", async () => {
    comApp({});
    expect(await senhaGravada()).toBe(false);
  });

  it("prova de outra sessão ou de antes do link: não gravada", async () => {
    comApp({ senha_redefinida_sessao: "s0", senha_redefinida_em: LINK + 30 });
    expect(await senhaGravada()).toBe(false);
    comApp({ senha_redefinida_sessao: "s1", senha_redefinida_em: LINK - 1 });
    expect(await senhaGravada()).toBe(false);
  });

  it("marca definir_senha ainda presente: não gravada", async () => {
    comApp({ definir_senha: true, senha_redefinida_sessao: "s1", senha_redefinida_em: LINK + 30 });
    expect(await senhaGravada()).toBe(false);
  });

  it("sessão aberta sem link (senha): não gravada", async () => {
    falso.token.valor = tokenCom({ session_id: "s1", amr: [{ method: "password", timestamp: LINK }] });
    comApp({ senha_redefinida_sessao: "s1", senha_redefinida_em: LINK + 30 });
    expect(await senhaGravada()).toBe(false);
  });

  it("falha ao consultar o Auth: erro (a tela trata como incerta)", async () => {
    falso.usuario.mockResolvedValue({ data: { user: null }, error: new Error("rede") });
    await expect(senhaGravada()).rejects.toThrow("rede");
  });
});

describe("convites: meuConviteAceito (decide pelo id do convite)", () => {
  beforeEach(() => falso.rpc.mockReset());

  it("consulta o convite pelo id na RPC meu_convite_aceito", async () => {
    falso.rpc.mockResolvedValue({ data: true, error: null });
    expect(await meuConviteAceito("c1")).toBe(true);
    expect(falso.rpc).toHaveBeenCalledWith("meu_convite_aceito", { p_convite_id: "c1" });
  });

  it("não aceito por este login: false", async () => {
    falso.rpc.mockResolvedValue({ data: false, error: null });
    expect(await meuConviteAceito("c1")).toBe(false);
  });

  it("falha na consulta: erro (a tela fica incerta)", async () => {
    falso.rpc.mockResolvedValue({ data: null, error: new Error("rede") });
    await expect(meuConviteAceito("c1")).rejects.toThrow("rede");
  });
});

describe("convites: enviarLinkNovo (o link do convite é de uso único)", () => {
  beforeEach(() => {
    falso.otp.mockReset();
    falso.email.valor = "ana@a.test";
  });

  it("manda o link de acesso para /painel/convites, sem criar conta", async () => {
    falso.otp.mockResolvedValue({ error: null });
    expect(await enviarLinkNovo()).toEqual({ sucesso: true, email: "ana@a.test" });
    expect(falso.otp).toHaveBeenCalledWith({
      email: "ana@a.test",
      options: { shouldCreateUser: false, emailRedirectTo: window.location.origin + "/painel/convites" },
    });
  });

  it("limite de envios: pede para esperar", async () => {
    falso.otp.mockResolvedValue({ error: { status: 429 } });
    expect(await enviarLinkNovo()).toEqual({ sucesso: false, mensagem: expect.stringMatching(/Espere um minuto/) });
  });

  it("falha de rede ou sessão sem e-mail: não envia", async () => {
    falso.otp.mockRejectedValue(new Error("rede"));
    expect(await enviarLinkNovo()).toMatchObject({ sucesso: false });
    falso.email.valor = undefined;
    falso.otp.mockReset();
    expect(await enviarLinkNovo()).toMatchObject({ sucesso: false });
    expect(falso.otp).not.toHaveBeenCalled();
  });
});

describe("convites: senha sem resposta guardada no navegador (sobrevive à recarga)", () => {
  const LINK = 1_700_000_000;
  const chave = (sessao: string) => `honorteam:senha:${sessao}`;
  const marca = (sessao: string) => localStorage.getItem(chave(sessao));
  const recusa = (erro: string) => ({ data: null, error: { context: new Response(JSON.stringify({ erro }), { status: 400 }) } });
  const naSessao = (sessao: string) => {
    falso.token.valor = tokenCom({ session_id: sessao, amr: [{ method: "otp", timestamp: LINK }] });
  };
  const comProva = (sessao: string) =>
    falso.usuario.mockResolvedValue({ data: { user: { app_metadata: { senha_redefinida_sessao: sessao, senha_redefinida_em: LINK + 5 } } }, error: null });
  beforeEach(() => {
    localStorage.clear();
    naSessao("s1");
    falso.usuario.mockReset().mockResolvedValue({ data: { user: { app_metadata: { definir_senha: true } } }, error: null });
    falso.invoke.mockReset();
    falso.refresh.mockReset().mockResolvedValue({ error: null });
    falso.vinculos.mockReset().mockReturnValue([]);
  });

  it("marca a sessão antes do envio; a resposta perdida (erro sem corpo ou exceção) deixa a marca", async () => {
    let durante: string | null = null;
    falso.invoke.mockImplementation(async () => {
      durante = marca("s1");
      return { data: null, error: new Error("rede") };
    });
    expect(await definirSenha("senha-forte-1")).toMatchObject({ sucesso: false, hint: null });
    expect(durante).toMatch(/^enviada:[0-9]+:[0-9a-f-]{36}$/);
    expect(marca("s1")).not.toBeNull();

    localStorage.clear();
    falso.invoke.mockRejectedValue(new Error("rede"));
    await definirSenha("senha-forte-1");
    expect(marca("s1")).not.toBeNull();
  });

  it("cada envio leva a sua operação no corpo e na marca", async () => {
    const corpos: { operacao?: string }[] = [];
    falso.invoke.mockImplementation(async (_nome: string, { body }: { body: { operacao?: string } }) => {
      corpos.push(body);
      return { data: null, error: new Error("rede") };
    });
    await definirSenha("senha-forte-1");
    expect(marca("s1")?.split(":")[2]).toBe(corpos[0].operacao);
    await definirSenha("senha-forte-2");
    expect(corpos[1].operacao).not.toBe(corpos[0].operacao);
  });

  it("duas abas, senhas diferentes: a prova de outra operação não dá esta senha por gravada", async () => {
    localStorage.setItem(chave("s1"), `enviada:${Date.now()}:op-desta-aba`);
    falso.usuario.mockResolvedValue({
      data: { user: { app_metadata: { senha_redefinida_sessao: "s1", senha_redefinida_em: LINK + 5, senha_operacao: "op-da-outra-aba" } } },
      error: null,
    });
    expect(await senhaSemResposta()).toBe("incerta");
    expect(marca("s1")).not.toBeNull();

    falso.usuario.mockResolvedValue({
      data: { user: { app_metadata: { senha_redefinida_sessao: "s1", senha_redefinida_em: LINK + 5, senha_operacao: "op-desta-aba" } } },
      error: null,
    });
    expect(await senhaSemResposta()).toBeNull();
    expect(marca("s1")).toBeNull();
  });

  it("senha_ja_definida (outra aba já criou a senha desta sessão): recusa definitiva, com a mensagem", async () => {
    falso.invoke.mockResolvedValue(recusa("senha_ja_definida"));
    expect(await definirSenha("senha-forte-1")).toMatchObject({
      sucesso: false,
      hint: "senha_ja_definida",
      mensagem: "A senha desta sessão já foi criada em outra aba. Use a senha criada lá.",
    });
    expect(marca("s1")).toBeNull();
  });

  it("erro_interno ou código desconhecido: pode ter gravado; a marca fica", async () => {
    for (const codigo of ["erro_interno", "codigo_novo"]) {
      localStorage.clear();
      falso.invoke.mockResolvedValue({ data: null, error: { context: new Response(JSON.stringify({ erro: codigo }), { status: 500 }) } });
      expect(await definirSenha("senha-forte-1")).toMatchObject({ sucesso: false, hint: null });
      expect(marca("s1")).not.toBeNull();
    }
  });

  it("resposta definitiva (recusa com código ou sucesso) apaga a marca", async () => {
    falso.invoke.mockResolvedValue(recusa("senha_repetida"));
    expect(await definirSenha("senha-forte-1")).toMatchObject({ sucesso: false, hint: "senha_repetida" });
    expect(marca("s1")).toBeNull();

    falso.invoke.mockResolvedValue({ data: {}, error: null });
    expect(await definirSenha("senha-forte-1")).toEqual({ sucesso: true, sessaoRenovada: true });
    expect(marca("s1")).toBeNull();
  });

  it("sem marca: nada pendente, sem consultar a prova", async () => {
    expect(await senhaSemResposta()).toBeNull();
    expect(falso.usuario).not.toHaveBeenCalled();
  });

  it("marca desta sessão sem a prova: incerta; com a prova: nada pendente, e a marca sai", async () => {
    localStorage.setItem(chave("s1"), `enviada:${Date.now()}`);
    expect(await senhaSemResposta()).toBe("incerta");
    expect(marca("s1")).not.toBeNull();

    comProva("s1");
    expect(await senhaSemResposta()).toBeNull();
    expect(marca("s1")).toBeNull();
  });

  it("prova que não dá para conferir (sem conexão): incerta", async () => {
    localStorage.setItem(chave("s1"), `enviada:${Date.now()}`);
    falso.usuario.mockResolvedValue({ data: { user: null }, error: new Error("rede") });
    expect(await senhaSemResposta()).toBe("incerta");
  });

  it("recusa atrasada de uma sessão antiga não apaga a marca da senha enviada na sessão nova", async () => {
    let respondeAntiga!: (r: unknown) => void;
    naSessao("s0");
    falso.invoke.mockImplementationOnce(() => new Promise((r) => (respondeAntiga = r)));
    const antiga = definirSenha("senha-forte-1");
    await vi.waitFor(() => expect(respondeAntiga).toBeTypeOf("function"));

    // Outra aba entra por um link novo (sessão s1) e envia a senha; a resposta se perde.
    naSessao("s1");
    falso.invoke.mockResolvedValueOnce({ data: null, error: new Error("rede") });
    expect(await definirSenha("senha-forte-2")).toMatchObject({ sucesso: false, hint: null });

    respondeAntiga(recusa("senha_repetida"));
    expect(await antiga).toMatchObject({ sucesso: false, hint: "senha_repetida" });
    expect(await senhaSemResposta()).toBe("incerta");
    expect(marca("s1")).not.toBeNull();
  });

  it("leitura que capturou a sessão antiga não apaga a marca da sessão nova gravada durante a espera", async () => {
    naSessao("s0");
    localStorage.setItem(chave("s0"), "enviada:0");
    const conferindo = senhaSemResposta();
    localStorage.setItem(chave("s1"), `enviada:${Date.now()}`);
    await conferindo;
    expect(marca("s1")).not.toBeNull();
  });

  it("marca recente de outra sessão não decide nem é apagada; a de mais de 24 horas sai", async () => {
    localStorage.setItem(chave("s0"), `enviada:${Date.now()}`);
    expect(await senhaSemResposta()).toBeNull();
    expect(marca("s0")).not.toBeNull();
    localStorage.setItem(chave("s0"), `enviada:${Date.now() - 25 * 60 * 60 * 1000}`);
    expect(await senhaSemResposta()).toBeNull();
    expect(marca("s0")).toBeNull();
  });
});

describe("convites: aceite a caminho guardado na aba (sessionStorage)", () => {
  const LINK = 1_700_000_000;
  const chave = (sessao: string, convite: string) => `honorteam:aceite-na-aba:${sessao}:${convite}`;
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    falso.token.valor = tokenCom({ session_id: "s1", amr: [{ method: "otp", timestamp: LINK }] });
    falso.rpc.mockReset();
    falso.refresh.mockReset().mockResolvedValue({ error: null });
    falso.vinculos.mockReset().mockReturnValue([valendo("a")]);
  });

  it("marca na aba antes da RPC (nada no localStorage); resposta perdida deixa; sucesso tira", async () => {
    let durante: string | null = null;
    falso.rpc.mockImplementationOnce(async () => {
      durante = sessionStorage.getItem(chave("s1", "c1"));
      return { data: null, error: { message: "rede" } };
    });
    expect(await aceitarConvite("c1", "a")).toMatchObject({ sucesso: false, hint: null, sessaoId: "s1" });
    expect(durante).toBe("a");
    expect(await aceiteNaAba()).toEqual({ conviteId: "c1", academiaId: "a" });

    falso.rpc.mockResolvedValueOnce({ data: null, error: null });
    expect(await aceitarConvite("c1", "a")).toEqual({ sucesso: true, sessaoRenovada: true });
    expect(await aceiteNaAba()).toBeNull();
    expect(localStorage.length).toBe(0);
  });

  it("recusa definitiva tira a marca; convite_invalido e ja_membro deixam para meu_convite_aceito decidir", async () => {
    falso.rpc.mockResolvedValueOnce({ data: null, error: { hint: "academia_suspensa" } });
    await aceitarConvite("c1", "a");
    expect(await aceiteNaAba()).toBeNull();
    for (const hint of ["convite_invalido", "ja_membro"]) {
      sessionStorage.clear();
      falso.rpc.mockResolvedValueOnce({ data: null, error: { hint } });
      expect(await aceitarConvite("c1", "a")).toMatchObject({ hint, sessaoId: "s1" });
      expect(await aceiteNaAba()).toEqual({ conviteId: "c1", academiaId: "a" });
    }
  });

  it("marca de outra sessão nesta aba (saiu e entrou): esquecida", async () => {
    sessionStorage.setItem(chave("s0", "c1"), "a");
    expect(await aceiteNaAba()).toBeNull();
    expect(sessionStorage.length).toBe(0);
  });

  it("esquecerAceite só tira a marca da sessão da tentativa", async () => {
    sessionStorage.setItem(chave("s1", "c1"), "a");
    esquecerAceite("c1", "s0");
    esquecerAceite("c1", undefined);
    expect(sessionStorage.length).toBe(1);
    esquecerAceite("c1", "s1");
    expect(sessionStorage.length).toBe(0);
  });
});

describe("convites: renovarSeFaltar (carga do painel; o banco diz o que falta)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    falso.refresh.mockReset().mockResolvedValue({ error: null });
    falso.vinculos.mockReset();
  });
  afterEach(() => vi.useRealTimers());

  it("sem sessão (quem ainda vai entrar): não renova e segue para o login", async () => {
    falso.semSessao.valor = true;
    falso.refresh.mockResolvedValue({ error: new Error("sem sessão") });
    try {
      await expect(renovarSeFaltar()).resolves.toBe(true);
      expect(falso.refresh).not.toHaveBeenCalled();
    } finally {
      falso.semSessao.valor = false;
    }
  });

  it("todos os vínculos já valem: não renova", async () => {
    falso.vinculos.mockReturnValue([valendo("a"), valendo("b", "admin")]);
    await renovarSeFaltar();
    expect(falso.refresh).not.toHaveBeenCalled();
  });

  it("vínculo aceito que o token ainda não enxerga (renovação perdida, em qualquer aba): renova até valer", async () => {
    falso.vinculos
      .mockReturnValueOnce([valendo("a"), antesDoMarco("b")])
      .mockReturnValueOnce([valendo("a"), antesDoMarco("b")])
      .mockReturnValue([valendo("a"), valendo("b")]);
    const renovando = renovarSeFaltar();
    await vi.advanceTimersByTimeAsync(1000);
    await renovando;
    expect(falso.refresh).toHaveBeenCalledTimes(2);
  });

  it("vínculo que não vale nesta sessão de propósito: a última renovação chega sem erro, e segue (true)", async () => {
    falso.vinculos.mockReturnValue([valendo("a"), antesDoMarco("b")]);
    const renovando = renovarSeFaltar();
    await vi.advanceTimersByTimeAsync(5000);
    await expect(renovando).resolves.toBe(true);
    expect(falso.refresh).toHaveBeenCalledTimes(2);
  });

  it("renovação que não chega (sem conexão): false, para o painel pedir a atualização", async () => {
    falso.vinculos.mockReturnValue([antesDoMarco("b")]);
    falso.refresh.mockRejectedValue(new Error("rede"));
    const renovando = renovarSeFaltar();
    await vi.advanceTimersByTimeAsync(5000);
    await expect(renovando).resolves.toBe(false);

    falso.refresh.mockReset().mockResolvedValueOnce({ error: null }).mockResolvedValue({ error: new Error("rede") });
    const deNovo = renovarSeFaltar();
    await vi.advanceTimersByTimeAsync(5000);
    await expect(deNovo).resolves.toBe(false);
  });
});
