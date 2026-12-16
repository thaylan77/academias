import { supabase } from "./supabase";
import { PapelEquipe, hintDaFuncao } from "./equipe";
import { isErroAutenticacao } from "./rpc-errors";

/**
 * Tela /painel/convites (docs/specs/convite-membros.md, seção 5): os convites
 * do e-mail confirmado do login, a definição de senha da conta marcada pela
 * convidar-membro e o aceite ou a recusa. O aceite só vale numa sessão aberta
 * pelo link do e-mail (convite_exige_link) e depois da senha definida pela
 * concluir-senha (senha_pendente); quem confere é o banco.
 */

export interface MeuConvite {
  convite_id: string;
  academia_id: string;
  academia_nome: string;
  papel: PapelEquipe;
  expira_em: string;
  /** Assinatura da academia em dia: suspensa, o banco recusa o aceite e a recusa. */
  academia_ativa: boolean;
}

export type SituacaoDaConta =
  | { sessao: false }
  /** `sessaoId`: a sessão do token que abriu a tela (a senha só vai por ela). */
  /**
   * `esperaProva`: vínculo de equipe aceito por convite suspenso porque a
   * senha foi trocada fora do fluxo (vinculo_espera_prova). A senha nova pela
   * concluir-senha devolve o acesso, mesmo sem convite pendente.
   */
  | { sessao: true; definirSenha: boolean; esperaProva?: boolean; sessaoId?: string };

/**
 * Há sessão neste navegador? E a conta está marcada para definir senha?
 * Sessão que o Auth recusa (revogada, vencida) conta como sem sessão: a
 * tela pede o link de novo. Falha de rede ou do servidor é erro.
 */
/**
 * A RPC não existe no banco (PostgREST PGRST202): o front chegou antes da
 * migration. Só as leituras de apoio toleram isso; nenhuma gravação.
 */
export function funcaoAusente(error: { code?: string } | null | undefined): boolean {
  return error?.code === "PGRST202";
}

export async function situacaoDaConta(): Promise<SituacaoDaConta> {
  if (!supabase) return { sessao: false };
  const { data, error } = await supabase.auth.getSession();
  if (error) {
    if (isErroAutenticacao(error)) return { sessao: false };
    throw error;
  }
  if (!data.session) return { sessao: false };
  // O app_metadata do token pode estar defasado: a marca vem do Auth.
  const { data: auth, error: erroUsuario } = await supabase.auth.getUser();
  if (erroUsuario) {
    if (isErroAutenticacao(erroUsuario)) return { sessao: false };
    throw erroUsuario;
  }
  if (!auth.user) return { sessao: false };
  const claims = claimsDoToken(data.session.access_token);
  const { data: espera, error: erroEspera } = await supabase.rpc("vinculo_espera_prova");
  // Banco ainda sem a função: sem como saber, a tela segue sem o atalho.
  if (erroEspera && !funcaoAusente(erroEspera)) throw erroEspera;
  return {
    sessao: true,
    definirSenha: auth.user.app_metadata?.definir_senha === true,
    esperaProva: espera === true,
    ...(typeof claims?.session_id === "string" ? { sessaoId: claims.session_id } : {}),
  };
}

export async function listarMeusConvites(): Promise<MeuConvite[]> {
  if (!supabase) return [];
  const { data, error } = await supabase.rpc("meus_convites");
  if (error) throw error;
  return (data ?? []).map((c) => ({
    convite_id: c.convite_id,
    academia_id: c.academia_id,
    academia_nome: c.academia_nome,
    papel: c.papel as PapelEquipe,
    expira_em: c.expira_em,
    academia_ativa: c.academia_ativa === true,
  }));
}

// ------------------------------------------------------------------ senha

const SENHA_MIN = 8;
const SENHA_MAX_BYTES = 72; // limite do bcrypt, conferido em bytes pelo banco

/** Mesma regra do banco (8 caracteres, no máximo 72 bytes) e a confirmação. */
export function validarSenha(senha: string, confirmacao: string): string | null {
  if (senha.length < SENHA_MIN) return "A senha precisa de pelo menos 8 caracteres.";
  if (new TextEncoder().encode(senha).length > SENHA_MAX_BYTES) return "A senha passou do tamanho máximo. Use uma mais curta.";
  if (senha !== confirmacao) return "As duas senhas não são iguais.";
  return null;
}

// `sessaoRenovada`: o token novo chegou (o vínculo aceito só vale para token
// emitido depois do marco vale_a_partir).
export type Resultado =
  | { sucesso: true; sessaoRenovada: boolean }
  | { sucesso: false; mensagem: string; hint: string | null; sessaoId?: string; operacao?: string };

const MSG_FALHA = "Não foi possível concluir. Verifique a conexão e tente de novo.";

