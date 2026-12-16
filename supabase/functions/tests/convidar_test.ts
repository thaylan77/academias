import { assert, assertEquals } from "@std/assert";
import { convidarMembro, recusaDefinitiva, statusDoHint } from "../_shared/convidar.ts";
import {
  ACADEMIA,
  CONTA,
  CONVITE,
  criado,
  depsSimuladas,
  ENVIO,
  pedido,
  SESSAO,
  type Simulado,
  USUARIO,
} from "./apoio.ts";

const CORPO = { academia_id: ACADEMIA, email: "  Pessoa@Exemplo.TEST ", papel: "professor" };
const REDIRECT = "https://painel.exemplo.test/painel/convites";
const RESERVA = { p_envio_id: ENVIO };

async function chama(s: Simulado, corpo: unknown = CORPO) {
  const sim = depsSimuladas(s);
  const r = await convidarMembro(pedido(corpo), sim.deps);
  const texto = await r.text();
  return { ...sim, status: r.status, corpo: JSON.parse(texto), texto };
}

Deno.test("sem token: 401 sem_sessao, sem chamar o banco", async () => {
  const s = depsSimuladas();
  const r = await convidarMembro(pedido(CORPO, null), s.deps);
  assertEquals(r.status, 401);
  assertEquals(await r.json(), { erro: "sem_sessao" });
  assertEquals(s.de("rpc:criar_convite_interna").length, 0);
});

Deno.test("token recusado pelo Auth: 401 sem_sessao, sem chamar o banco", async () => {
  const r = await chama({ token: "invalido", rpc: { criar_convite_interna: criado("confirmada") } });
  assertEquals([r.status, r.corpo], [401, { erro: "sem_sessao" }]);
  assertEquals(r.de("rpc:criar_convite_interna").length, 0);
});

Deno.test("Auth fora do ar: 500 erro_interno com CORS, não sem_sessao", async () => {
  const s = depsSimuladas({ token: "falha" });
  const r = await convidarMembro(pedido(CORPO), s.deps);
  assertEquals(r.status, 500);
  assertEquals(r.headers.get("Access-Control-Allow-Origin"), "*");
  assertEquals(await r.json(), { erro: "erro_interno" });
  assertEquals(s.de("rpc:criar_convite_interna").length, 0);
});

Deno.test("OPTIONS responde 204 com CORS; outro método, 405", async () => {
  const s = depsSimuladas();
  const o = await convidarMembro(pedido(null, null, "OPTIONS"), s.deps);
  assertEquals(o.status, 204);
  assertEquals(o.headers.get("Access-Control-Allow-Methods"), "POST, OPTIONS");
  const g = await convidarMembro(pedido(null, null, "GET"), s.deps);
  assertEquals([g.status, await g.json()], [405, { erro: "metodo_invalido" }]);
});

Deno.test("passa ao banco o usuário, o iat e a sessão do token conferido", async () => {
  const r = await chama({ rpc: { criar_convite_interna: criado("confirmada") } });
  assertEquals(r.de("rpc:criar_convite_interna")[0].args[0], {
    p_user_id: USUARIO,
    p_academia_id: ACADEMIA,
    p_email: CORPO.email,
    p_papel: "professor",
    p_iat: 1700000000,
    p_sessao: SESSAO,
  });
});

Deno.test("reenvio (convite_id): chama reenviar_convite_interna com o id e o papel esperado", async () => {
  const r = await chama(
    { rpc: { reenviar_convite_interna: criado("confirmada") } },
    { ...CORPO, convite_id: CONVITE },
  );
  assertEquals([r.status, r.corpo], [200, { convite_id: CONVITE }]);
  assertEquals(r.de("rpc:criar_convite_interna").length, 0);
  assertEquals(r.de("rpc:reenviar_convite_interna")[0].args[0], {
    p_user_id: USUARIO,
    p_academia_id: ACADEMIA,
    p_convite_id: CONVITE,
    p_papel_esperado: "professor",
    p_iat: 1700000000,
    p_sessao: SESSAO,
  });
});

Deno.test("reenvio de convite que mudou: 409 convite_mudou, sem envio", async () => {
  const r = await chama(
    { rpc: { reenviar_convite_interna: { error: { code: "P0001", hint: "convite_mudou", message: "x" } } } },
    { ...CORPO, convite_id: CONVITE },
  );
  assertEquals([r.status, r.corpo], [409, { erro: "convite_mudou" }]);
  assertEquals(r.de("enviarLinkMagico").length, 0);
});

