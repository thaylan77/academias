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
  | { sessao: true; definirSenha: boolean };

/**
 * Há sessão neste navegador? E a conta está marcada para definir senha?
 * Sessão que o Auth recusa (revogada, vencida) conta como sem sessão: a
 * tela pede o link de novo. Falha de rede ou do servidor é erro.
 */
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
  return { sessao: true, definirSenha: auth.user.app_metadata?.definir_senha === true };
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
  | { sucesso: false; mensagem: string; hint: string | null; sessaoId?: string };

const MSG_FALHA = "Não foi possível concluir. Verifique a conexão e tente de novo.";

const MENSAGEM_DO_HINT: Record<string, string> = {
  // senha (concluir-senha)
  dados_invalidos: "A senha precisa de pelo menos 8 caracteres e não pode ser longa demais.",
  senha_repetida: "Essa já é a sua senha atual. Escolha outra.",
  senha_nao_verificavel: "Não foi possível conferir a senha atual da conta. Use \"Esqueci a senha\" no login.",
  mfa_necessario: "Sua conta usa verificação em duas etapas. Conclua a verificação antes de definir a senha.",
  limite_tentativas: "Muitas tentativas. Espere 15 minutos e tente de novo.",
  sem_sessao: "Sua sessão terminou. Abra de novo o link do e-mail do convite.",
  // aceite e recusa
  convite_invalido: "Este convite não vale mais. Peça um novo à academia.",
  ja_membro: "Você já faz parte da equipe desta academia.",
  academia_suspensa: "A assinatura desta academia está suspensa. Fale com a academia.",
  email_nao_confirmado: "Seu e-mail ainda não foi confirmado. Abra o link do e-mail do convite.",
  senha_pendente: "Crie sua senha antes de aceitar.",
  convite_exige_link: "Para aceitar, entre pelo link que chegou no seu e-mail. O login com senha não serve aqui.",
};

function falha(hint: string | null): Extract<Resultado, { sucesso: false }> {
  return { sucesso: false, mensagem: (hint && MENSAGEM_DO_HINT[hint]) || MSG_FALHA, hint };
}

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
export async function renovarSessao(academiaId?: string): Promise<boolean> {
  if (!supabase) return false;
  for (let tentativa = 0; tentativa < TENTATIVAS_DE_RENOVAR; tentativa++) {
    if (tentativa > 0) await esperar(ESPERA_ENTRE_TENTATIVAS_MS);
    try {
      const { error } = await supabase.auth.refreshSession();
      if (!error && (await vinculosValendo(academiaId))) {
        // Sem academia (renovação da senha): todos os vínculos valem, e a
        // senha gravada não tem mais nada pendente.
        if (!academiaId) {
          const sessaoId = await idDaSessao().catch(() => null);
          if (sessaoId && lerMarca(sessaoId)?.renovar) esquecerMarca(sessaoId);
        }
        // O aceite que esperava a renovação: o vínculo dele já vale.
        esquecerAceitesRenovados(academiaId);
        return true;
      }
    } catch {
      /* tenta de novo */
    }
  }
  return false;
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

// Métodos de login que provam a posse do e-mail (os mesmos do aceite no banco).
const METODOS_DE_LINK = ["otp", "magiclink", "invite", "recovery", "email/signup", "email_change"];

function claimsDoToken(token: string): Record<string, unknown> | null {
  try {
    const base64 = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "=")));
  } catch {
    return null;
  }
}

/** O session_id do token atual (a sessão que a concluir-senha trava). */
async function idDaSessao(): Promise<string | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  const claims = data.session ? claimsDoToken(data.session.access_token) : null;
  return typeof claims?.session_id === "string" ? claims.session_id : null;
}