const MENSAGEM_DO_HINT: Record<string, string> = {
  // senha (concluir-senha)
  dados_invalidos: "A senha precisa de pelo menos 8 caracteres e não pode ser longa demais.",
  senha_repetida: "Essa já é a sua senha atual. Escolha outra.",
  senha_ja_definida: "A senha desta sessão já foi criada em outra aba. Use a senha criada lá.",
  senha_nao_verificavel: "Não foi possível conferir a senha atual da conta. Use \"Esqueci a senha\" no login.",
  mfa_necessario: "Sua conta usa verificação em duas etapas. Conclua a verificação antes de definir a senha.",
  limite_tentativas: "Muitas tentativas. Espere 15 minutos e tente de novo.",
  sem_sessao: "Sua sessão terminou. Abra de novo o link do e-mail do convite.",
  sessao_trocada: "O login mudou em outra aba. Recarregue a página para continuar com o login atual.",
  // aceite e recusa
  convite_invalido: "Este convite não vale mais. Peça um novo à academia.",
  sem_armazenamento:
    "O navegador não deixou guardar o andamento, e nada foi enviado. Saia do modo privado ou libere espaço no navegador e tente de novo.",
  convite_mudou: "Este convite mudou de papel desde que a lista foi aberta. Confira o papel e aceite de novo.",
  ja_membro: "Você já faz parte da equipe desta academia.",
  academia_suspensa: "A assinatura desta academia está suspensa. Fale com a academia.",
  email_nao_confirmado: "Seu e-mail ainda não foi confirmado. Abra o link do e-mail do convite.",
  senha_pendente: "Crie sua senha antes de aceitar.",
  convite_exige_link: "Para aceitar, entre pelo link que chegou no seu e-mail. O login com senha não serve aqui.",
};

function falha(hint: string | null): Extract<Resultado, { sucesso: false }> {
  return { sucesso: false, mensagem: (hint && MENSAGEM_DO_HINT[hint]) || MSG_FALHA, hint };
}

/** A recusa com a mensagem do código (para a tela decidir uma resposta perdida). */
export const recusaComHint = (hint: string) => falha(hint);

function hintDoPostgrest(error: { hint?: unknown } | null): string | null {
  return typeof error?.hint === "string" && error.hint ? error.hint : null;
}

const PAPEIS_DA_EQUIPE = ["dono", "admin", "professor", "recepcao"];
const TENTATIVAS_DE_RENOVAR = 4;
const ESPERA_ENTRE_TENTATIVAS_MS = 1000;

const esperar = (ms: number) => new Promise<void>((resolver) => setTimeout(resolver, ms));

/**
 * Os vínculos afetados já valem para o token atual? O vínculo o login sempre
 * lê (a própria linha), mas a academia só pelo tem_papel, que exige token
 * emitido depois do marco vale_a_partir e uma sessão aceita pelo vínculo.
 * - Com `academiaId` (aceite): só o vínculo dessa academia. Outro vínculo
 *   pode, de propósito, não valer nesta sessão (aceito em outra sessão mais
 *   nova), e renovar não muda isso.
 * - Sem `academiaId` (senha): todos os vínculos de equipe, porque a prova
 *   derruba as outras sessões e move o marco de todos para esta.
 */
async function vinculosValendo(academiaId?: string): Promise<boolean> {
  if (!supabase) return false;
  const { data: sessao } = await supabase.auth.getSession();
  const usuarioId = sessao?.session?.user.id;
  if (!usuarioId) return false;
  const { data, error } = await supabase
    .from("membros_academia")
    .select("academia_id, papel, academias(id)")
    .eq("user_id", usuarioId)
    .eq("ativo", true);
  if (error || !data) return false;
  const daEquipe = data.filter((v) => PAPEIS_DA_EQUIPE.includes(v.papel));
  if (academiaId) {
    // A própria linha o login sempre lê: sem vínculo ativo de equipe nesta
    // academia, a equipe desativou ou removeu o vínculo depois do aceite.
    // Não há o que esperar, e a renovação termina (o painel relê as outras).
    const alvo = daEquipe.find((v) => v.academia_id === academiaId);
    return !alvo || !!alvo.academias;
  }
  return daEquipe.every((v) => v.academias);
}

/**
 * Renova o token até os vínculos valerem. A prova de senha e o aceite movem o
 * marco do vínculo (vale_a_partir) para o segundo inteiro seguinte, e um
 * token emitido ainda no mesmo segundo não serve: o refresh sem erro não
 * basta, a confirmação vem do banco. Até 4 tentativas, com 1 segundo entre
 * elas. A tela pode chamar de novo sem repetir a senha nem o aceite.
 */
// Senha gravada nesta sessão com a renovação ainda por fazer, guardada no
// navegador (sobrevive à recarga): a carga do painel só abre depois de uma
// renovação que dê certo, mesmo sem vínculo aceito por convite (o banco não
// teria o que contar). Chave por sessão, com o horário no valor.
const PREFIXO_RENOVAR = "honorteam:renovar-depois-da-senha:";
function marcarRenovacao(sessaoId: string) {
  try {
    localStorage.setItem(PREFIXO_RENOVAR + sessaoId, String(Date.now()));
  } catch {
    /* sem armazenamento: o banco ainda pede a renovação dos vínculos */
  }
}
function esquecerRenovacao(sessaoId: string) {
  try {
    localStorage.removeItem(PREFIXO_RENOVAR + sessaoId);
  } catch {
    /* nada a apagar */
  }
}
function renovacaoPendente(sessaoId: string): boolean {
  try {
    // As de outras sessões, antigas, saem.
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const chave = localStorage.key(i);
      if (!chave?.startsWith(PREFIXO_RENOVAR) || chave === PREFIXO_RENOVAR + sessaoId) continue;
      if (antiga(Number(localStorage.getItem(chave)))) localStorage.removeItem(chave);
    }
    return localStorage.getItem(PREFIXO_RENOVAR + sessaoId) !== null;
  } catch {
    return false;
  }
}

/**
 * Presa à sessão em que começou: o refresh, a conferência do vínculo e a
 * limpeza da marca valem só para ela. Login trocado no meio (outra aba):
 * devolve false sem apagar marca nenhuma. Toda leitura fica dentro do prazo.
 */