Deno.test("convite_id que não é UUID: 400 dados_invalidos, sem chamar o banco", async () => {
  const r = await chama({}, { ...CORPO, convite_id: "x" });
  assertEquals([r.status, r.corpo], [400, { erro: "dados_invalidos" }]);
  assertEquals(r.nomes().filter((n) => n.startsWith("rpc:")).length, 0);
});

Deno.test("conta nenhuma: cria a conta sem senha, manda um único link e só então neutraliza", async () => {
  const r = await chama({ rpc: { criar_convite_interna: criado("nenhuma") } });
  assertEquals([r.status, r.corpo], [200, { convite_id: CONVITE }]);
  assertEquals(r.de("criarConta")[0].args, ["pessoa@exemplo.test"]);
  assertEquals(r.de("enviarLinkMagico").map((c) => c.args), [["pessoa@exemplo.test", REDIRECT]]);
  assertEquals(r.de("rpc:neutralizar_conta_nao_confirmada_interna")[0].args[0], {
    p_user_id: "44444444-4444-4444-8444-444444444444",
  });
  assert(r.nomes().indexOf("enviarLinkMagico") < r.nomes().indexOf("rpc:neutralizar_conta_nao_confirmada_interna"));
  assertEquals(r.de("rpc:confirmar_envio_convite_interna").map((c) => c.args[0]), [RESERVA]);
});

Deno.test("conta nenhuma, cadastro no meio (e-mail já existe): usa essa conta, neutraliza e manda um link só", async () => {
  const r = await chama({
    rpc: {
      criar_convite_interna: criado("nenhuma"),
      conta_nao_confirmada_por_email_interna: { data: "99999999-9999-4999-8999-999999999999" },
    },
    criar: { userId: null, erro: { status: 422 } },
  });
  assertEquals(r.de("rpc:conta_nao_confirmada_por_email_interna")[0].args[0], { p_email: "pessoa@exemplo.test" });
  assertEquals(r.de("rpc:neutralizar_conta_nao_confirmada_interna")[0].args[0], {
    p_user_id: "99999999-9999-4999-8999-999999999999",
  });
  assertEquals(r.de("enviarLinkMagico").length, 1);
  assertEquals(r.de("rpc:confirmar_envio_convite_interna").length, 1);
});

Deno.test("conta nenhuma, cadastro no meio já confirmado: só o link, sem neutralizar", async () => {
  const r = await chama({
    rpc: { criar_convite_interna: criado("nenhuma"), conta_nao_confirmada_por_email_interna: { data: null } },
    criar: { userId: null, erro: { status: 422 } },
  });
  assertEquals(r.de("rpc:neutralizar_conta_nao_confirmada_interna").length, 0);
  assertEquals(r.de("enviarLinkMagico").length, 1);
});

Deno.test("conta nenhuma, criação falha: nenhum e-mail sai e a reserva é liberada", async () => {
  const r = await chama({
    rpc: { criar_convite_interna: criado("nenhuma") },
    criar: { userId: null, erro: { status: 500 } },
  });
  assertEquals(r.corpo, { convite_id: CONVITE }, "a resposta é sempre a mesma");
  assertEquals(r.de("enviarLinkMagico").length + r.de("rpc:neutralizar_conta_nao_confirmada_interna").length, 0);
  assertEquals(r.de("rpc:liberar_envio_convite_interna").map((c) => c.args[0]), [RESERVA]);
  assertEquals(r.de("rpc:confirmar_envio_convite_interna").length, 0);
});

Deno.test("conta nenhuma com enviar = false: não cria a conta", async () => {
  const r = await chama({ rpc: { criar_convite_interna: criado("nenhuma", { enviar: false, envio_id: null }) } });
  assertEquals(r.de("criarConta").length + r.de("enviarLinkMagico").length, 0);
});

Deno.test("conta não confirmada: o link sai e só depois o banco neutraliza a conta", async () => {
  const r = await chama({
    rpc: { criar_convite_interna: criado("nao_confirmada"), neutralizar_conta_nao_confirmada_interna: { data: true } },
  });
  assertEquals(r.de("enviarLinkMagico")[0].args, ["pessoa@exemplo.test", REDIRECT]);
  assertEquals(r.de("rpc:neutralizar_conta_nao_confirmada_interna")[0].args[0], { p_user_id: CONTA });
  assert(r.nomes().indexOf("enviarLinkMagico") < r.nomes().indexOf("rpc:neutralizar_conta_nao_confirmada_interna"));
  assertEquals(r.de("rpc:confirmar_envio_convite_interna").map((c) => c.args[0]), [RESERVA]);
});