// Senha da sessão ainda pendente, guardada no navegador para sobreviver à
// recarga da página. Dois estados, sempre presos ao session_id:
// - "enviada": sem resposta definitiva. A tentativa pode ainda chegar ao
//   banco, e outra senha na mesma sessão poderia ser sobrescrita por ela.
//   Gravada antes do envio.
// - "renovar": gravada (resposta ou prova), mas o token ainda é de antes do
//   marco dos vínculos. Sai só quando renovarSessao confirma os vínculos.
// Uma recusa com código apaga a marca. Cada sessão tem a própria chave
// (honorteam:senha:<sessão>), e cada tentativa só lê, grava ou remove a da
// sessão que ela capturou: a resposta atrasada de uma sessão antiga não toca
// a marca de uma sessão nova (outra aba, entrada por um link novo).
const PREFIXO_SENHA = "honorteam:senha:";
const RENOVAR = "renovar";

// Marca de outra sessão só sai depois de VIDA_DA_MARCA_MS sem ser regravada:
// nenhuma tentativa fica tanto tempo em trânsito, e o token daquela sessão
// já foi renovado (dura 1 hora). Antes disso, a leitura de uma sessão nunca
// apaga a marca de outra (outra aba pode ter acabado de gravá-la).
const VIDA_DA_MARCA_MS = 24 * 60 * 60 * 1000;
const antiga = (em: number) => !(Date.now() - em < VIDA_DA_MARCA_MS);

type Marca = { sessaoId: string; renovar: boolean; em: number };

/** Valor "<enviada|renovar>:<ms>". Sem o horário, conta como antiga. */
function lerValorDaSenha(sessaoId: string, v: string | null): Marca | null {
  if (v === null) return null;
  const [estado, em] = v.split(":");
  return { sessaoId, renovar: estado === RENOVAR, em: Number(em) || 0 };
}

const chaveDaSenha = (sessaoId: string) => PREFIXO_SENHA + sessaoId;

function lerMarcas(): Marca[] {
  try {
    const marcas: Marca[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k?.startsWith(PREFIXO_SENHA) || k.length === PREFIXO_SENHA.length) continue;
      const m = lerValorDaSenha(k.slice(PREFIXO_SENHA.length), localStorage.getItem(k));
      if (m) marcas.push(m);
    }
    return marcas;
  } catch {
    return [];
  }
}

function lerMarca(sessaoId: string): Marca | null {
  try {
    return lerValorDaSenha(sessaoId, localStorage.getItem(chaveDaSenha(sessaoId)));
  } catch {
    return null;
  }
}

function marcar(sessaoId: string, renovar: boolean) {
  try {
    localStorage.setItem(chaveDaSenha(sessaoId), `${renovar ? RENOVAR : "enviada"}:${Date.now()}`);
  } catch {
    /* sem armazenamento: vale só a tela aberta */
  }
}

function esquecerMarca(sessaoId: string) {
  try {
    localStorage.removeItem(chaveDaSenha(sessaoId));
  } catch {
    /* nada guardado */
  }
}

/** Remove as marcas de outras sessões já antigas (relidas na hora de remover). */
function limparMarcasAntigas(sessaoAtual: string | null) {
  for (const m of lerMarcas()) {
    if (m.sessaoId === sessaoAtual) continue;
    const atual = lerMarca(m.sessaoId);
    if (atual && antiga(atual.em)) esquecerMarca(m.sessaoId);
  }
}

/**
 * Uma senha desta sessão ficou sem resposta (em outra montagem da tela ou
 * antes de recarregar a página)? "incerta": a prova não apareceu (ou não deu
 * para conferir), e a sessão não pode gravar outra; "gravada": a senha está
 * gravada e falta renovar a sessão; null: nada pendente nesta sessão.
 */
export async function senhaSemResposta(): Promise<"incerta" | "gravada" | null> {
  if (!lerMarcas().length) return null;
  const sessaoId = await idDaSessao().catch(() => undefined);
  if (sessaoId === undefined) {
    // Sem saber a sessão: qualquer marca recente segura a tela.
    const recentes = lerMarcas().filter((m) => !antiga(m.em));
    if (recentes.some((m) => !m.renovar)) return "incerta";
    return recentes.length ? "gravada" : null;
  }
  // Só a chave desta sessão decide. As de outras sessões não são apagadas
  // aqui (outra aba pode ter acabado de gravar a dela), a não ser as antigas.
  limparMarcasAntigas(sessaoId);
  const marca = sessaoId ? lerMarca(sessaoId) : null;
  if (!marca) return null;
  if (marca.renovar) return "gravada";
  const gravada = await senhaGravada().catch(() => null);
  return gravada ? "gravada" : "incerta";
}