export async function renovarSessao(academiaId?: string): Promise<boolean> {
  if (!supabase) return false;
  const inicio = await comPrazo(sessaoDoToken().catch(() => null), PRAZO_DA_TENTATIVA_MS, null);
  if (!inicio) return false;
  const daMesma = async () => (await sessaoDoToken().catch(() => null))?.sessaoId === inicio.sessaoId;
  for (let tentativa = 0; tentativa < TENTATIVAS_DE_RENOVAR; tentativa++) {
    if (tentativa > 0) await esperar(ESPERA_ENTRE_TENTATIVAS_MS);
    const fim = await comPrazo(
      (async (): Promise<"ok" | "falhou" | "trocou"> => {
        if (!(await daMesma())) return "trocou";
        if (!(await refreshComPrazo())) return "falhou";
        if (!(await daMesma())) return "trocou";
        if (!(await vinculosValendo(academiaId))) return "falhou";
        // A consulta saiu com o token desta sessão: o login não mudou até aqui.
        if (!(await daMesma())) return "trocou";
        esquecerRenovacao(inicio.sessaoId);
        return "ok";
      })().catch(() => "falhou" as const),
      PRAZO_DA_TENTATIVA_MS,
      "falhou",
    );
    if (fim === "ok") return true;
    if (fim === "trocou") return false;
  }
  return false;
}

/**
 * Na carga do painel: algum vínculo de equipe ativo deste login só não vale
 * para o token por ser de antes do marco? Acontece quando a renovação
 * depois de um aceite ou de uma senha não chegou (página recarregada, outra
 * aba, conexão caída). Quem decide é o banco (sessao_precisa_renovar), sem
 * marca no navegador: renova e pergunta de novo, até 2 renovações com 1
 * segundo entre elas. Um vínculo que esta sessão não pode ativar (aceito
 * numa sessão mais nova, prova de senha invalidada) o banco não conta.
 * true: nada falta (o painel abre). false: o banco ainda pede renovação, ou
 * não respondeu (sem conexão), e o painel pede para atualizar a sessão
 * antes de abrir. Sem sessão: true (o painel mostra o login).
 */
const PRAZO_DA_VERIFICACAO_MS = 10_000;
// Limite da renovação pedida pela carga do painel, além do prazo no
// transporte (o auth-js repete pedidos que caem por rede): vencido, conta
// como falha, e o painel oferece "Atualizar a sessão".
const PRAZO_DO_REFRESH_MS = 45_000;

// Limite de cada tentativa inteira de renovarSessao (refresh, leitura da
// sessão e conferência do vínculo): vencido, a tentativa falha e a marca de
// renovação fica para a próxima carga.
const PRAZO_DA_TENTATIVA_MS = 60_000;

function comPrazo<T>(p: Promise<T>, ms: number, seVencer: T): Promise<T> {
  let relogio: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    p,
    new Promise<T>((ok) => {
      relogio = setTimeout(() => ok(seVencer), ms);
    }),
  ]).finally(() => clearTimeout(relogio));
}

async function refreshComPrazo(): Promise<boolean> {
  if (!supabase) return false;
  let relogio: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    Promise.resolve(supabase.auth.refreshSession()).then(
      (r) => !r.error,
      () => false,
    ),
    new Promise<boolean>((ok) => {
      relogio = setTimeout(() => ok(false), PRAZO_DO_REFRESH_MS);
    }),
  ]).finally(() => clearTimeout(relogio));
}

export async function renovarSeFaltar(): Promise<boolean> {
  if (!supabase) return true;
  // Sem sessão não há o que renovar: a carga segue para o login. Uma leitura
  // que falha não é "sem sessão" nem "nada a renovar": o painel pede para
  // atualizar (a marca de renovação pode estar lá).
  let token: string | undefined;
  try {
    const { data: sessao, error: erroSessao } = await supabase.auth.getSession();
    if (erroSessao) return false;
    if (!sessao?.session) return true;
    token = sessao.session.access_token;
  } catch {
    return false;
  }
  // Senha gravada nesta sessão sem a renovação confirmada: renova antes de
  // tudo (até 2 vezes); sem conseguir, o painel pede para atualizar. O id
  // vem do mesmo token lido acima (sem uma segunda leitura que possa falhar).
  const claims = token ? claimsDoToken(token) : null;
  if (typeof claims?.session_id !== "string") return false;
  const atual = { sessaoId: claims.session_id };
  if (renovacaoPendente(atual.sessaoId)) {
    let renovou = false;
    for (let tentativa = 0; tentativa < 2 && !renovou; tentativa++) {
      if (tentativa > 0) await esperar(ESPERA_ENTRE_TENTATIVAS_MS);
      renovou = await refreshComPrazo();
    }
    if (!renovou) return false;
    esquecerRenovacao(atual.sessaoId);
  }
  for (let tentativa = 0; tentativa < 3; tentativa++) {
    if (tentativa > 0) await esperar(ESPERA_ENTRE_TENTATIVAS_MS);
    try {
      // Com prazo: uma chamada pendurada conta como sem resposta (a carga
      // termina em "Atualizar a sessão" em vez de ficar presa).
      const prazo = new AbortController();
      let relogio: ReturnType<typeof setTimeout> | undefined;
      const consulta = supabase.rpc("sessao_precisa_renovar");
      const comSinal = typeof consulta.abortSignal === "function" ? consulta.abortSignal(prazo.signal) : consulta;
      const { data, error } = await Promise.race([
        Promise.resolve(comSinal).then(
          (r) => ({ data: r.data as unknown, error: r.error as unknown }),
          (e: unknown) => ({ data: null as unknown, error: e }),
        ),
        new Promise<{ data: unknown; error: unknown }>((ok) => {
          relogio = setTimeout(() => {
            prazo.abort();
            ok({ data: null, error: new Error("prazo") });
          }, PRAZO_DA_VERIFICACAO_MS);
        }),
      ]).finally(() => clearTimeout(relogio));
      // Sem resposta (inclusive banco sem a função): não abre o painel sem
      // saber. A ordem de publicação (AGENTS.md) põe a migration antes do front.
      if (error) continue;
      if (data !== true) return true;
      if (tentativa < 2) await refreshComPrazo();
    } catch {
      /* tenta de novo */
    }
  }
  return false;
}

