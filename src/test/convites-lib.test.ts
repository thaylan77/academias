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
  aoMudarAuth: { fn: null as null | ((evento: string, sessao: { access_token: string } | null) => void) },
  pararAuth: vi.fn(),
  fatores: vi.fn(),
  // Chamado a cada getSession; devolver uma promessa faz a leitura esperar por ela.
  antesDaSessao: { fn: null as null | (() => Promise<void> | void) },
  verificar: vi.fn(),
}));

vi.mock("../lib/supabase", () => ({
  supabase: {
    auth: {
      getSession: async () => {
        await falso.antesDaSessao.fn?.();
        return {
        data: {
          session: falso.semSessao.valor
            ? null
            : { user: { id: "u1", email: falso.email.valor }, access_token: falso.token.valor },
        },
        error: null,
        };
      },
      signInWithOtp: falso.otp,
      mfa: { listFactors: falso.fatores, challengeAndVerify: falso.verificar },
      getUser: falso.usuario,
      refreshSession: falso.refresh,
      onAuthStateChange: (fn: (evento: string, sessao: { access_token: string } | null) => void) => {
        falso.aoMudarAuth.fn = fn;
        return { data: { subscription: { unsubscribe: falso.pararAuth } } };
      },
    },
    rpc: falso.rpc,
    functions: { invoke: falso.invoke },
    from: () => {
      // Consulta encadeada (.select().eq()...): qualquer número de filtros.
      const consulta = {
        select: () => consulta,
        eq: () => consulta,
        then: (resolver: (r: unknown) => unknown) => {
          const vinculos = falso.vinculos();
          // "pendurado": a consulta nunca responde.
          if (vinculos === "pendurado") return new Promise(() => {});
          return resolver({ data: vinculos, error: null });
        },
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
  enviarLinkPara,
  pedirLinkDeAcesso,
  esquecerAceite,
  meuConviteAceito,
  MSG_LOGIN_TROCADO,
  observarTrocaDeSessao,
  renovarSeFaltar,
  renovarSessao,
  senhaGravada,
  senhaSemResposta,
  situacaoDaConta,
  verificarSegundoFator,
} from "../lib/convites";

const valendo = (id: string, papel = "professor"): Vinculo => ({ academia_id: id, papel, academias: { id } });
const antesDoMarco = (id: string, papel = "professor"): Vinculo => ({ academia_id: id, papel, academias: null });

describe("convites: renovarSessao presa à sessão em que começou", () => {
  const MARCA = (s: string) => `honorteam:renovar-depois-da-senha:${s}`;
  beforeEach(() => {
    localStorage.clear();
    falso.antesDaSessao.fn = null;
    falso.token.valor = tokenCom({ session_id: "s1" });
    falso.refresh.mockReset().mockResolvedValue({ error: null });
  });
  afterEach(() => {
    falso.antesDaSessao.fn = null;
  });

  it("vínculo confere e a leitura final da sessão trava: vence no prazo, devolve false e a marca fica", async () => {
    vi.useFakeTimers();
    try {
      localStorage.setItem(MARCA("s1"), String(Date.now()));
      let leituras = 0;
      falso.vinculos.mockReset().mockImplementation(() => {
        // Depois da consulta, a próxima leitura da sessão nunca termina.
        falso.antesDaSessao.fn = () => (++leituras > 0 ? new Promise<void>(() => {}) : undefined);
        return [valendo("a")];
      });
      const r = renovarSessao("a");
      await vi.runAllTimersAsync();
      await expect(r).resolves.toBe(false);
      expect(localStorage.getItem(MARCA("s1"))).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("login trocado em outra aba entre a consulta e a limpeza: false, e a marca da sessão nova fica", async () => {
    localStorage.setItem(MARCA("s1"), String(Date.now()));
    localStorage.setItem(MARCA("s2"), String(Date.now()));
    falso.vinculos.mockReset().mockImplementation(() => {
      falso.token.valor = tokenCom({ session_id: "s2" });
      return [valendo("a")];
    });
    await expect(renovarSessao("a")).resolves.toBe(false);
    expect(localStorage.getItem(MARCA("s2"))).not.toBeNull();
    expect(localStorage.getItem(MARCA("s1"))).not.toBeNull();
    expect(falso.refresh).toHaveBeenCalledTimes(1);
  });

  it("mesma sessão do começo ao fim: true e só a marca dela sai", async () => {
    localStorage.setItem(MARCA("s1"), String(Date.now()));
    localStorage.setItem(MARCA("s9"), String(Date.now()));
    falso.vinculos.mockReset().mockReturnValue([valendo("a")]);
    await expect(renovarSessao("a")).resolves.toBe(true);
    expect(localStorage.getItem(MARCA("s1"))).toBeNull();
    expect(localStorage.getItem(MARCA("s9"))).not.toBeNull();
  });
});

describe("convites: renovarSessao com a conferência do vínculo pendurada", () => {
  it("refresh responde e a consulta dos vínculos nunca: cada tentativa vence no prazo e devolve false", async () => {
    vi.useFakeTimers();
    try {
      falso.refresh.mockReset().mockResolvedValue({ error: null });
      falso.vinculos.mockReset().mockReturnValue("pendurado");
      const r = renovarSessao("a");
      await vi.runAllTimersAsync();
      await expect(r).resolves.toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});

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
  beforeEach(() => {
    localStorage.clear();
    falso.token.valor = tokenCom({ session_id: "s1" });
    falso.rpc.mockReset();
  });
  /** Resposta de minha_prova_de_senha (o banco confere sessão, hash e definir_senha). */
  const prova = (valida: boolean, operacao: string | null = null, sessao = "s1") =>
    falso.rpc.mockResolvedValue({ data: [{ valida, operacao, sessao }], error: null });

  it("prova valendo desta operação: desta (consulta minha_prova_de_senha)", async () => {
    prova(true, "op1");
    expect(await senhaGravada("op1")).toBe("desta");
    expect(falso.rpc).toHaveBeenCalledWith("minha_prova_de_senha");
  });

  it("prova valendo de outra operação, ou gravada sem operação: outra", async () => {
    prova(true, "op2");
    expect(await senhaGravada("op1")).toBe("outra");
    prova(true, null);
    expect(await senhaGravada("op1")).toBe("outra");
  });

  it("com a prova valendo (desta ou de outra operação), a marca desta operação sai", async () => {
    localStorage.setItem("honorteam:senha:s1:op1", String(Date.now()));
    prova(true, "op2");
    expect(await senhaGravada("op1")).toBe("outra");
    expect(localStorage.getItem("honorteam:senha:s1:op1")).toBeNull();
  });

  it("prova que não vale (outra sessão, senha trocada fora do fluxo, definir_senha): sem prova, e a marca fica", async () => {
    localStorage.setItem("honorteam:senha:s1:op1", String(Date.now()));
    prova(false);
    expect(await senhaGravada("op1")).toBeNull();
    expect(localStorage.getItem("honorteam:senha:s1:op1")).not.toBeNull();
  });

  it("login trocado em outra aba (o token é de outra sessão): trocada, sem consultar, e a marca fica", async () => {
    localStorage.setItem("honorteam:senha:s0:op1", String(Date.now()));
    expect(await senhaGravada("op1", "s0")).toBe("trocada");
    expect(falso.rpc).not.toHaveBeenCalled();
    expect(localStorage.getItem("honorteam:senha:s0:op1")).not.toBeNull();
  });

  it("o banco leu outra sessão (o login mudou entre a leitura e a consulta): trocada, e a marca fica", async () => {
    localStorage.setItem("honorteam:senha:s1:op1", String(Date.now()));
    prova(true, "op1", "s2");
    expect(await senhaGravada("op1", "s1")).toBe("trocada");
    expect(localStorage.getItem("honorteam:senha:s1:op1")).not.toBeNull();
  });

  it("falha ao consultar o banco: erro (a tela trata como incerta)", async () => {
    falso.rpc.mockResolvedValue({ data: null, error: new Error("rede") });
    await expect(senhaGravada("op1")).rejects.toThrow("rede");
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

  it("login trocado em outra aba: não manda o link para o e-mail do login novo", async () => {
    falso.token.valor = tokenCom({ session_id: "s2" });
    expect(await enviarLinkNovo("s1")).toEqual({ sucesso: false, mensagem: MSG_LOGIN_TROCADO });
    expect(falso.otp).not.toHaveBeenCalled();
    falso.token.valor = tokenCom({ session_id: "s1" });
    falso.otp.mockResolvedValue({ error: null });
    expect(await enviarLinkNovo("s1")).toEqual({ sucesso: true, email: "ana@a.test" });
  });

  it("enviarLinkPara manda o link sem precisar da sessão (a saída global vem antes)", async () => {
    falso.email.valor = undefined;
    falso.otp.mockResolvedValue({ error: null });
    expect(await enviarLinkPara("ana@a.test")).toEqual({ sucesso: true, email: "ana@a.test" });
    expect(falso.otp).toHaveBeenCalledWith(expect.objectContaining({ email: "ana@a.test" }));
  });

  it("pedirLinkDeAcesso: sem conta para o e-mail responde como enviado; limite e conexão aparecem", async () => {
    falso.otp.mockResolvedValueOnce({ error: null });
    expect(await pedirLinkDeAcesso("ana@a.test")).toEqual({ sucesso: true });
    expect(falso.otp).toHaveBeenCalledWith({
      email: "ana@a.test",
      options: { shouldCreateUser: false, emailRedirectTo: window.location.origin + "/painel/convites" },
    });
    falso.otp.mockResolvedValueOnce({ error: { status: 422, code: "otp_disabled", message: "Signups not allowed for otp" } });
    expect(await pedirLinkDeAcesso("ninguem@a.test")).toEqual({ sucesso: true });
    // Mesmo status, outro motivo (login por e-mail desligado): não foi enviado.
    falso.otp.mockResolvedValueOnce({ error: { status: 422, code: "email_provider_disabled", message: "Email logins are disabled" } });
    expect(await pedirLinkDeAcesso("ana@a.test")).toMatchObject({ sucesso: false });
    falso.otp.mockResolvedValueOnce({ error: { status: 400, code: "validation_failed" } });
    expect(await pedirLinkDeAcesso("ana@a.test")).toMatchObject({ sucesso: false });
    falso.otp.mockResolvedValueOnce({ error: { status: 429 } });
    expect(await pedirLinkDeAcesso("ana@a.test")).toEqual({ sucesso: false, mensagem: expect.stringMatching(/Espere um minuto/) });
    falso.otp.mockResolvedValueOnce({ error: { status: 408 } });
    expect(await pedirLinkDeAcesso("ana@a.test")).toEqual({ sucesso: false, mensagem: expect.stringMatching(/tente de novo/) });
    falso.otp.mockResolvedValueOnce({ error: { status: 500 } });
    expect(await pedirLinkDeAcesso("ana@a.test")).toMatchObject({ sucesso: false });
    falso.otp.mockResolvedValueOnce({ error: { status: 0 } });
    expect(await pedirLinkDeAcesso("ana@a.test")).toMatchObject({ sucesso: false });
    falso.otp.mockRejectedValueOnce(new Error("rede"));
    expect(await pedirLinkDeAcesso("ana@a.test")).toMatchObject({ sucesso: false });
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
  const chave = (sessao: string, op: string) => `honorteam:senha:${sessao}:${op}`;
  const por = (sessao: string, op: string, em = Date.now()) => localStorage.setItem(chave(sessao, op), String(em));
  /** As operações com marca na sessão. */
  const marcas = (sessao: string) =>
    Object.keys(localStorage)
      .filter((k) => k.startsWith(`honorteam:senha:${sessao}:`))
      .map((k) => k.split(":")[3]);
  const recusa = (erro: string) => ({ data: null, error: { context: new Response(JSON.stringify({ erro }), { status: 400 }) } });
  const naSessao = (sessao: string) => {
    falso.token.valor = tokenCom({ session_id: sessao, amr: [{ method: "otp", timestamp: LINK }] });
  };
  /** minha_prova_de_senha: a prova da sessão do token vale, com a operação. */
  const comProva = (operacao?: string, sessao = "s1") =>
    falso.rpc.mockResolvedValue({ data: [{ valida: true, operacao: operacao ?? null, sessao }], error: null });
  const corpoDe = (chamada: unknown[]) => (chamada[1] as { body: { operacao: string } }).body;
  beforeEach(() => {
    localStorage.clear();
    naSessao("s1");
    falso.rpc.mockReset().mockResolvedValue({ data: [{ valida: false, operacao: null }], error: null });
    falso.invoke.mockReset();
    falso.refresh.mockReset().mockResolvedValue({ error: null });
    falso.vinculos.mockReset().mockReturnValue([]);
  });

  it("marca a sessão e a operação antes do envio; a resposta perdida (erro sem corpo ou exceção) deixa a marca", async () => {
    let durante: string[] = [];
    falso.invoke.mockImplementation(async () => {
      durante = marcas("s1");
      return { data: null, error: new Error("rede") };
    });
    const res = await definirSenha("senha-forte-1");
    expect(res).toMatchObject({ sucesso: false, hint: null });
    const op = corpoDe(falso.invoke.mock.calls[0]).operacao;
    expect(op).toMatch(/^[0-9a-f-]{36}$/);
    expect(durante).toEqual([op]);
    expect(res).toMatchObject({ operacao: op });
    expect(Number(localStorage.getItem(chave("s1", op)))).toBeGreaterThan(0);

    localStorage.clear();
    falso.invoke.mockRejectedValue(new Error("rede"));
    expect(await definirSenha("senha-forte-1")).toMatchObject({ sucesso: false, hint: null, operacao: expect.any(String) });
    expect(marcas("s1")).toHaveLength(1);
  });

  it("navegador recusa gravar a marca (cota cheia): a senha não sai", async () => {
    const gravar = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("cheio", "QuotaExceededError");
    });
    try {
      expect(await definirSenha("senha-forte-1")).toMatchObject({
        sucesso: false,
        hint: "sem_armazenamento",
        mensagem: expect.stringMatching(/nada foi enviado/),
      });
    } finally {
      gravar.mockRestore();
    }
    expect(falso.invoke).not.toHaveBeenCalled();
  });

  it("envia com o token lido junto com a sessão; login trocado em outra aba ou sem sessão: não envia", async () => {
    falso.token.valor = tokenCom({ session_id: "s1", amr: [{ method: "otp", timestamp: LINK }] });
    falso.invoke.mockResolvedValue({ data: {}, error: null });
    await definirSenha("senha-forte-1", "s1");
    expect(falso.invoke.mock.calls[0][1]).toMatchObject({ headers: { Authorization: `Bearer ${falso.token.valor}` } });

    falso.invoke.mockClear();
    expect(await definirSenha("senha-forte-1", "s-da-tela")).toMatchObject({
      sucesso: false,
      hint: "sessao_trocada",
      mensagem: expect.stringMatching(/O login mudou em outra aba/),
    });
    falso.semSessao.valor = true;
    try {
      expect(await definirSenha("senha-forte-1")).toMatchObject({ sucesso: false, hint: "sem_sessao" });
    } finally {
      falso.semSessao.valor = false;
    }
    expect(falso.invoke).not.toHaveBeenCalled();
    expect(marcas("s1")).toEqual([]);
  });

  it("prova de outra sessão (login trocado) não resolve as marcas desta", async () => {
    por("s1", "op1");
    comProva("op9", "s2");
    expect(await senhaSemResposta()).toBe("incerta");
    expect(marcas("s1")).toEqual(["op1"]);
  });

  it("cada envio tem a sua operação e a sua marca: um não sobrescreve o outro", async () => {
    falso.invoke.mockResolvedValue({ data: null, error: new Error("rede") });
    await definirSenha("senha-forte-1");
    await definirSenha("senha-forte-2");
    const [a, b] = falso.invoke.mock.calls.map((c) => corpoDe(c).operacao);
    expect(a).not.toBe(b);
    expect(marcas("s1").sort()).toEqual([a, b].sort());
  });

  it("duas abas: a vencedora recebe sucesso, a perdedora perde a resposta e não dá a sua senha por gravada", async () => {
    const respostas: ((r: unknown) => void)[] = [];
    falso.invoke.mockImplementation(() => new Promise((r) => respostas.push(r)));
    const abaA = definirSenha("senha-da-aba-a");
    await vi.waitFor(() => expect(respostas).toHaveLength(1));
    const abaB = definirSenha("senha-da-aba-b");
    await vi.waitFor(() => expect(respostas).toHaveLength(2));
    const [opA, opB] = falso.invoke.mock.calls.map((c) => corpoDe(c).operacao);

    // A grava e recebe o sucesso: só a marca de A sai.
    respostas[0]({ data: {}, error: null });
    expect(await abaA).toMatchObject({ sucesso: true });
    expect(marcas("s1")).toEqual([opB]);

    // B perde a resposta; a prova é da operação de A.
    respostas[1]({ data: null, error: new Error("rede") });
    const resB = await abaB;
    expect(resB).toMatchObject({ sucesso: false, hint: null, operacao: opB });
    comProva(opA);
    expect(await senhaGravada(opB)).toBe("outra");
    expect(marcas("s1")).toEqual([]);
  });

  it("senha_ja_definida (outra aba já criou a senha desta sessão): recusa definitiva, com a mensagem", async () => {
    por("s1", "op-de-outra-aba");
    falso.invoke.mockResolvedValue(recusa("senha_ja_definida"));
    expect(await definirSenha("senha-forte-1")).toMatchObject({
      sucesso: false,
      hint: "senha_ja_definida",
      mensagem: "A senha desta sessão já foi criada em outra aba. Use a senha criada lá.",
    });
    expect(marcas("s1")).toEqual(["op-de-outra-aba"]);
  });

  it("erro_interno ou código desconhecido: pode ter gravado; a marca fica", async () => {
    for (const codigo of ["erro_interno", "codigo_novo"]) {
      localStorage.clear();
      falso.invoke.mockResolvedValue({ data: null, error: { context: new Response(JSON.stringify({ erro: codigo }), { status: 500 }) } });
      expect(await definirSenha("senha-forte-1")).toMatchObject({ sucesso: false, hint: null });
      expect(marcas("s1")).toHaveLength(1);
    }
  });

  it("resposta definitiva (recusa com código ou sucesso) apaga a marca", async () => {
    falso.invoke.mockResolvedValue(recusa("senha_repetida"));
    expect(await definirSenha("senha-forte-1")).toMatchObject({ sucesso: false, hint: "senha_repetida" });
    expect(marcas("s1")).toEqual([]);

    falso.invoke.mockResolvedValue({ data: {}, error: null });
    expect(await definirSenha("senha-forte-1")).toEqual({ sucesso: true, sessaoRenovada: true });
    expect(marcas("s1")).toEqual([]);
  });

  it("sem marca: nada pendente, sem consultar a prova", async () => {
    expect(await senhaSemResposta()).toBeNull();
    expect(falso.rpc).not.toHaveBeenCalled();
  });

  it("marcas desta sessão sem a prova: incerta; com uma prova da sessão (de qualquer operação): nada pendente, e todas saem", async () => {
    por("s1", "op1");
    por("s1", "op2");
    expect(await senhaSemResposta()).toBe("incerta");
    expect(marcas("s1")).toHaveLength(2);

    // Prova de antes, que o banco não dá mais por válida (senha trocada fora
    // do fluxo): as marcas ficam.
    falso.rpc.mockResolvedValue({ data: [{ valida: false, operacao: null }], error: null });
    expect(await senhaSemResposta()).toBe("incerta");
    expect(marcas("s1")).toHaveLength(2);

    // O banco recusa as outras operações enquanto a prova de op2 vale.
    comProva("op2");
    expect(await senhaSemResposta()).toBeNull();
    expect(marcas("s1")).toEqual([]);
  });

  it("prova que não dá para conferir (sem conexão): incerta", async () => {
    por("s1", "op1");
    falso.rpc.mockResolvedValue({ data: null, error: new Error("rede") });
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
    expect(marcas("s1")).toHaveLength(1);
  });

  it("leitura que capturou a sessão antiga não apaga a marca da sessão nova gravada durante a espera", async () => {
    naSessao("s0");
    por("s0", "op0", 0);
    const conferindo = senhaSemResposta();
    por("s1", "op1");
    await conferindo;
    expect(marcas("s1")).toEqual(["op1"]);
  });

  it("marca recente de outra sessão não decide nem é apagada; a de mais de 24 horas sai", async () => {
    por("s0", "op0");
    expect(await senhaSemResposta()).toBeNull();
    expect(marcas("s0")).toEqual(["op0"]);
    por("s0", "op0", Date.now() - 25 * 60 * 60 * 1000);
    expect(await senhaSemResposta()).toBeNull();
    expect(marcas("s0")).toEqual([]);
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

  it("aceite gravado com o refresh falhando: a recarga renova antes de tudo e o banco confirma", async () => {
    falso.rpc.mockResolvedValueOnce({ data: null, error: null });
    falso.refresh.mockResolvedValue({ error: { message: "rede" } });
    expect(await aceitarConvite("c1", "a", "professor")).toMatchObject({ sucesso: true, sessaoRenovada: false });
    expect(await aceiteNaAba()).toBeNull();
    expect(localStorage.getItem("honorteam:renovar-depois-da-senha:s1")).not.toBeNull();

    // Recarga: o refresh volta, e o banco diz que nada mais falta.
    falso.refresh.mockReset().mockResolvedValue({ error: null });
    falso.rpc.mockResolvedValueOnce({ data: false, error: null });
    await expect(renovarSeFaltar()).resolves.toBe(true);
    expect(falso.refresh).toHaveBeenCalled();
    expect(localStorage.getItem("honorteam:renovar-depois-da-senha:s1")).toBeNull();
  });

  it("marca na aba antes da RPC (nada no localStorage); resposta perdida deixa; sucesso tira", async () => {
    let durante: string | null = null;
    falso.rpc.mockImplementationOnce(async () => {
      durante = sessionStorage.getItem(chave("s1", "c1"));
      return { data: null, error: { message: "rede" } };
    });
    expect(await aceitarConvite("c1", "a", "professor")).toMatchObject({ sucesso: false, hint: null, sessaoId: "s1" });
    expect(JSON.parse(durante ?? "null")).toEqual({ academiaId: "a", papel: "professor" });
    expect(await aceiteNaAba()).toEqual({ conviteId: "c1", academiaId: "a", papel: "professor" });

    falso.rpc.mockResolvedValueOnce({ data: null, error: null });
    expect(await aceitarConvite("c1", "a", "professor")).toEqual({ sucesso: true, sessaoRenovada: true });
    expect(await aceiteNaAba()).toBeNull();
    expect(localStorage.length).toBe(0);
  });

  it("recusa definitiva tira a marca; convite_invalido e ja_membro deixam para meu_convite_aceito decidir", async () => {
    falso.rpc.mockResolvedValueOnce({ data: null, error: { hint: "academia_suspensa" } });
    await aceitarConvite("c1", "a", "professor");
    expect(await aceiteNaAba()).toBeNull();
    for (const hint of ["convite_invalido", "ja_membro"]) {
      sessionStorage.clear();
      falso.rpc.mockResolvedValueOnce({ data: null, error: { hint } });
      expect(await aceitarConvite("c1", "a", "professor")).toMatchObject({ hint, sessaoId: "s1" });
      expect(await aceiteNaAba()).toEqual({ conviteId: "c1", academiaId: "a", papel: "professor" });
    }
  });

  it("o aceite confere o papel mostrado; a repetição usa o da primeira tentativa", async () => {
    falso.rpc.mockResolvedValueOnce({ data: null, error: { message: "rede" } });
    await aceitarConvite("c7", "a", "professor");
    expect(falso.rpc).toHaveBeenLastCalledWith("aceitar_convite", { p_convite_id: "c7", p_papel_esperado: "professor" });
    // Repetição (resposta perdida, recarga): sem papel, vale o da tentativa.
    falso.rpc.mockResolvedValueOnce({ data: null, error: { hint: "convite_mudou" } });
    expect(await aceitarConvite("c7", "a")).toMatchObject({ sucesso: false, hint: "convite_mudou" });
    expect(falso.rpc).toHaveBeenLastCalledWith("aceitar_convite", { p_convite_id: "c7", p_papel_esperado: "professor" });
    // convite_mudou é definitivo (nada foi gravado): a marca sai.
    expect(await aceiteNaAba()).toBeNull();
  });

  it("sem conseguir ler a sessão, o aceite não sai (nada a marcar, nada enviado)", async () => {
    falso.antesDaSessao.fn = () => {
      throw new Error("rede");
    };
    try {
      expect(await aceitarConvite("c8", "a", "professor")).toMatchObject({ sucesso: false, hint: "sessao_ilegivel" });
    } finally {
      falso.antesDaSessao.fn = null;
    }
    expect(falso.rpc).not.toHaveBeenCalled();
    expect(sessionStorage.length).toBe(0);
  });

  it("navegador recusa gravar a marca (cota cheia): o aceite não sai", async () => {
    const gravar = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("cheio", "QuotaExceededError");
    });
    try {
      expect(await aceitarConvite("c9", "a", "professor")).toMatchObject({ sucesso: false, hint: "sem_armazenamento" });
    } finally {
      gravar.mockRestore();
    }
    expect(falso.rpc).not.toHaveBeenCalled();
  });

  it("sem papel conhecido, não repete o aceite às cegas", async () => {
    expect(await aceitarConvite("c-sem-papel", "a")).toMatchObject({ sucesso: false, hint: "convite_mudou" });
    expect(falso.rpc).not.toHaveBeenCalled();
  });

  it("com marca guardada, falha ao ler a sessão sobe (não vale como nada pendente) e a marca fica", async () => {
    sessionStorage.setItem(chave("s1", "c1"), JSON.stringify({ academiaId: "a", papel: "professor" }));
    falso.antesDaSessao.fn = () => {
      throw new Error("rede");
    };
    try {
      await expect(aceiteNaAba()).rejects.toThrow();
    } finally {
      falso.antesDaSessao.fn = null;
    }
    expect(sessionStorage.length).toBe(1);
    expect(await aceiteNaAba()).toEqual({ conviteId: "c1", academiaId: "a", papel: "professor" });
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
  /** Respostas de sessao_precisa_renovar, na ordem. */
  const precisa = (...respostas: (boolean | Error)[]) => {
    for (const r of respostas) {
      falso.rpc.mockResolvedValueOnce(r instanceof Error ? { data: null, error: r } : { data: r, error: null });
    }
  };
  beforeEach(() => {
    vi.useFakeTimers();
    falso.refresh.mockReset().mockResolvedValue({ error: null });
    falso.rpc.mockReset();
  });
  afterEach(() => vi.useRealTimers());

  it("renovação marcada: uma segunda leitura da sessão que falharia não faz pular o refresh", async () => {
    localStorage.setItem("honorteam:renovar-depois-da-senha:s1", String(Date.now()));
    falso.token.valor = tokenCom({ session_id: "s1" });
    let leituras = 0;
    falso.antesDaSessao.fn = () => {
      leituras++;
      if (leituras > 1) throw new Error("rede");
    };
    try {
      precisa(false);
      await expect(renovarSeFaltar()).resolves.toBe(true);
      expect(falso.refresh).toHaveBeenCalled();
      expect(localStorage.getItem("honorteam:renovar-depois-da-senha:s1")).toBeNull();
    } finally {
      falso.antesDaSessao.fn = null;
      localStorage.clear();
    }
  });

  it("leitura da sessão que falha: não abre o painel sem saber (pede para atualizar)", async () => {
    falso.antesDaSessao.fn = () => {
      throw new Error("rede");
    };
    try {
      await expect(renovarSeFaltar()).resolves.toBe(false);
      expect(falso.rpc).not.toHaveBeenCalled();
    } finally {
      falso.antesDaSessao.fn = null;
    }
  });

  it("sem sessão (quem ainda vai entrar): não renova e segue para o login", async () => {
    falso.semSessao.valor = true;
    try {
      await expect(renovarSeFaltar()).resolves.toBe(true);
      expect(falso.refresh).not.toHaveBeenCalled();
      expect(falso.rpc).not.toHaveBeenCalled();
    } finally {
      falso.semSessao.valor = false;
    }
  });

  it("banco sem a função (front antes da migration): não abre o painel sem saber", async () => {
    for (let i = 0; i < 3; i++) {
      falso.rpc.mockResolvedValueOnce({ data: null, error: { code: "PGRST202", message: "not found" } });
    }
    const r = renovarSeFaltar();
    await vi.runAllTimersAsync();
    await expect(r).resolves.toBe(false);
  });

  it("chamada pendurada: o prazo vence e a carga termina em sessão pendente", async () => {
    falso.rpc.mockImplementation(() => new Promise(() => {}));
    const r = renovarSeFaltar();
    await vi.runAllTimersAsync();
    await expect(r).resolves.toBe(false);
    expect(falso.rpc).toHaveBeenCalledTimes(3);
  });

  it("o banco pede renovação e o refresh nunca responde: o prazo vence e a carga termina em sessão pendente", async () => {
    falso.rpc.mockResolvedValue({ data: true, error: null });
    falso.refresh.mockImplementation(() => new Promise(() => {}));
    const r = renovarSeFaltar();
    await vi.runAllTimersAsync();
    await expect(r).resolves.toBe(false);
  });

  it("o banco diz que nada falta: não renova", async () => {
    precisa(false);
    await expect(renovarSeFaltar()).resolves.toBe(true);
    expect(falso.rpc).toHaveBeenCalledWith("sessao_precisa_renovar");
    expect(falso.refresh).not.toHaveBeenCalled();
  });

  it("vínculo que só falta o token novo (renovação perdida, em qualquer aba): renova até o banco dizer que nada falta", async () => {
    precisa(true, true, false);
    const renovando = renovarSeFaltar();
    await vi.advanceTimersByTimeAsync(2000);
    await expect(renovando).resolves.toBe(true);
    expect(falso.refresh).toHaveBeenCalledTimes(2);
  });

  it("refresh sem erro, mas o banco ainda pede renovação: false (o painel não abre com a lista incompleta)", async () => {
    precisa(true, true, true);
    const renovando = renovarSeFaltar();
    await vi.advanceTimersByTimeAsync(5000);
    await expect(renovando).resolves.toBe(false);
    expect(falso.refresh).toHaveBeenCalledTimes(2);
  });

  it("consulta ao banco que falha: tenta de novo; sem resposta, false", async () => {
    precisa(new Error("rede"), false);
    const primeira = renovarSeFaltar();
    await vi.advanceTimersByTimeAsync(2000);
    await expect(primeira).resolves.toBe(true);
    expect(falso.refresh).not.toHaveBeenCalled();

    falso.rpc.mockReset().mockResolvedValue({ data: null, error: new Error("rede") });
    const semResposta = renovarSeFaltar();
    await vi.advanceTimersByTimeAsync(5000);
    await expect(semResposta).resolves.toBe(false);
  });

  it("senha gravada com a renovação perdida (conta sem vínculo por convite): a carga seguinte renova antes de abrir", async () => {
    localStorage.clear();
    falso.token.valor = tokenCom({ session_id: "s1" });
    falso.invoke.mockReset().mockResolvedValue({ data: { ok: true }, error: null });
    falso.refresh.mockResolvedValue({ error: new Error("rede") });
    const salvando = definirSenha("senha-forte-1");
    await vi.advanceTimersByTimeAsync(10000);
    expect(await salvando).toEqual({ sucesso: true, sessaoRenovada: false });

    // Recarga: o banco não vê o que renovar, mas a senha desta sessão pede.
    falso.rpc.mockReset().mockResolvedValue({ data: false, error: null });
    const semRenovar = renovarSeFaltar();
    await vi.advanceTimersByTimeAsync(5000);
    await expect(semRenovar).resolves.toBe(false);

    falso.refresh.mockReset().mockResolvedValue({ error: null });
    await expect(renovarSeFaltar()).resolves.toBe(true);
    expect(falso.refresh).toHaveBeenCalledTimes(1);
    // Renovada, não pede de novo.
    await expect(renovarSeFaltar()).resolves.toBe(true);
    expect(falso.refresh).toHaveBeenCalledTimes(1);
  });

  it("renovação que não chega (sem conexão): false, para o painel pedir a atualização", async () => {
    falso.rpc.mockResolvedValue({ data: true, error: null });
    falso.refresh.mockRejectedValue(new Error("rede"));
    const renovando = renovarSeFaltar();
    await vi.advanceTimersByTimeAsync(5000);
    await expect(renovando).resolves.toBe(false);
  });
});

describe("convites: observarTrocaDeSessao (login trocado em qualquer aba)", () => {
  it("avisa quando a sessão do navegador deixa de ser a esperada; renovação da mesma sessão não conta", () => {
    const aoTrocar = vi.fn();
    const parar = observarTrocaDeSessao("s1", aoTrocar);
    falso.aoMudarAuth.fn!("TOKEN_REFRESHED", { access_token: tokenCom({ session_id: "s1" }) });
    expect(aoTrocar).not.toHaveBeenCalled();
    falso.aoMudarAuth.fn!("SIGNED_IN", { access_token: tokenCom({ session_id: "s2" }) });
    expect(aoTrocar).toHaveBeenCalledTimes(1);
    falso.aoMudarAuth.fn!("SIGNED_OUT", null);
    expect(aoTrocar).toHaveBeenCalledTimes(2);
    parar();
    expect(falso.pararAuth).toHaveBeenCalled();
  });
});

describe("convites: situacaoDaConta (vínculo que espera a prova)", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    falso.semSessao.valor = false;
    falso.token.valor = "";
    falso.usuario.mockResolvedValue({ data: { user: { id: "u1", app_metadata: {} } }, error: null });
  });

  it("lê vinculo_espera_prova do banco", async () => {
    falso.rpc.mockResolvedValue({ data: true, error: null });
    expect(await situacaoDaConta()).toMatchObject({ sessao: true, definirSenha: false, esperaProva: true });
    expect(falso.rpc).toHaveBeenCalledWith("vinculo_espera_prova");
  });

  it("banco ainda sem a função (PGRST202): segue sem o atalho", async () => {
    falso.rpc.mockResolvedValue({ data: null, error: { code: "PGRST202", message: "not found" } });
    expect(await situacaoDaConta()).toMatchObject({ sessao: true, esperaProva: false });
  });

  it("falha da consulta é erro, não 'sem prova pendente'", async () => {
    falso.rpc.mockResolvedValue({ data: null, error: { message: "rede" } });
    await expect(situacaoDaConta()).rejects.toBeTruthy();
  });
});

describe("convites: verificarSegundoFator (concluir-senha pede aal2)", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    falso.semSessao.valor = false;
    falso.token.valor = tokenCom({ session_id: "s1" });
    falso.fatores.mockResolvedValue({ data: { totp: [{ id: "f1", status: "verified" }] }, error: null });
  });

  it("verifica o fator TOTP verificado na sessão da tela", async () => {
    falso.verificar.mockResolvedValue({ data: {}, error: null });
    expect(await verificarSegundoFator("123456", "s1")).toEqual({ sucesso: true });
    expect(falso.verificar).toHaveBeenCalledWith({ factorId: "f1", code: "123456" });
  });

  it("código errado: mensagem própria", async () => {
    falso.verificar.mockResolvedValue({ data: null, error: { code: "mfa_verification_failed" } });
    expect(await verificarSegundoFator("000000", "s1")).toMatchObject({ sucesso: false, mensagem: expect.stringMatching(/Código inválido/) });
  });

  it("dois apps: só verifica com o escolhido", async () => {
    falso.fatores.mockResolvedValue({
      data: { totp: [{ id: "f1", status: "verified", friendly_name: "Celular antigo" }, { id: "f2", status: "verified" }] },
      error: null,
    });
    falso.verificar.mockResolvedValue({ data: {}, error: null });
    expect(await verificarSegundoFator("123456", "s1")).toMatchObject({
      sucesso: false,
      mensagem: expect.stringMatching(/Escolha/),
      fatores: [{ id: "f1", nome: "Celular antigo" }, { id: "f2", nome: "App autenticador 2" }],
    });
    expect(falso.verificar).not.toHaveBeenCalled();
    expect(await verificarSegundoFator("123456", "s1", "f2")).toEqual({ sucesso: true });
    expect(falso.verificar).toHaveBeenCalledWith({ factorId: "f2", code: "123456" });
  });

  it("login trocado em outra aba: não verifica nada", async () => {
    expect(await verificarSegundoFator("123456", "s-outra")).toMatchObject({ sucesso: false });
    expect(falso.fatores).not.toHaveBeenCalled();
    expect(falso.verificar).not.toHaveBeenCalled();
  });
});