/**
 * A prova de senha desta sessão chegou a ser gravada? Mesma conferência do
 * aceite no banco (menos o hash, que o front não lê): a prova é da sessão do
 * token atual, de depois do login pelo link, e a marca definir_senha saiu.
 * Só a marca ausente não basta: a tela também pede a senha quando falta a
 * prova numa conta sem a marca.
 */
export async function senhaGravada(): Promise<boolean> {
  if (!supabase) return false;
  const { data: sessao, error: erroSessao } = await supabase.auth.getSession();
  if (erroSessao) throw erroSessao;
  const claims = sessao.session ? claimsDoToken(sessao.session.access_token) : null;
  const sessaoId = typeof claims?.session_id === "string" ? claims.session_id : null;
  const amr = Array.isArray(claims?.amr) ? (claims.amr as { method?: unknown; timestamp?: unknown }[]) : [];
  const links = amr
    .filter((a) => typeof a.method === "string" && METODOS_DE_LINK.includes(a.method))
    .map((a) => Number(a.timestamp))
    .filter((t) => Number.isFinite(t));
  if (!sessaoId || links.length === 0) return false;
  const { data, error } = await supabase.auth.getUser();
  if (error) throw error;
  const app = data.user?.app_metadata ?? {};
  const gravada =
    app.definir_senha !== true &&
    app.senha_redefinida_sessao === sessaoId &&
    Number(app.senha_redefinida_em) >= Math.max(...links);
  // Com a prova, a tentativa sem resposta desta sessão já terminou; falta
  // renovar a sessão (a marca muda, não sai).
  const marca = lerMarca(sessaoId);
  if (gravada && marca && !marca.renovar) marcar(sessaoId, true);
  return gravada;
}

// Recusas da concluir-senha antes da gravação ou com a transação desfeita.
const RECUSAS_DA_SENHA = [
  "dados_invalidos",
  "senha_repetida",
  "senha_nao_verificavel",
  "mfa_necessario",
  "limite_tentativas",
  "sem_sessao",
  "convite_exige_link",
  "convite_invalido",
  "metodo_invalido",
];

// Aceite pendente da sessão, guardado no navegador para sobreviver à recarga:
// "enviado" (sem resposta definitiva; repetir o aceite decide) ou "renovar"
// (aceito, mas o token ainda é de antes do marco do vínculo). Sai com a
// recusa definitiva ou quando a renovação confirma o vínculo da academia.
// Uma marca por sessão e convite, cada uma na própria chave: abas da mesma
// sessão podem aceitar convites diferentes ao mesmo tempo, e ninguém
// regrava uma lista compartilhada. Cada operação lê, grava ou remove só a
// chave do próprio convite, sem espera entre a leitura e a escrita.
const PREFIXO_ACEITE = "honorteam:aceite:";
type MarcaAceite = { sessaoId: string; conviteId: string; academiaId: string; renovar: boolean; em?: number };

const chaveDoAceite = (sessaoId: string, conviteId: string) => `${PREFIXO_ACEITE}${sessaoId}:${conviteId}`;

function lerAceitePorChave(chave: string): MarcaAceite | null {
  try {
    const m = JSON.parse(localStorage.getItem(chave) ?? "null");
    if (typeof m?.sessaoId !== "string" || typeof m.conviteId !== "string" || typeof m.academiaId !== "string") {
      return null;
    }
    if (chave !== chaveDoAceite(m.sessaoId, m.conviteId)) return null;
    return {
      sessaoId: m.sessaoId,
      conviteId: m.conviteId,
      academiaId: m.academiaId,
      renovar: m.renovar === true,
      em: Number(m.em) || 0,
    };
  } catch {
    return null;
  }
}