// Aceite enviado nesta aba e ainda sem desfecho, guardado no sessionStorage:
// sobrevive à recarga, mas cada aba tem o seu, então uma aba nunca apaga o
// aceite de outra. Chave por sessão e convite, com a academia no valor.
// Gravado antes da RPC; sai com a resposta definitiva (sucesso, recusa, ou
// meu_convite_aceito depois de convite_invalido/ja_membro).
const PREFIXO_ACEITE_NA_ABA = "honorteam:aceite-na-aba:";
const chaveDoAceite = (sessaoId: string, conviteId: string) => `${PREFIXO_ACEITE_NA_ABA}${sessaoId}:${conviteId}`;

// Papel mostrado ao aceitar, por convite: as repetições (resposta perdida,
// recarga) conferem o mesmo papel no servidor. Na memória para a página
// aberta e na marca da aba para depois de recarregar.
const papelDoAceite = new Map<string, string>();

/** Grava a marca; false se o navegador recusou (sem armazenamento, cota cheia). */
function marcarAceite(sessaoId: string, conviteId: string, academiaId: string, papel: string): boolean {
  try {
    sessionStorage.setItem(chaveDoAceite(sessaoId, conviteId), JSON.stringify({ academiaId, papel }));
    return true;
  } catch {
    return false;
  }
}

/** Valor da marca: `{academiaId, papel}`; uma marca antiga guardava só a academia. */
function lerMarca(valor: string | null): { academiaId: string; papel?: string } | null {
  if (!valor) return null;
  try {
    const v = JSON.parse(valor) as { academiaId?: unknown; papel?: unknown };
    if (typeof v?.academiaId === "string") {
      return { academiaId: v.academiaId, ...(typeof v.papel === "string" ? { papel: v.papel } : {}) };
    }
  } catch {
    /* marca antiga */
  }
  return { academiaId: valor };
}

/** O aceite deste convite, enviado na sessão `sessaoId`, teve desfecho. */
export function esquecerAceite(conviteId: string, sessaoId: string | undefined) {
  if (!sessaoId) return;
  try {
    sessionStorage.removeItem(chaveDoAceite(sessaoId, conviteId));
  } catch {
    /* nada guardado */
  }
}

/**
 * Um aceite desta aba, nesta sessão, ficou sem desfecho (a página recarregou
 * com ele a caminho, ou a resposta se perdeu)? Repetir o aceite decide
 * (retomarAceite): a repetição espera a tentativa em andamento. Marcas de
 * outra sessão desta aba são de uma sessão que já saiu e são esquecidas.
 */
export async function aceiteNaAba(): Promise<{ conviteId: string; academiaId: string; papel?: string } | null> {
  let chaves: string[];
  try {
    chaves = Object.keys(sessionStorage).filter((k) => k.startsWith(PREFIXO_ACEITE_NA_ABA));
  } catch {
    return null;
  }
  if (!chaves.length) return null;
  // Com marcas guardadas, uma leitura da sessão que falha não é "nada
  // pendente": a falha sobe, e a tela fica no erro (com tentar de novo) em
  // vez de liberar a recusa de um aceite que ainda pode ser repetido.
  const sessaoId = await idDaSessao();
  for (const k of chaves) {
    const [sessao, conviteId] = k.slice(PREFIXO_ACEITE_NA_ABA.length).split(":");
    const marca = lerMarca(sessionStorage.getItem(k));
    if (sessao === sessaoId && conviteId && marca) {
      if (marca.papel) papelDoAceite.set(conviteId, marca.papel);
      return { conviteId, ...marca };
    }
    if (sessao !== sessaoId) sessionStorage.removeItem(k);
  }
  return null;
}

// Resposta perdida (falha sem hint: rede, ou erro sem corpo): a gravação pode
// ter acontecido no servidor. Estas conferências dizem se aconteceu, para a
// tela não tratar como "nada mudou" um aceite ou uma senha já gravados.
// Conferência que falha (sem conexão) deixa a gravação incerta: a tela não
// a dá por feita nem por não feita, e confere de novo antes de seguir.

/**
 * Este convite (pelo id) foi aceito por este login? O vínculo não serve de
 * prova: um vínculo reativado pela equipe tem os mesmos campos de um aceite.
 * Só vale depois de uma resposta definitiva do aceite (ver retomarAceite na
 * tela): antes, a tentativa pode ainda estar a caminho do banco.
 */
export async function meuConviteAceito(conviteId: string): Promise<boolean> {
  if (!supabase) return false;
  const { data, error } = await supabase.rpc("meu_convite_aceito", { p_convite_id: conviteId });
  if (error) throw error;
  return data === true;
}

function claimsDoToken(token: string): Record<string, unknown> | null {
  try {
    const base64 = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "=")));
  } catch {
    return null;
  }
}

