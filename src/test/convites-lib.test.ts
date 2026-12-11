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
}));

vi.mock("../lib/supabase", () => ({
  supabase: {
    auth: {
      getSession: async () => ({
        data: { session: { user: { id: "u1", email: falso.email.valor }, access_token: falso.token.valor } },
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
  aceitePendente,
  definirSenha,
  enviarLinkNovo,
  esquecerAceiteDe,
  meuConviteAceito,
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

describe("convites: senha sem resposta guardada no navegador (sobrevive à recarga)", () => {
  const LINK = 1_700_000_000;
  // Marca no formato antigo de uma linha só, para ler o teste: "s1" (enviada)
  // ou "renovar:s1". No navegador, cada sessão tem a própria chave.
  const PREFIXO = "honorteam:senha:";
  const estado = (): string | null => {
    const chaves = Object.keys(localStorage).filter((k) => k.startsWith(PREFIXO));
    if (chaves.length > 1) return chaves.map((k) => (localStorage.getItem(k)?.startsWith("renovar") ? "renovar:" : "") + k.slice(PREFIXO.length)).sort().join(",");
    if (!chaves.length) return null;
    const id = chaves[0].slice(PREFIXO.length);
    return localStorage.getItem(chaves[0])?.startsWith("renovar") ? "renovar:" + id : id;
  };
  const guardarSenha = (v: string) =>
    v.startsWith("renovar:") ? localStorage.setItem(PREFIXO + v.slice(8), "renovar") : localStorage.setItem(PREFIXO + v, "enviada");
  const recusa = (erro: string) => ({ data: null, error: { context: new Response(JSON.stringify({ erro }), { status: 400 }) } });
  beforeEach(() => {
    localStorage.clear();
    falso.token.valor = tokenCom({ session_id: "s1", amr: [{ method: "otp", timestamp: LINK }] });
    falso.usuario.mockReset().mockResolvedValue({ data: { user: { app_metadata: { definir_senha: true } } }, error: null });
    falso.invoke.mockReset();
    falso.refresh.mockReset().mockResolvedValue({ error: null });
    falso.vinculos.mockReset().mockReturnValue([]);
  });

  it("marca a sessão antes do envio; a resposta perdida (erro sem corpo ou exceção) deixa a marca", async () => {
    let durante: string | null = null;
    falso.invoke.mockImplementation(async () => {
      durante = estado();
      return { data: null, error: new Error("rede") };
    });
    expect(await definirSenha("senha-forte-1")).toMatchObject({ sucesso: false, hint: null });
    expect(durante).toBe("s1");
    expect(estado()).toBe("s1");

    localStorage.clear();
    falso.invoke.mockRejectedValue(new Error("rede"));
    await definirSenha("senha-forte-1");
    expect(estado()).toBe("s1");
  });

  it("erro_interno ou código desconhecido: pode ter gravado; a marca fica e a tela trata como resposta perdida", async () => {
    for (const codigo of ["erro_interno", "codigo_novo"]) {
      localStorage.clear();
      falso.invoke.mockResolvedValue({ data: null, error: { context: new Response(JSON.stringify({ erro: codigo }), { status: 500 }) } });
      expect(await definirSenha("senha-forte-1")).toMatchObject({ sucesso: false, hint: null });
      expect(estado()).toBe("s1");
    }
  });

  it("resposta definitiva (recusa com código ou sucesso) apaga a marca", async () => {
    falso.invoke.mockResolvedValue(recusa("senha_repetida"));
    expect(await definirSenha("senha-forte-1")).toMatchObject({ sucesso: false, hint: "senha_repetida" });
    expect(estado()).toBeNull();

    falso.invoke.mockResolvedValue({ data: {}, error: null });
    expect(await definirSenha("senha-forte-1")).toEqual({ sucesso: true, sessaoRenovada: true });
    expect(estado()).toBeNull();
  });

  it("senha gravada e a renovação falha: depois de recarregar, segue gravada e pendente até renovar de verdade", async () => {
    vi.useFakeTimers();
    try {
      falso.invoke.mockResolvedValue({ data: {}, error: null });
      falso.refresh.mockResolvedValue({ error: new Error("rede") });
      const salvando = definirSenha("senha-forte-1");
      await vi.advanceTimersByTimeAsync(5000);
      expect(await salvando).toEqual({ sucesso: true, sessaoRenovada: false });
      expect(estado()).toBe("renovar:s1");

      // Recarga: a marca diz que falta renovar, sem consultar a prova.
      falso.usuario.mockClear();
      expect(await senhaSemResposta()).toBe("gravada");
      expect(falso.usuario).not.toHaveBeenCalled();

      // A renovação de um aceite (com academia) não encerra a da senha.
      falso.refresh.mockResolvedValue({ error: null });
      falso.vinculos.mockReturnValue([{ academia_id: "a", papel: "professor", academias: { id: "a" } }]);
      expect(await renovarSessao("a")).toBe(true);
      expect(estado()).toBe("renovar:s1");

      expect(await renovarSessao()).toBe(true);
      expect(estado()).toBeNull();
      expect(await senhaSemResposta()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("renovação que confirma, mas sem a marca de renovar (senha ainda sem resposta): a marca fica", async () => {
    guardarSenha("s1");
    expect(await renovarSessao()).toBe(true);
    expect(estado()).toBe("s1");
  });

  it("sem marca: nada pendente", async () => {
    expect(await senhaSemResposta()).toBeNull();
  });

  it("marca desta sessão sem a prova: incerta; com a prova: gravada, e a marca passa a renovar", async () => {
    guardarSenha("s1");
    expect(await senhaSemResposta()).toBe("incerta");
    expect(estado()).toBe("s1");

    falso.usuario.mockResolvedValue({ data: { user: { app_metadata: { senha_redefinida_sessao: "s1", senha_redefinida_em: LINK + 5 } } }, error: null });
    expect(await senhaSemResposta()).toBe("gravada");
    expect(estado()).toBe("renovar:s1");
  });

  it("prova que não dá para conferir (sem conexão): incerta", async () => {
    guardarSenha("s1");
    falso.usuario.mockResolvedValue({ data: { user: null }, error: new Error("rede") });
    expect(await senhaSemResposta()).toBe("incerta");
  });

  it("recusa atrasada de uma sessão antiga não apaga a marca da senha enviada na sessão nova", async () => {
    let respondeAntiga!: (r: unknown) => void;
    falso.token.valor = tokenCom({ session_id: "s0", amr: [{ method: "otp", timestamp: LINK }] });
    falso.invoke.mockImplementationOnce(() => new Promise((r) => (respondeAntiga = r)));
    const antiga = definirSenha("senha-forte-1");
    await vi.waitFor(() => expect(respondeAntiga).toBeTypeOf("function"));

    // Outra aba entra por um link novo (sessão s1) e envia a senha; a resposta se perde.
    falso.token.valor = tokenCom({ session_id: "s1", amr: [{ method: "otp", timestamp: LINK }] });
    falso.invoke.mockResolvedValueOnce({ data: null, error: new Error("rede") });
    expect(await definirSenha("senha-forte-2")).toMatchObject({ sucesso: false, hint: null });

    respondeAntiga(recusa("senha_repetida"));
    expect(await antiga).toMatchObject({ sucesso: false, hint: "senha_repetida" });
    // Recarga na sessão nova: a tentativa dela segue pendente.
    expect(await senhaSemResposta()).toBe("incerta");
    expect(estado()).toBe("s1");
  });

  it("a limpeza das marcas de outra sessão não apaga a que outra aba grava durante a espera", async () => {
    guardarSenha("s0");
    const conferindo = senhaSemResposta();
    guardarSenha("s1");
    expect(await conferindo).toBe("incerta");
    expect(estado()).toBe("s1");
  });

  it("leitura que capturou a sessão antiga não apaga a marca da sessão nova gravada durante a espera", async () => {
    falso.token.valor = tokenCom({ session_id: "s0", amr: [{ method: "otp", timestamp: LINK }] });
    guardarSenha("s0");
    const conferindo = senhaSemResposta();
    // Outra aba entra em s1 e envia a senha enquanto esta espera a sessão.
    localStorage.setItem("honorteam:senha:s1", `enviada:${Date.now()}`);
    await conferindo;
    expect(localStorage.getItem("honorteam:senha:s1")).not.toBeNull();
  });

  it("marca recente de outra sessão: não decide nem é apagada; só a antiga sai", async () => {
    localStorage.setItem("honorteam:senha:s0", `enviada:${Date.now()}`);
    expect(await senhaSemResposta()).toBeNull();
    expect(localStorage.getItem("honorteam:senha:s0")).not.toBeNull();
    localStorage.setItem("honorteam:senha:s0", `enviada:${Date.now() - 25 * 60 * 60 * 1000}`);
    expect(await senhaSemResposta()).toBeNull();
    expect(localStorage.getItem("honorteam:senha:s0")).toBeNull();
  });

  it("marca de outra sessão (entrou de novo pelo link): esquecida", async () => {
    guardarSenha("s0");
    expect(await senhaSemResposta()).toBeNull();
    expect(estado()).toBeNull();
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

describe("convites: aceite pendente guardado no navegador (sobrevive à recarga)", () => {
  type Marca = { sessaoId: string; conviteId: string; academiaId: string; renovar: boolean };
  const marcas = (): Marca[] =>
    Object.keys(localStorage)
      .filter((k) => k.startsWith("honorteam:aceite:"))
      .map((k) => {
        const { em: _em, ...m } = JSON.parse(localStorage.getItem(k) ?? "null");
        return m;
      });
  const marca = () => marcas()[0] ?? null;
  const guardar = (m: Marca) => localStorage.setItem(`honorteam:aceite:${m.sessaoId}:${m.conviteId}`, JSON.stringify(m));
  const vinculoA = [{ academia_id: "a", papel: "professor", academias: { id: "a" } }];
  beforeEach(() => {
    localStorage.clear();
    falso.token.valor = tokenCom({ session_id: "s1", amr: [{ method: "otp", timestamp: 1 }] });
    falso.rpc.mockReset();
    falso.refresh.mockReset().mockResolvedValue({ error: null });
    falso.vinculos.mockReset().mockReturnValue(vinculoA);
  });

  it("marca antes do envio; resposta perdida deixa o aceite incerto; recusa do banco apaga", async () => {
    let durante: unknown = null;
    falso.rpc.mockImplementation(async () => {
      durante = marca();
      return { data: null, error: { message: "rede" } };
    });
    expect(await aceitarConvite("c1", "a")).toMatchObject({ sucesso: false, hint: null });
    expect(durante).toEqual({ sessaoId: "s1", conviteId: "c1", academiaId: "a", renovar: false });
    expect(await aceitePendente()).toEqual({ academiaId: "a", conviteId: "c1", incerto: true });

    falso.rpc.mockResolvedValue({ data: null, error: { hint: "academia_suspensa" } });
    expect(await aceitarConvite("c1", "a")).toMatchObject({ sucesso: false, hint: "academia_suspensa" });
    expect(marcas()).toEqual([]);
  });

  it("convite_invalido e ja_membro não apagam a marca: um aceite anterior pode ter gravado", async () => {
    for (const hint of ["convite_invalido", "ja_membro"]) {
      localStorage.clear();
      falso.rpc.mockResolvedValue({ data: null, error: { hint } });
      expect(await aceitarConvite("c1", "a")).toMatchObject({ sucesso: false, hint });
      expect(await aceitePendente()).toEqual({ academiaId: "a", conviteId: "c1", incerto: true });
    }
  });

  it("vínculo aceito e desativado antes da renovação: a marca de renovar não prende o painel", async () => {
    guardar({ sessaoId: "s1", conviteId: "c1", academiaId: "a", renovar: true });
    falso.vinculos.mockReturnValue([{ academia_id: "b", papel: "admin", academias: { id: "b" } }]);
    expect(await renovarSessao("a")).toBe(true);
    expect(marcas()).toEqual([]);
  });

  it("aceito e a renovação falha: depois de recarregar, falta renovar; a renovação da academia encerra", async () => {
    vi.useFakeTimers();
    try {
      falso.rpc.mockResolvedValue({ data: null, error: null });
      falso.vinculos.mockReturnValue([{ academia_id: "a", papel: "professor", academias: null }]);
      const aceitando = aceitarConvite("c1", "a");
      await vi.advanceTimersByTimeAsync(5000);
      expect(await aceitando).toEqual({ sucesso: true, sessaoRenovada: false });
      expect(await aceitePendente()).toEqual({ academiaId: "a", conviteId: "c1", incerto: false });

      falso.vinculos.mockReturnValue([...vinculoA, { academia_id: "b", papel: "admin", academias: { id: "b" } }]);
      expect(await renovarSessao("b")).toBe(true);
      expect(marca()).toMatchObject({ academiaId: "a", renovar: true });
      expect(await renovarSessao("a")).toBe(true);
      expect(marcas()).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a renovação de todos os vínculos (depois da senha) também encerra o aceite que esperava renovar", async () => {
    guardar({ sessaoId: "s1", conviteId: "c1", academiaId: "a", renovar: true });
    expect(await renovarSessao()).toBe(true);
    expect(marcas()).toEqual([]);
  });

  it("renovação não encerra um aceite ainda sem resposta", async () => {
    guardar({ sessaoId: "s1", conviteId: "c1", academiaId: "a", renovar: false });
    expect(await renovarSessao("a")).toBe(true);
    expect(marca()).toMatchObject({ renovar: false });
  });

  it("duas abas: o aceite de B termina e não apaga o de A, ainda sem resposta", async () => {
    let respondeA!: (r: unknown) => void;
    falso.rpc.mockImplementationOnce(() => new Promise((r) => (respondeA = r)));
    const aceitandoA = aceitarConvite("c1", "a");
    await vi.waitFor(() => expect(respondeA).toBeTypeOf("function"));

    falso.rpc.mockResolvedValueOnce({ data: null, error: null });
    falso.vinculos.mockReturnValue([...vinculoA, { academia_id: "b", papel: "admin", academias: { id: "b" } }]);
    expect(await aceitarConvite("c2", "b")).toEqual({ sucesso: true, sessaoRenovada: true });
    // A renovação de B confirmou B; a marca de A (sem resposta) segue.
    expect(await aceitePendente()).toEqual({ academiaId: "a", conviteId: "c1", incerto: true });

    respondeA({ data: null, error: { message: "rede" } });
    expect(await aceitandoA).toMatchObject({ sucesso: false, hint: null });
    expect(await aceitePendente()).toEqual({ academiaId: "a", conviteId: "c1", incerto: true });
  });

  it("recusa definitiva de um convite só tira a marca dele", async () => {
    guardar({ sessaoId: "s1", conviteId: "c1", academiaId: "a", renovar: false });
    falso.rpc.mockResolvedValue({ data: null, error: { hint: "academia_suspensa" } });
    await aceitarConvite("c2", "b");
    expect(marcas()).toEqual([{ sessaoId: "s1", conviteId: "c1", academiaId: "a", renovar: false }]);
  });

  it("limpeza das marcas de outra sessão não apaga o aceite que outra aba grava durante a espera", async () => {
    guardar({ sessaoId: "s0", conviteId: "c1", academiaId: "a", renovar: false });
    const conferindo = aceitePendente();
    // Outra aba, já na sessão atual, grava o aceite enquanto esta espera a sessão.
    guardar({ sessaoId: "s1", conviteId: "c9", academiaId: "z", renovar: false });
    expect(await conferindo).toEqual({ academiaId: "z", conviteId: "c9", incerto: true });
    expect(marcas()).toEqual([{ sessaoId: "s1", conviteId: "c9", academiaId: "z", renovar: false }]);
  });

  it("renovação confirmada não apaga a marca que outra aba voltou para incerta no mesmo convite", async () => {
    guardar({ sessaoId: "s1", conviteId: "c1", academiaId: "a", renovar: true });
    falso.refresh.mockImplementation(async () => {
      guardar({ sessaoId: "s1", conviteId: "c1", academiaId: "a", renovar: false });
      return { error: null };
    });
    expect(await renovarSessao("a")).toBe(true);
    expect(marca()).toMatchObject({ conviteId: "c1", renovar: false });
  });

  it("recusa atrasada de uma sessão antiga não apaga a marca da tentativa da sessão nova", async () => {
    let respondeAntiga!: (r: unknown) => void;
    falso.token.valor = tokenCom({ session_id: "s0", amr: [{ method: "otp", timestamp: 1 }] });
    falso.rpc.mockImplementationOnce(() => new Promise((r) => (respondeAntiga = r)));
    const antiga = aceitarConvite("c1", "a");
    await vi.waitFor(() => expect(respondeAntiga).toBeTypeOf("function"));

    // Entrou de novo (sessão s1) e tenta o mesmo convite; a resposta se perde.
    falso.token.valor = tokenCom({ session_id: "s1", amr: [{ method: "otp", timestamp: 1 }] });
    falso.rpc.mockResolvedValueOnce({ data: null, error: { message: "rede" } });
    expect(await aceitarConvite("c1", "a")).toMatchObject({ sucesso: false, hint: null });

    respondeAntiga({ data: null, error: { hint: "academia_suspensa" } });
    expect(await antiga).toMatchObject({ sucesso: false, hint: "academia_suspensa", sessaoId: "s0" });
    expect(await aceitePendente()).toEqual({ academiaId: "a", conviteId: "c1", incerto: true });
    expect(marcas()).toEqual([{ sessaoId: "s1", conviteId: "c1", academiaId: "a", renovar: false }]);
  });

  it("esquecerAceiteDe só remove a marca da sessão da tentativa", async () => {
    guardar({ sessaoId: "s1", conviteId: "c1", academiaId: "a", renovar: false });
    esquecerAceiteDe("c1", "s0");
    esquecerAceiteDe("c1", undefined);
    expect(marcas()).toHaveLength(1);
    esquecerAceiteDe("c1", "s1");
    expect(marcas()).toEqual([]);
  });

  it("leitura que já capturou a sessão antiga não apaga o aceite recém-gravado da sessão nova", async () => {
    // Esta aba ainda está na sessão s0; outra aba já entrou em s1 e gravou o aceite.
    falso.token.valor = tokenCom({ session_id: "s0", amr: [{ method: "otp", timestamp: 1 }] });
    const k = "honorteam:aceite:s1:c1";
    localStorage.setItem(k, JSON.stringify({ sessaoId: "s1", conviteId: "c1", academiaId: "a", renovar: false, em: Date.now() }));
    expect(await aceitePendente()).toBeNull();
    expect(localStorage.getItem(k)).not.toBeNull();
  });

  it("marca de outra sessão (entrou de novo): esquecida", async () => {
    guardar({ sessaoId: "s0", conviteId: "c1", academiaId: "a", renovar: false });
    expect(await aceitePendente()).toBeNull();
    expect(marcas()).toEqual([]);
  });
});