function chavesDeAceite(): string[] {
  try {
    const chaves: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k?.startsWith(PREFIXO_ACEITE)) chaves.push(k);
    }
    return chaves;
  } catch {
    return [];
  }
}

function lerAceites(): MarcaAceite[] {
  return chavesDeAceite()
    .map(lerAceitePorChave)
    .filter((m): m is MarcaAceite => m !== null);
}

function removerChave(chave: string) {
  try {
    localStorage.removeItem(chave);
  } catch {
    /* nada guardado */
  }
}

/** Grava a marca deste convite nesta sessão; as outras chaves ficam como estão. */
function marcarAceite(m: MarcaAceite) {
  try {
    localStorage.setItem(chaveDoAceite(m.sessaoId, m.conviteId), JSON.stringify({ ...m, em: Date.now() }));
  } catch {
    /* sem armazenamento: vale só a tela aberta */
  }
}

/**
 * Remove a marca só se ela ainda está como foi lida (`renovar` igual):
 * leitura e remoção sem espera no meio, então outra aba não muda a chave
 * entre as duas.
 */
function removerSeIgual(m: MarcaAceite) {
  const chave = chaveDoAceite(m.sessaoId, m.conviteId);
  const atual = lerAceitePorChave(chave);
  if (atual && atual.renovar === m.renovar) removerChave(chave);
}

/** Tira as marcas de aceite já gravado que a renovação confirmou. */
function esquecerAceitesRenovados(academiaId?: string) {
  for (const m of lerAceites()) {
    if (m.renovar && (!academiaId || m.academiaId === academiaId)) removerSeIgual(m);
  }
}

/**
 * Um aceite desta sessão ficou pendente (outra montagem, outra aba, ou antes
 * de recarregar)? Primeiro os incertos, depois os que só falta renovar.
 * `incerto`: sem resposta definitiva, repetir o aceite decide
 * (retomarAceite); senão, aceito e só falta renovar. Marcas de outra sessão
 * são removidas (cada uma pela própria chave): o token de uma sessão nova já
 * é de depois do marco. Quem resolve uma pendência chama de novo, até não
 * sobrar nenhuma.
 */
export async function aceitePendente(): Promise<{ academiaId: string; conviteId: string; incerto: boolean } | null> {
  if (!chavesDeAceite().length) return null;
  const sessaoId = await idDaSessao().catch(() => undefined);
  // Lida depois da espera. Só as marcas desta sessão decidem; as de outras
  // sessões não são apagadas aqui (outra aba pode ter acabado de gravar a
  // dela), a não ser as antigas, relidas na hora de remover.
  let lista = lerAceites();
  if (sessaoId !== undefined) {
    for (const m of lista) {
      if (m.sessaoId === sessaoId) continue;
      const chave = chaveDoAceite(m.sessaoId, m.conviteId);
      const atual = lerAceitePorChave(chave);
      if (atual && antiga(atual.em ?? 0)) removerChave(chave);
    }
    lista = lista.filter((m) => m.sessaoId === sessaoId);
  } else {
    lista = lista.filter((m) => !antiga(m.em ?? 0));
  }
  const m = lista.find((a) => !a.renovar) ?? lista[0];
  if (!m) return null;
  return { academiaId: m.academiaId, conviteId: m.conviteId, incerto: !m.renovar };
}

/**
 * O aceite deste convite está gravado (resposta ou meu_convite_aceito): a
 * marca passa a "renovar" e a sessão é renovada até o vínculo valer.
 */
export async function confirmarAceite(conviteId: string, academiaId: string): Promise<Resultado> {
  const sessaoId = await idDaSessao().catch(() => null);
  if (sessaoId) marcarAceite({ sessaoId, conviteId, academiaId, renovar: true });
  return { sucesso: true, sessaoRenovada: await renovarSessao(academiaId).catch(() => false) };
}

