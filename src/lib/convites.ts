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
  | { sucesso: false; mensagem: string; hint: string | null };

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

function falha(hint: string | null): Resultado {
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
  if (academiaId) return daEquipe.some((v) => v.academia_id === academiaId && v.academias);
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
      if (!error && (await vinculosValendo(academiaId))) return true;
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
 * O aceite desta sessão chegou a ser gravado nesta academia? O aceite deixa o
 * vínculo ativo, de equipe, verificado e com sessao_do_aceite = a sessão
 * dele. Um vínculo anterior ao convite não serve de prova: o não verificado
 * (o convite continua na lista justamente para verificá-lo) e o desativado
 * não passam, e nenhum outro aceite grava esta sessão.
 */
export async function aceiteGravado(academiaId: string): Promise<boolean> {
  if (!supabase) return false;
  const { data: sessao, error: erroSessao } = await supabase.auth.getSession();
  if (erroSessao) throw erroSessao;
  const usuarioId = sessao?.session?.user.id;
  const claims = sessao?.session ? claimsDoToken(sessao.session.access_token) : null;
  const sessaoId = typeof claims?.session_id === "string" ? claims.session_id : null;
  if (!usuarioId || !sessaoId) return false;
  // A própria linha o login sempre lê, mesmo antes do marco vale_a_partir.
  const { data, error } = await supabase
    .from("membros_academia")
    .select("academia_id, papel, verificado, sessao_do_aceite")
    .eq("user_id", usuarioId)
    .eq("academia_id", academiaId)
    .eq("ativo", true);
  if (error) throw error;
  return (data ?? []).some(
    (v) => PAPEIS_DA_EQUIPE.includes(v.papel) && v.verificado === true && v.sessao_do_aceite === sessaoId
  );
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
  return (
    app.definir_senha !== true &&
    app.senha_redefinida_sessao === sessaoId &&
    Number(app.senha_redefinida_em) >= Math.max(...links)
  );
}

export async function definirSenha(senha: string): Promise<Resultado> {
  if (!supabase) return falha(null);
  try {
    const { error } = await supabase.functions.invoke("concluir-senha", { body: { senha } });
    if (error) return falha(await hintDaFuncao(error));
  } catch {
    return falha(null);
  }
  // A senha já está gravada: uma falha na renovação não a desfaz.
  return { sucesso: true, sessaoRenovada: await renovarSessao() };
}

export async function aceitarConvite(conviteId: string, academiaId: string): Promise<Resultado> {
  if (!supabase) return falha(null);
  try {
    const { error } = await supabase.rpc("aceitar_convite", { p_convite_id: conviteId });
    if (error) return falha(hintDoPostgrest(error));
  } catch {
    return falha(null);
  }
  // O convite já foi consumido: uma falha na renovação não o desfaz.
  return { sucesso: true, sessaoRenovada: await renovarSessao(academiaId) };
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