/** Mensagem de quando o login mudou em outra aba no meio de uma ação. */
export const MSG_LOGIN_TROCADO = "O login mudou em outra aba. Continue com o login atual para ver os convites dele.";

/** O session_id do token atual (a sessão que a concluir-senha trava). */
export async function idDaSessao(): Promise<string | null> {
  return (await sessaoDoToken())?.sessaoId ?? null;
}

/**
 * Avisa quando a sessão deste navegador deixa de ser `esperada` (saída, ou
 * entrada com outro login em qualquer aba: o Auth sincroniza as abas). A
 * renovação do token mantém o session_id e não conta. Devolve a função que
 * para de observar.
 */
export function observarTrocaDeSessao(esperada: string, aoTrocar: () => void): () => void {
  if (!supabase) return () => {};
  const { data } = supabase.auth.onAuthStateChange((_evento, sessao) => {
    const claims = sessao ? claimsDoToken(sessao.access_token) : null;
    if (claims?.session_id !== esperada) aoTrocar();
  });
  return () => data.subscription.unsubscribe();
}

/** O token atual e o session_id dele, lidos juntos (o mesmo token). */
async function sessaoDoToken(): Promise<{ token: string; sessaoId: string } | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  const token = data.session?.access_token;
  const claims = token ? claimsDoToken(token) : null;
  return token && typeof claims?.session_id === "string" ? { token, sessaoId: claims.session_id } : null;
}

// Senha enviada sem resposta definitiva, guardada no navegador para
// sobreviver à recarga da página: a tentativa pode ainda chegar ao banco, e
// outra senha na mesma sessão poderia ser sobrescrita por ela. Gravada antes
// do envio; sai com a resposta definitiva (recusa com código ou sucesso) ou
// com uma prova da sessão encontrada. Cada envio tem a própria chave
// (honorteam:senha:<sessão>:<operação>, valor = horário em ms): abas da
// mesma sessão não apagam nem sobrescrevem a marca uma da outra. Marca de
// outra sessão só sai depois de 24 horas: nenhuma tentativa fica tanto
// tempo em trânsito. É a única marca no navegador: a renovação que falta
// depois de uma gravação o painel descobre pelo banco (renovarSeFaltar).
const PREFIXO_SENHA = "honorteam:senha:";
const VIDA_DA_MARCA_MS = 24 * 60 * 60 * 1000;
const antiga = (em: number) => !(Date.now() - em < VIDA_DA_MARCA_MS);
const chaveDaSenha = (sessaoId: string, operacao: string) => `${PREFIXO_SENHA}${sessaoId}:${operacao}`;

type MarcaDaSenha = { sessaoId: string; operacao: string; em: number };

/** As marcas guardadas (relidas a cada chamada: outra aba pode ter mudado). */
function marcasDaSenha(): MarcaDaSenha[] {
  try {
    const marcas: MarcaDaSenha[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k?.startsWith(PREFIXO_SENHA)) continue;
      const [sessaoId, operacao] = k.slice(PREFIXO_SENHA.length).split(":");
      // Chave fora do formato: horário 0, sai como antiga.
      marcas.push({ sessaoId: sessaoId ?? "", operacao: operacao ?? "", em: Number(localStorage.getItem(k)) || 0 });
    }
    return marcas;
  } catch {
    return [];
  }
}

/** Grava a marca da senha; false se o navegador recusou (sem armazenamento, cota cheia). */
function marcar(sessaoId: string, operacao: string): boolean {
  try {
    localStorage.setItem(chaveDaSenha(sessaoId, operacao), String(Date.now()));
    return true;
  } catch {
    return false;
  }
}

function esquecerMarca(sessaoId: string, operacao: string) {
  try {
    localStorage.removeItem(chaveDaSenha(sessaoId, operacao));
  } catch {
    /* nada guardado */
  }
}

/** Remove as marcas de outras sessões já antigas. */
function limparMarcasAntigas(sessaoAtual: string | null) {
  for (const m of marcasDaSenha()) {
    if (m.sessaoId !== sessaoAtual && antiga(m.em)) esquecerMarca(m.sessaoId, m.operacao);
  }
}

/**
 * Uma senha desta sessão ficou sem resposta (em outra montagem da tela, em
 * outra aba ou antes de recarregar a página)? "incerta": a prova não
 * apareceu (ou não deu para conferir), e a sessão não pode gravar outra;
 * null: nada pendente (sem marca, ou a prova apareceu e as marcas saíram).
 */
export async function senhaSemResposta(): Promise<"incerta" | null> {
  return (await pendenciaDaSenha()) ? "incerta" : null;
}

/**
 * Como `senhaSemResposta`, com a sessão em que a pendência foi achada (a
 * mesma leitura que decidiu, sem reler): o link novo e a saída global vão
 * presos a ela. `sessaoId` null: não deu para ler a sessão.
 */
export async function pendenciaDaSenha(): Promise<{ sessaoId: string | null } | null> {
  if (!marcasDaSenha().length) return null;
  const sessaoId = await idDaSessao().catch(() => undefined);
  if (sessaoId === undefined) {
    // Sem saber a sessão: qualquer marca recente segura a tela.
    return marcasDaSenha().some((m) => !antiga(m.em)) ? { sessaoId: null } : null;
  }
  // Só as marcas desta sessão decidem; as de outras sessões não são apagadas
  // aqui (outra aba pode ter acabado de gravar a dela), a não ser as antigas.
  limparMarcasAntigas(sessaoId);
  if (!sessaoId || !marcasDaSenha().some((m) => m.sessaoId === sessaoId)) return null;
  return (await senhaResolvida(sessaoId).catch(() => false)) ? null : { sessaoId };
}