Deno.test("conta que se confirmou no meio do caminho (neutralizar devolve false): só o link mágico", async () => {
  const r = await chama({
    rpc: { criar_convite_interna: criado("nao_confirmada"), neutralizar_conta_nao_confirmada_interna: { data: false } },
  });
  assertEquals(r.corpo, { convite_id: CONVITE }, "a resposta é sempre a mesma");
  assertEquals(r.de("enviarLinkMagico").length, 1);
});

Deno.test("sem envio (suprimido, reserva liberada ou Auth recusou): a conta não é tocada", async () => {
  const casos: Simulado[] = [
    { rpc: { criar_convite_interna: criado("nao_confirmada", { enviar: false, envio_id: null }) } },
    { rpc: { criar_convite_interna: criado("nao_confirmada"), assumir_envio_convite_interna: { data: false } } },
    { rpc: { criar_convite_interna: criado("nao_confirmada") }, link: { status: 429 } },
    { rpc: { criar_convite_interna: criado("nao_confirmada") }, link: { status: 502 } },
  ];
  for (const s of casos) {
    const r = await chama(s);
    assertEquals(r.corpo, { convite_id: CONVITE });
    assertEquals(r.de("rpc:neutralizar_conta_nao_confirmada_interna").length, 0, JSON.stringify(s));
  }
});

Deno.test("link enviado e neutralização falha: o envio conta (reserva confirmada) e a falha fica no log", async () => {
  const r = await chama({
    rpc: {
      criar_convite_interna: criado("nao_confirmada"),
      neutralizar_conta_nao_confirmada_interna: { error: { code: "40P01", message: "deadlock" } },
    },
  });
  assertEquals(r.corpo, { convite_id: CONVITE }, "a resposta é sempre a mesma");
  assertEquals(r.de("enviarLinkMagico").length, 1);
  assertEquals(r.de("rpc:confirmar_envio_convite_interna").length, 1);
  assertEquals(r.de("rpc:liberar_envio_convite_interna").length, 0);
  assert(r.logs.some((l) => l.includes("40P01")));
});

Deno.test("conta confirmada: só o link mágico", async () => {
  const r = await chama({ rpc: { criar_convite_interna: criado("confirmada") } });
  assertEquals(r.corpo, { convite_id: CONVITE }, "a resposta é sempre a mesma");
  assertEquals(r.de("enviarLinkMagico").length, 1);
  assertEquals(
    r.de("criarConta").length + r.de("rpc:neutralizar_conta_nao_confirmada_interna").length,
    0,
  );
  assertEquals(r.de("rpc:confirmar_envio_convite_interna").map((c) => c.args[0]), [RESERVA]);
});

Deno.test("redirectTo vem só do SITE_URL, nunca do pedido", async () => {
  const r = await chama({ rpc: { criar_convite_interna: criado("confirmada") } }, {
    ...CORPO,
    redirectTo: "https://mal.exemplo/roubo",
  });
  assertEquals(r.de("enviarLinkMagico")[0].args[1], REDIRECT);
});

Deno.test("enviar = false: sem e-mail e resposta igual à de um envio", async () => {
  const r = await chama({ rpc: { criar_convite_interna: criado("confirmada", { enviar: false, envio_id: null }) } });
  assertEquals(r.corpo, { convite_id: CONVITE });
  assertEquals(r.de("enviarLinkMagico").length + r.de("criarConta").length, 0);
  assertEquals(
    r.de("rpc:confirmar_envio_convite_interna").length + r.de("rpc:liberar_envio_convite_interna").length,
    0,
  );
});

Deno.test("recusa definitiva (4xx, inclusive 429): libera a reserva e o convite fica pendente", async () => {
  for (const status of [400, 422, 429]) {
    const r = await chama({ rpc: { criar_convite_interna: criado("confirmada") }, link: { status } });
    assertEquals([r.status, r.corpo], [200, { convite_id: CONVITE }]);
    assertEquals(r.de("rpc:liberar_envio_convite_interna").map((c) => c.args[0]), [RESERVA], `status ${status}`);
    assertEquals(r.de("rpc:confirmar_envio_convite_interna").length, 0);
    assertEquals(r.nomes().filter((n) => n.includes("cancelar")).length, 0);
  }
});