export async function definirSenha(senha: string): Promise<Resultado> {
  if (!supabase) return falha(null);
  // Marca antes do envio: se a resposta se perder (ou a página recarregar
  // no meio), a sessão segue sem gravar outra senha.
  const sessaoId = await idDaSessao().catch(() => null);
  if (sessaoId) marcar(sessaoId, false);
  try {
    const { error } = await supabase.functions.invoke("concluir-senha", { body: { senha } });
    if (error) {
      const hint = await hintDaFuncao(error);
      // Só uma recusa que garante que nada foi gravado encerra a tentativa.
      // erro_interno (a função pode ter perdido a resposta do banco depois
      // da gravação) e código desconhecido contam como resposta perdida.
      if (hint && RECUSAS_DA_SENHA.includes(hint)) {
        // Só a marca desta tentativa (a sessão capturada antes do envio).
        if (sessaoId && lerMarca(sessaoId)?.renovar === false) esquecerMarca(sessaoId);
        return falha(hint);
      }
      return falha(null);
    }
  } catch {
    return falha(null);
  }
  // Gravada: falta renovar, e a marca segue até a renovação confirmar.
  if (sessaoId) marcar(sessaoId, true);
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
export async function enviarLinkNovo(): Promise<{ sucesso: true; email: string } | { sucesso: false; mensagem: string }> {
  const MSG = "Não foi possível enviar o link. Verifique a conexão e tente de novo.";
  if (!supabase) return { sucesso: false, mensagem: MSG };
  try {
    const { data } = await supabase.auth.getSession();
    const email = data.session?.user.email;
    if (!email) return { sucesso: false, mensagem: MSG };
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

/** Recusas do aceite que não dizem se um aceite anterior deste convite gravou. */
export const RECUSAS_QUE_PEDEM_CONFERENCIA = ["convite_invalido", "ja_membro"];

/**
 * O aceite deste convite, feito na sessão `sessaoId` e ainda sem resposta,
 * terminou sem gravar: esquece só a marca dessa sessão. A recusa atrasada de
 * uma sessão antiga não toca a marca da tentativa de uma sessão nova. Sem a
 * sessão da tentativa, não esquece nada.
 */
export function esquecerAceiteDe(conviteId: string, sessaoId: string | undefined) {
  if (!sessaoId) return;
  const m = lerAceitePorChave(chaveDoAceite(sessaoId, conviteId));
  if (m && !m.renovar) removerSeIgual(m);
}

export async function aceitarConvite(conviteId: string, academiaId: string): Promise<Resultado> {
  if (!supabase) return falha(null);
  // Marca antes do envio: se a resposta se perder (ou a página recarregar),
  // a próxima carga repete o aceite antes de abrir o painel.
  const sessaoId = await idDaSessao().catch(() => null);
  if (sessaoId) marcarAceite({ sessaoId, conviteId, academiaId, renovar: false });
  try {
    const { error } = await supabase.rpc("aceitar_convite", { p_convite_id: conviteId });
    if (error) {
      const hint = hintDoPostgrest(error);
      // Recusa do banco: a transação foi desfeita. convite_invalido e
      // ja_membro podem vir de um aceite anterior já gravado (resposta
      // perdida): a marca fica até meu_convite_aceito decidir
      // (decidirRecusaDoAceite, na tela).
      if (hint && !RECUSAS_QUE_PEDEM_CONFERENCIA.includes(hint)) esquecerAceiteDe(conviteId, sessaoId ?? undefined);
      // A recusa leva a sessão da tentativa, para a conferência esquecer só
      // a marca dela.
      return sessaoId ? { ...falha(hint), sessaoId } : falha(hint);
    }
  } catch {
    return falha(null);
  }
  // O convite já foi consumido: uma falha na renovação não o desfaz.
  return confirmarAceite(conviteId, academiaId);
}

export async function recusarConvite(conviteId: string): Promise<Resultado> {
  if (!supabase) return falha(null);
  try {
    const { error } = await supabase.rpc("recusar_convite", { p_convite_id: conviteId });
    if (error) return falha(hintDoPostgrest(error));
  } catch {
    return falha(null);
  }
  return { sucesso: true, sessaoRenovada: true };
}