/**
 * Há uma prova de senha da sessão do token atual valendo? Com ela, o banco
 * recusa qualquer outra operação da sessão (senha_ja_definida): todas as
 * tentativas da sessão terminaram, e as marcas dela saem. Não depende das
 * marcas (navegador sem armazenamento). `sessaoEsperada`: a prova só conta
 * se for dessa sessão (o login pode ter mudado em outra aba).
 */
export async function senhaResolvida(sessaoEsperada?: string): Promise<boolean> {
  const prova = await provaDaSessao();
  if (!prova || (sessaoEsperada && prova.sessaoId !== sessaoEsperada)) return false;
  marcarRenovacao(prova.sessaoId);
  for (const m of marcasDaSenha()) if (m.sessaoId === prova.sessaoId) esquecerMarca(m.sessaoId, m.operacao);
  return true;
}

/**
 * A prova de senha da sessão do token atual, conferida pelo banco
 * (minha_prova_de_senha): é desta sessão, a senha atual é a comprovada (uma
 * troca fora do fluxo a invalida sem limpar o app_metadata) e a marca
 * definir_senha saiu. Devolve a sessão do token que o banco leu (a da
 * prova) e a operação que a gravou (null se gravada sem operação), ou null
 * sem prova valendo.
 */
async function provaDaSessao(): Promise<{ sessaoId: string; operacao: string | null } | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.rpc("minha_prova_de_senha");
  if (error) throw error;
  const prova = data?.[0];
  return prova?.valida && prova.sessao ? { sessaoId: prova.sessao, operacao: prova.operacao ?? null } : null;
}

/**
 * Depois de uma resposta perdida: o envio desta operação gravou a senha?
 * "desta": a prova é desta operação (a senha digitada vale); "outra": a
 * prova é de outra operação da mesma sessão (outra aba gravou a senha dela,
 * e o banco recusa esta enquanto aquela prova valer); "trocada": o token
 * atual é de outra sessão (o login mudou em outra aba), e a prova dele não
 * diz nada sobre este envio; null: sem prova, a
 * tentativa pode ainda chegar. Com a prova, a marca desta operação sai.
 */
export async function senhaGravada(
  operacao: string,
  sessaoId?: string,
): Promise<"desta" | "outra" | "trocada" | null> {
  if (sessaoId && (await idDaSessao()) !== sessaoId) return "trocada";
  const prova = await provaDaSessao();
  if (!prova) return null;
  if (sessaoId && prova.sessaoId !== sessaoId) return "trocada";
  // Com a prova, a senha desta sessão está gravada: falta renovar.
  marcarRenovacao(prova.sessaoId);
  esquecerMarca(prova.sessaoId, operacao);
  return prova.operacao === operacao ? "desta" : "outra";
}

// Recusas da concluir-senha antes da gravação ou com a transação desfeita.
const RECUSAS_DA_SENHA = [
  "dados_invalidos",
  "senha_repetida",
  "senha_ja_definida",
  "senha_nao_verificavel",
  "mfa_necessario",
  "limite_tentativas",
  "sem_sessao",
  "convite_exige_link",
  "convite_invalido",
  "metodo_invalido",
];

/**
 * O aceite deste convite está gravado (resposta ou meu_convite_aceito): a
 * sessão é renovada até o vínculo valer. Se a renovação não chegar, a
 * próxima carga do painel descobre pelo banco (renovarSeFaltar).
 */
export async function confirmarAceite(academiaId: string): Promise<Resultado> {
  return { sucesso: true, sessaoRenovada: await renovarSessao(academiaId).catch(() => false) };
}

/** `fatores`: a lista lida agora, quando a escolha falta ou não vale mais (a tela atualiza as opções). */
export type ResultadoDoFator = { sucesso: true } | { sucesso: false; mensagem: string; fatores?: FatorDoApp[] };
export type FatorDoApp = { id: string; nome: string };

/** Apps autenticadores (TOTP) verificados da conta, na ordem do Auth. */
export async function listarFatoresDoApp(): Promise<FatorDoApp[]> {
  if (!supabase) return [];
  const { data, error } = await supabase.auth.mfa.listFactors();
  if (error) throw error;
  return data.totp
    .filter((f) => f.status === "verified")
    .map((f, i) => ({ id: f.id, nome: f.friendly_name?.trim() || `App autenticador ${i + 1}` }));
}

/**
 * Segundo fator (TOTP) da conta, para a concluir-senha, que exige aal2 em
 * conta com fator verificado (mfa_necessario). Verifica na sessão que abriu
 * a tela; com o login trocado em outra aba, nada é verificado. A sessão segue
 * a mesma (o token novo sai com aal2).
 */