Deno.test("falha sem resultado (5xx, 408 ou rede): a reserva fica, sem confirmar nem liberar", async () => {
  for (const link of [{ status: 502 }, { status: 408 }, { message: "rede" }]) {
    const r = await chama({ rpc: { criar_convite_interna: criado("confirmada") }, link });
    assertEquals(r.corpo, { convite_id: CONVITE }, "a resposta é sempre a mesma");
    assertEquals(
      r.de("rpc:liberar_envio_convite_interna").length + r.de("rpc:confirmar_envio_convite_interna").length,
      0,
      JSON.stringify(link),
    );
  }
});

Deno.test("confirmar a reserva falha uma vez: tenta de novo e não registra erro", async () => {
  const r = await chama({
    rpc: {
      criar_convite_interna: criado("confirmada"),
      confirmar_envio_convite_interna: [{ error: { code: "57014" } }, {}],
    },
  });
  assertEquals(r.de("rpc:confirmar_envio_convite_interna").length, 2);
  assertEquals(r.logs.filter((l) => l.includes("confirmar_envio")).length, 0);
});

Deno.test("reserva que não se resolve: duas tentativas e log com o id e o código, sem o e-mail", async () => {
  const r = await chama({
    rpc: { criar_convite_interna: criado("confirmada"), confirmar_envio_convite_interna: { error: { code: "57014" } } },
  });
  assertEquals(r.de("rpc:confirmar_envio_convite_interna").length, 2);
  const l = r.logs.find((x) => x.includes("confirmar_envio_convite_interna"));
  assert(l && l.includes(ENVIO) && l.includes("57014") && !l.includes("pessoa@"), l);
});

Deno.test("erro do banco: repassa só o hint, sem o texto cru", async () => {
  const r = await chama({
    rpc: { criar_convite_interna: { error: { message: "texto cru com detalhe interno", hint: "sem_permissao" } } },
  });
  assertEquals([r.status, r.corpo], [403, { erro: "sem_permissao" }]);
  assert(!r.texto.includes("texto cru"));
  assertEquals(r.de("enviarLinkMagico").length + r.de("criarConta").length, 0);
});

Deno.test("status por hint: 403, 429 e 400", () => {
  assertEquals(statusDoHint("sem_permissao"), 403);
  assertEquals(statusDoHint("limite_convites"), 429);
  assertEquals(statusDoHint("convite_reenvio_cedo"), 429);
  assertEquals(statusDoHint("ja_membro"), 400);
  assertEquals([recusaDefinitiva({ status: 408 }), recusaDefinitiva({}), recusaDefinitiva({ status: 404 })], [
    false,
    false,
    true,
  ]);
});

Deno.test("erro do banco sem hint: 500 erro_interno, log só com o código", async () => {
  const r = await chama({ rpc: { criar_convite_interna: { error: { code: "PGRST202", message: "texto cru" } } } });
  assertEquals([r.status, r.corpo], [500, { erro: "erro_interno" }]);
  assert(r.logs.some((l) => l.includes("PGRST202") && !l.includes("texto cru")));
});

Deno.test("corpo inválido (JSON malformado ou campos errados): dados_invalidos, sem chamar o banco", async () => {
  for (const corpo of ["{nao e json", { academia_id: "nao-e-uuid", email: "a@b.c", papel: "admin" }, { email: 1 }]) {
    const s = depsSimuladas();
    const r = await convidarMembro(pedido(corpo), s.deps);
    assertEquals([r.status, await r.json()], [400, { erro: "dados_invalidos" }]);
    assertEquals(s.de("rpc:criar_convite_interna").length, 0);
  }
});

Deno.test("o log não leva o e-mail completo", async () => {
  const r = await chama({ rpc: { criar_convite_interna: criado("confirmada") }, link: { status: 422 } });
  assert(r.logs.length > 0);
  for (const l of r.logs) assert(!l.toLowerCase().includes("pessoa@exemplo.test"), l);
});

Deno.test("a resposta não distingue envio real recusado (429) de envio suprimido nem de envio que saiu", async () => {
  const recusado = await chama({ rpc: { criar_convite_interna: criado("confirmada") }, link: { status: 429 } });
  const suprimido = await chama({
    rpc: { criar_convite_interna: criado("confirmada", { enviar: false, envio_id: null }) },
  });
  const saiu = await chama({ rpc: { criar_convite_interna: criado("nenhuma") } });
  assertEquals(recusado.texto, suprimido.texto);
  assertEquals(saiu.texto, suprimido.texto);
  assertEquals([recusado.status, suprimido.status, saiu.status], [200, 200, 200]);
});