export async function verificarSegundoFator(
  codigo: string,
  sessaoDaTela?: string,
  fatorId?: string,
): Promise<ResultadoDoFator> {
  const naoDeu = "Não foi possível verificar o código. Verifique a conexão e tente de novo.";
  if (!supabase) return { sucesso: false, mensagem: naoDeu };
  const atual = await sessaoDoToken().catch(() => null);
  if (!atual) return { sucesso: false, mensagem: MENSAGEM_DO_HINT.sem_sessao };
  if (sessaoDaTela && atual.sessaoId !== sessaoDaTela) return { sucesso: false, mensagem: MSG_LOGIN_TROCADO };
  const fatores = await listarFatoresDoApp().catch(() => null);
  if (!fatores) return { sucesso: false, mensagem: naoDeu };
  if (fatores.length === 0) {
    return { sucesso: false, mensagem: "Nenhum app autenticador verificado nesta conta. Fale com o suporte." };
  }
  // Mais de um app: vale o que a pessoa escolheu (o código é de um só).
  const fator = fatorId ? fatores.find((f) => f.id === fatorId) : fatores.length === 1 ? fatores[0] : undefined;
  if (!fator) return { sucesso: false, mensagem: "Escolha o app autenticador que gerou o código.", fatores };
  const { error: erro } = await supabase.auth.mfa.challengeAndVerify({ factorId: fator.id, code: codigo });
  if (erro) {
    return {
      sucesso: false,
      mensagem:
        (erro as { code?: string }).code === "mfa_verification_failed"
          ? "Código inválido ou vencido. Confira o app e digite o código atual."
          : naoDeu,
    };
  }
  return { sucesso: true };
}

/**
 * `sessaoDaTela`: a sessão que abriu o formulário. Se o login mudou em outra
 * aba, nada é enviado (sessao_trocada): a senha digitada era para a conta da
 * tela. O envio vai com o token lido junto com o session_id, e não com o que
 * o cliente tiver na hora.
 */
export async function definirSenha(senha: string, sessaoDaTela?: string): Promise<Resultado> {
  if (!supabase) return falha(null);
  const atual = await sessaoDoToken().catch(() => null);
  if (!atual) return falha("sem_sessao");
  if (sessaoDaTela && atual.sessaoId !== sessaoDaTela) return falha("sessao_trocada");
  const sessaoId = atual.sessaoId;
  // Marca antes do envio: se a resposta se perder (ou a página recarregar
  // no meio), a sessão segue sem gravar outra senha.
  // A operação deste envio vai com a senha e fica na prova: depois de uma
  // resposta perdida, só a prova desta operação dá a senha por gravada.
  const operacao = crypto.randomUUID();
  // Sem a marca gravada, uma recarga com a senha a caminho liberaria outra
  // senha na mesma sessão: a senha também não sai.
  if (!marcar(sessaoId, operacao)) return falha("sem_armazenamento");
  try {
    const { error } = await supabase.functions.invoke("concluir-senha", {
      body: { senha, operacao },
      headers: { Authorization: `Bearer ${atual.token}` },
    });
    if (error) {
      const hint = await hintDaFuncao(error);
      // Só uma recusa que garante que nada foi gravado encerra a tentativa.
      // erro_interno (a função pode ter perdido a resposta do banco depois
      // da gravação) e código desconhecido contam como resposta perdida.
      if (hint && RECUSAS_DA_SENHA.includes(hint)) {
        // Só a marca desta tentativa (a sessão capturada antes do envio).
        esquecerMarca(sessaoId, operacao);
        return falha(hint);
      }
      return { ...falha(null), operacao, sessaoId };
    }
  } catch {
    return { ...falha(null), operacao, sessaoId };
  }
  // Gravada: a tentativa terminou. Falta renovar (aqui, ou na próxima carga,
  // que exige a renovação antes de abrir).
  marcarRenovacao(sessaoId);
  esquecerMarca(sessaoId, operacao);
  // A senha já está gravada: uma falha na renovação não a desfaz.
  return { sucesso: true, sessaoRenovada: await renovarSessao() };
}

/** Aviso da tela de login depois de pedir o link novo e sair. */
export const avisoDoLinkNovo = (email: string) =>
  `Enviamos um link novo para ${email}. Abra o e-mail para criar a senha e aceitar o convite.`;

/**
 * Link novo para /painel/convites, para quem precisa sair da sessão da senha
 * incerta: o link do convite é de uso único. Não cria conta.
 */
type ResultadoDoLink = { sucesso: true; email: string } | { sucesso: false; mensagem: string };
const MSG_LINK = "Não foi possível enviar o link. Verifique a conexão e tente de novo.";

export async function enviarLinkNovo(sessaoEsperada?: string): Promise<ResultadoDoLink> {
  const da = await emailDaSessao(sessaoEsperada);
  return da.sucesso ? enviarLinkPara(da.email) : da;
}

/**
 * O e-mail da sessão da tentativa (lido antes da saída global, para o link
 * ir depois dela). Login trocado em outra aba: MSG_LOGIN_TROCADO.
 */
export async function emailDaSessao(sessaoEsperada?: string): Promise<ResultadoDoLink> {
  if (!supabase) return { sucesso: false, mensagem: MSG_LINK };
  try {
    const { data } = await supabase.auth.getSession();
    const email = data.session?.user.email;
    if (!email) return { sucesso: false, mensagem: MSG_LINK };
    // O link vai para o e-mail da sessão da tentativa, não de outro login.
    if (sessaoEsperada && claimsDoToken(data.session!.access_token)?.session_id !== sessaoEsperada) {
      return { sucesso: false, mensagem: MSG_LOGIN_TROCADO };
    }
    return { sucesso: true, email };
  } catch {
    return { sucesso: false, mensagem: MSG_LINK };
  }
}

/**
 * Manda o link para o e-mail, sem precisar de sessão. Na senha incerta, vai
 * só depois da saída global: com a sessão da tentativa revogada, a gravação
 * atrasada já terminou ou é recusada, e não apaga o token deste link.
 */
export async function enviarLinkPara(email: string): Promise<ResultadoDoLink> {
  const MSG = MSG_LINK;
  if (!supabase) return { sucesso: false, mensagem: MSG };
  try {
    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: { shouldCreateUser: false, emailRedirectTo: `${window.location.origin}/painel/convites` },
    });
    if (!error) return { sucesso: true, email };
    if (error.status === 429) {
      return { sucesso: false, mensagem: "Muitos pedidos seguidos. Espere um minuto e peça o link de novo." };
    }
    return { sucesso: false, mensagem: MSG };
  } catch {
    return { sucesso: false, mensagem: MSG };
  }
}

/**
 * Pedido de link de acesso sem sessão (login do painel, convites sem
 * sessão). Não cria conta, e a resposta não diz se o e-mail tem conta: a
 * recusa do Auth para um endereço sem conta (código `otp_disabled`: sem
 * conta e sem criar) conta como enviado. O resto (limite, tempo esgotado, conexão, erro do servidor)
 * aparece como falha, para a pessoa tentar de novo.
 */
export async function pedirLinkDeAcesso(email: string): Promise<{ sucesso: true } | { sucesso: false; mensagem: string }> {
  if (!supabase) return { sucesso: false, mensagem: MSG_LINK };
  try {
    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: { shouldCreateUser: false, emailRedirectTo: `${window.location.origin}/painel/convites` },
    });
    if (!error) return { sucesso: true };
    if (error.status === 429) {
      return { sucesso: false, mensagem: "Muitos pedidos seguidos. Espere um minuto e peça o link de novo." };
    }
    return (error as { code?: string }).code === "otp_disabled" ? { sucesso: true } : { sucesso: false, mensagem: MSG_LINK };
  } catch {
    return { sucesso: false, mensagem: MSG_LINK };
  }
}

const MSG_SESSAO_ILEGIVEL = "Não foi possível conferir a sua sessão, e o aceite não foi enviado. Verifique a conexão e tente de novo.";

/** Recusas do aceite que não dizem se um aceite anterior deste convite gravou. */
export const RECUSAS_QUE_PEDEM_CONFERENCIA = ["convite_invalido", "ja_membro"];

/**
 * Aceite conferido pelo papel mostrado (`convite_mudou` se outro dono o
 * reenviou com outro papel). Sem `papel` (repetição), vale o da primeira
 * tentativa deste convite; sem nenhum, não repete às cegas: `convite_mudou`,
 * e a pessoa confere a lista e aceita de novo.
 */
export async function aceitarConvite(conviteId: string, academiaId: string, papel?: string): Promise<Resultado> {
  if (!supabase) return falha(null);
  const papelVisto = papel ?? papelDoAceite.get(conviteId);
  if (!papelVisto) return falha("convite_mudou");
  papelDoAceite.set(conviteId, papelVisto);
  // Marca na aba antes do envio: se a página recarregar com o aceite a
  // caminho (ou a resposta se perder), a próxima carga repete o aceite. Sem
  // saber a sessão não há marca, então o aceite nem sai: nada foi enviado, e
  // a recusa nunca fica liberada com um aceite a caminho.
  let sessaoId: string | null;
  try {
    sessaoId = await idDaSessao();
  } catch {
    return { sucesso: false, mensagem: MSG_SESSAO_ILEGIVEL, hint: "sessao_ilegivel" };
  }
  if (!sessaoId) return falha("sem_sessao");
  // Sem a marca gravada, uma recarga com o aceite a caminho não o acharia (e
  // a recusa ficaria liberada): o aceite também não sai.
  if (!marcarAceite(sessaoId, conviteId, academiaId, papelVisto)) {
    return falha("sem_armazenamento");
  }
  try {
    const { error } = await supabase.rpc("aceitar_convite", { p_convite_id: conviteId, p_papel_esperado: papelVisto });
    if (error) {
      const hint = hintDoPostgrest(error);
      // Recusa do banco: a transação foi desfeita. convite_invalido e
      // ja_membro podem vir de um aceite anterior já gravado (resposta
      // perdida): a marca fica até meu_convite_aceito decidir
      // (decidirRecusaDoAceite, na tela), com a sessão da tentativa.
      if (hint && !RECUSAS_QUE_PEDEM_CONFERENCIA.includes(hint)) esquecerAceite(conviteId, sessaoId);
      return { ...falha(hint), sessaoId };
    }
  } catch {
    return { ...falha(null), sessaoId };
  }
  return aceiteGravado(conviteId, academiaId, sessaoId);
}

/**
 * Aceite gravado (resposta normal, ou confirmado por meu_convite_aceito depois
 * de uma resposta perdida): a mesma transição. O convite já foi consumido e
 * uma falha na renovação não o desfaz. A marca de renovação da sessão da
 * tentativa (a mesma da senha) vai antes de tirar a do aceite: se a página
 * recarregar antes de renovar, a carga do painel renova primeiro.
 */
export async function aceiteGravado(conviteId: string, academiaId: string, sessaoId?: string): Promise<Resultado> {
  if (sessaoId) marcarRenovacao(sessaoId);
  esquecerAceite(conviteId, sessaoId);
  return confirmarAceite(academiaId);
}

/** Recusa o convite visto: `convite_mudou` se ele foi reenviado com outro papel. */
export async function recusarConvite(conviteId: string, papel: string): Promise<Resultado> {
  if (!supabase) return falha(null);
  try {
    const { error } = await supabase.rpc("recusar_convite", { p_convite_id: conviteId, p_papel_esperado: papel });
    if (error) return falha(hintDoPostgrest(error));
  } catch {
    return falha(null);
  }
  return { sucesso: true, sessaoRenovada: true };
}