Deno.test("a resposta não espera o envio: com o Auth lento, ela sai antes e o envio termina depois", async () => {
  let soltar!: () => void;
  const atrasoLink = new Promise<void>((ok) => (soltar = ok));
  const s = depsSimuladas({ rpc: { criar_convite_interna: criado("confirmada") }, adiar: true, atrasoLink });
  const r = await convidarMembro(pedido(CORPO), s.deps);
  assertEquals([r.status, await r.json()], [200, { convite_id: CONVITE }]);
  assertEquals(s.de("rpc:confirmar_envio_convite_interna").length, 0, "o envio ainda não terminou");
  soltar();
  await Promise.all(s.pendentes);
  assertEquals(s.de("rpc:confirmar_envio_convite_interna").length, 1, "o envio terminou depois da resposta");
});

Deno.test("conta não confirmada: o link e a neutralização rodam depois da resposta", async () => {
  const s = depsSimuladas({ rpc: { criar_convite_interna: criado("nao_confirmada") }, adiar: true });
  await convidarMembro(pedido(CORPO), s.deps);
  assert(s.nomes().indexOf("emSegundoPlano") < s.nomes().indexOf("enviarLinkMagico"));
  await Promise.all(s.pendentes);
  assertEquals(s.de("rpc:neutralizar_conta_nao_confirmada_interna").length, 1);
});

Deno.test("exceção no envio em segundo plano fica no log, sem derrubar a resposta", async () => {
  const s = depsSimuladas({ rpc: { criar_convite_interna: criado("confirmada") } });
  s.deps.enviarLinkMagico = () => Promise.reject(new TypeError("rede"));
  const r = await convidarMembro(pedido(CORPO), s.deps);
  assertEquals(r.status, 200);
  assert(s.logs.some((l) => l.includes("exceção no envio (TypeError)")));
});

Deno.test("assume a reserva antes de chamar o Auth", async () => {
  const r = await chama({ rpc: { criar_convite_interna: criado("confirmada") } });
  assertEquals(r.de("rpc:assumir_envio_convite_interna").map((c) => c.args[0]), [RESERVA]);
  assert(r.nomes().indexOf("rpc:assumir_envio_convite_interna") < r.nomes().indexOf("enviarLinkMagico"));
});

Deno.test("reserva já liberada como abandonada (worker atrasado): não envia nem mexe na reserva", async () => {
  for (const assumir of [{ data: false }, { error: { code: "57014" } }]) {
    const r = await chama({
      rpc: { criar_convite_interna: criado("confirmada"), assumir_envio_convite_interna: assumir },
    });
    assertEquals(r.corpo, { convite_id: CONVITE });
    assertEquals(r.de("enviarLinkMagico").length + r.de("criarConta").length, 0);
    assertEquals(
      r.de("rpc:confirmar_envio_convite_interna").length + r.de("rpc:liberar_envio_convite_interna").length,
      0,
    );
    assert(r.logs.some((l) => l.includes("não assumida")));
  }
});

Deno.test("conta nova: assume a reserva depois de preparar a conta, logo antes do link", async () => {
  const r = await chama({ rpc: { criar_convite_interna: criado("nenhuma") } });
  const n = r.nomes();
  assert(n.indexOf("criarConta") < n.indexOf("rpc:assumir_envio_convite_interna"));
  assertEquals(n.indexOf("rpc:assumir_envio_convite_interna") + 1, n.indexOf("enviarLinkMagico"));
  assert(n.indexOf("enviarLinkMagico") < n.indexOf("rpc:neutralizar_conta_nao_confirmada_interna"));
});

Deno.test("falha na preparação da conta: libera a reserva sem assumir", async () => {
  const r = await chama({
    rpc: { criar_convite_interna: criado("nenhuma") },
    criar: { userId: null, erro: { status: 500 } },
  });
  assertEquals(r.de("rpc:assumir_envio_convite_interna").length, 0);
  assertEquals(r.de("rpc:liberar_envio_convite_interna").length, 1);
});

Deno.test("neutralização falha uma vez depois do envio: tenta de novo, sem log de falha", async () => {
  const r = await chama({
    rpc: {
      criar_convite_interna: criado("nao_confirmada"),
      neutralizar_conta_nao_confirmada_interna: [{ error: { code: "40P01" } }, { data: true }],
    },
  });
  assertEquals(r.de("rpc:neutralizar_conta_nao_confirmada_interna").length, 2);
  assertEquals(r.logs.filter((l) => l.includes("neutralização da conta falhou")).length, 0);
  assertEquals(r.de("rpc:confirmar_envio_convite_interna").length, 1);
});

Deno.test("reserva confirmada antes da neutralização; exceção na neutralização não a afeta", async () => {
  const s = depsSimuladas({ rpc: { criar_convite_interna: criado("nao_confirmada") } });
  const original = s.deps.rpc;
  s.deps.rpc = (nome, args) => {
    if (nome === "neutralizar_conta_nao_confirmada_interna") {
      s.chamadas.push({ nome: "rpc:" + nome, args: [args] });
      return Promise.reject(new TypeError("worker caiu"));
    }
    return original(nome, args);
  };
  const r = await convidarMembro(pedido(CORPO), s.deps);
  assertEquals(r.status, 200);
  const n = s.nomes();
  assert(n.indexOf("rpc:confirmar_envio_convite_interna") < n.indexOf("rpc:neutralizar_conta_nao_confirmada_interna"));
  assertEquals(s.de("rpc:confirmar_envio_convite_interna").length, 1);
  assertEquals(s.de("rpc:neutralizar_conta_nao_confirmada_interna").length, 2);
  assert(s.logs.some((l) => l.includes("neutralização da conta falhou (código TypeError)")));
});

Deno.test("convite sem validade na conferência: nenhuma chamada ao Auth", async () => {
  for (const conferir of [{ data: false }, { error: { code: "57014" } }]) {
    const r = await chama({
      rpc: { criar_convite_interna: criado("nenhuma"), conferir_envio_convite_interna: conferir },
    });
    assertEquals(r.corpo, { convite_id: CONVITE });
    assertEquals(r.de("criarConta").length + r.de("enviarLinkMagico").length, 0);
    assertEquals(r.de("rpc:assumir_envio_convite_interna").length, 0);
  }
});

Deno.test("a conferência vem antes de criar a conta, e a tomada da reserva antes do link", async () => {
  const r = await chama({ rpc: { criar_convite_interna: criado("nenhuma") } });
  const n = r.nomes();
  assert(n.indexOf("rpc:conferir_envio_convite_interna") < n.indexOf("criarConta"));
  assert(n.indexOf("criarConta") < n.indexOf("rpc:assumir_envio_convite_interna"));
});

Deno.test("exceção na primeira tentativa de confirmar ou liberar a reserva: a segunda roda", async () => {
  for (
    const [nome, link] of [["confirmar_envio_convite_interna", null], ["liberar_envio_convite_interna", {
      status: 422,
    }]] as const
  ) {
    let chamadas = 0;
    const s = depsSimuladas({ rpc: { criar_convite_interna: criado("confirmada") }, link });
    const original = s.deps.rpc;
    s.deps.rpc = (n, args) => {
      if (n === nome) {
        chamadas++;
        if (chamadas === 1) return Promise.reject(new TypeError("rede"));
      }
      return original(n, args);
    };
    const r = await convidarMembro(pedido(CORPO), s.deps);
    assertEquals(r.status, 200);
    assertEquals(chamadas, 2, `${nome}: a segunda tentativa rodou`);
    assertEquals(s.logs.filter((l) => l.includes(nome)).length, 0, "sem log de falha: a segunda deu certo");
    assertEquals(s.logs.filter((l) => l.includes("exceção no envio")).length, 0, "a exceção não encerrou o worker");
  }
});

Deno.test("exceção nas duas tentativas de confirmar: log com a operação, a reserva e o código; a neutralização roda", async () => {
  const s = depsSimuladas({ rpc: { criar_convite_interna: criado("nao_confirmada") } });
  const original = s.deps.rpc;
  s.deps.rpc = (n, args) =>
    n === "confirmar_envio_convite_interna" ? Promise.reject(new TypeError("rede")) : original(n, args);
  await convidarMembro(pedido(CORPO), s.deps);
  assert(
    s.logs.some((l) => l.includes("confirmar_envio_convite_interna") && l.includes(ENVIO) && l.includes("TypeError")),
  );
  assertEquals(s.de("rpc:neutralizar_conta_nao_confirmada_interna").length, 1);
});
