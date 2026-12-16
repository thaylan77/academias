import { supabase } from "./supabase";
import { PapelPainel } from "./painel";

/**
 * Seção Equipe do painel (docs/specs/convite-membros.md, seção 5): membros,
 * convites pendentes, convite novo, troca de papel e desativação. Quem
 * protege é o banco (RLS de membros_academia e convites_equipe, as RPCs de
 * convite e o gatilho do último dono); aqui o front decide só o que mostrar.
 * Erro que a tela trata é decidido pelo `hint`, nunca pelo texto.
 */

export type PapelEquipe = PapelPainel;

export const PAPEIS_EQUIPE: PapelEquipe[] = ["dono", "admin", "professor", "recepcao"];

// O papel como aparece numa frase ("Convidar professor", "como recepcionista").
export const PAPEL_NA_FRASE: Record<PapelEquipe, string> = {
  dono: "dono",
  admin: "administrador",
  professor: "professor",
  recepcao: "recepcionista",
};

export interface Membro {
  user_id: string;
  // Nulo quando o vínculo não é verificado (anterior ao convite).
  email: string | null;
  papel: PapelEquipe | "totem";
  ativo: boolean;
}

export interface ConvitePendente {
  id: string;
  email: string;
  papel: PapelEquipe;
  expira_em: string;
  // Quem convidou ainda pode convidar esse papel (perdeu o acesso: o aceite
  // seria recusado com convite_invalido).
  de_quem_pode: boolean;
}

// ------------------------------------------------------------------ permissões (só o que a tela mostra)

/** Alterar a equipe: dono e admin, com a assinatura em dia. */
export function podeGerirEquipe(papel: PapelPainel, academiaAtiva: boolean): boolean {
  return academiaAtiva && (papel === "dono" || papel === "admin");
}

/** Papéis que quem gere pode convidar ou atribuir (C1: admin não chega a dono). */
export function papeisQueAtribui(papel: PapelPainel): PapelEquipe[] {
  if (papel === "dono") return PAPEIS_EQUIPE;
  if (papel === "admin") return ["admin", "professor", "recepcao"];
  return [];
}

/** Ações sobre um membro ou convite de um papel: o admin não mexe em dono, ninguém mexe no totem por aqui. */
export function podeAgirSobre(papelDeQuemGere: PapelPainel, papelDoAlvo: string): boolean {
  if (papelDoAlvo === "totem") return false;
  return (papeisQueAtribui(papelDeQuemGere) as string[]).includes(papelDoAlvo);
}

/** Convite que ainda vale: no prazo e de quem ainda pode convidar. */
export function conviteValido(c: ConvitePendente, agora: Date = new Date()): boolean {
  return c.de_quem_pode && new Date(c.expira_em).getTime() > agora.getTime();
}

const DIA = 24 * 60 * 60 * 1000;

/** "vence em 6 dias", "vence amanhã", "vence em menos de um dia". */
export function prazoDoConvite(expiraEm: string, agora: Date = new Date()): string {
  const resta = new Date(expiraEm).getTime() - agora.getTime();
  if (resta < DIA) return "vence em menos de um dia";
  const dias = Math.floor(resta / DIA);
  return dias === 1 ? "vence amanhã" : `vence em ${dias} dias`;
}

function ehPapelEquipe(papel: unknown): papel is PapelEquipe {
  return typeof papel === "string" && (PAPEIS_EQUIPE as string[]).includes(papel);
}

// ------------------------------------------------------------------ leitura

export async function listarEquipe(academiaId: string): Promise<Membro[]> {
  if (!supabase) return [];
  const { data, error } = await supabase.rpc("equipe_da_academia", { p_academia_id: academiaId });
  if (error) throw error;
  return (data ?? [])
    .filter((m) => ehPapelEquipe(m.papel) || m.papel === "totem")
    .map((m) => ({
      user_id: m.user_id,
      email: m.email || null,
      papel: m.papel as Membro["papel"],
      ativo: m.ativo === true,
    }));
}

export async function listarConvitesPendentes(academiaId: string): Promise<ConvitePendente[]> {
  if (!supabase) return [];
  // RPC, não a tabela: convite_de_quem_pode não é executável por quem chama,
  // e a RPC confere o papel antes de calculá-lo.
  const { data, error } = await supabase.rpc("convites_pendentes_da_academia", { p_academia_id: academiaId });
  if (error) throw error;
  return (data ?? [])
    .filter((c) => ehPapelEquipe(c.papel))
    .map((c) => ({
      id: c.id,
      email: c.email,
      papel: c.papel as PapelEquipe,
      expira_em: c.expira_em,
      de_quem_pode: c.de_quem_pode === true,
    }));
}

// ------------------------------------------------------------------ mensagens

export type Resultado = { sucesso: true } | { sucesso: false; mensagem: string };

const MSG_FALHA = "Não foi possível concluir. Verifique a conexão e tente de novo.";

const MENSAGEM_DO_HINT: Record<string, string> = {
  convite_reenvio_cedo: "Um convite acabou de ser enviado para este e-mail. Espere um minuto para reenviar.",
  limite_convites: "Limite de convites de hoje atingido para este e-mail ou para a academia. Tente de novo amanhã.",
  ja_membro: "Esse e-mail já faz parte da equipe. Para mudar o papel, use Trocar papel.",
  sem_permissao: "Seu papel não permite essa alteração.",
  dados_invalidos: "Confira o e-mail digitado.",
  academia_suspensa: "A assinatura desta academia está suspensa: a equipe não pode ser alterada.",
  convite_invalido: "Este convite não está mais pendente. A lista foi atualizada.",
  convite_mudou: "Este convite mudou desde que a lista foi aberta (cancelado, aceito, recusado ou reenviado com outro papel). Confira a lista atualizada.",
  ultimo_dono: "A academia precisa de pelo menos um dono ativo. Convide outro dono antes.",
  sem_sessao: "Sua sessão terminou. Saia e entre de novo.",
};

export function mensagemDoHint(hint: string | null | undefined): string {
  return (hint && MENSAGEM_DO_HINT[hint]) || MSG_FALHA;
}

/** Código de erro da resposta de uma Edge Function (corpo `{ erro: <hint> }`). */
export async function hintDaFuncao(error: unknown): Promise<string | null> {
  const contexto = (error as { context?: unknown } | null)?.context;
  if (!(contexto instanceof Response)) return null;
  try {
    const corpo = await contexto.clone().json();
    return typeof corpo?.erro === "string" ? corpo.erro : null;
  } catch {
    return null;
  }
}

function hintDoPostgrest(error: { hint?: unknown } | null): string | null {
  return typeof error?.hint === "string" && error.hint ? error.hint : null;
}

// ------------------------------------------------------------------ gravação

/**
 * Convite novo ou reenvio (o mesmo e-mail e papel renova o pendente), pela
 * Edge Function convidar-membro. A resposta não diz se o e-mail saiu (C10).
 */
/**
 * Convite novo, ou (com conviteId) reenvio de um convite visto na lista: o
 * servidor confere que ele ainda está pendente com esse papel
 * (`convite_mudou` se não).
 */
export async function convidar(
  academiaId: string,
  email: string,
  papel: PapelEquipe,
  conviteId?: string
): Promise<Resultado> {
  if (!supabase) return { sucesso: false, mensagem: "O painel precisa de conexão com o servidor." };
  try {
    const { error } = await supabase.functions.invoke("convidar-membro", {
      body: { academia_id: academiaId, email: email.trim(), papel, ...(conviteId ? { convite_id: conviteId } : {}) },
    });
    if (error) return { sucesso: false, mensagem: mensagemDoHint(await hintDaFuncao(error)) };
    return { sucesso: true };
  } catch {
    return { sucesso: false, mensagem: MSG_FALHA };
  }
}

/** Cancela o convite visto na lista: `convite_mudou` se ele foi reenviado com outro papel. */
export async function cancelarConvite(conviteId: string, papel: PapelEquipe): Promise<Resultado> {
  if (!supabase) return { sucesso: false, mensagem: "O painel precisa de conexão com o servidor." };
  try {
    const { error } = await supabase.rpc("cancelar_convite", { p_convite_id: conviteId, p_papel_esperado: papel });
    if (error) return { sucesso: false, mensagem: mensagemDoHint(hintDoPostgrest(error)) };
    return { sucesso: true };
  } catch {
    return { sucesso: false, mensagem: MSG_FALHA };
  }
}

const MSG_SEM_LINHA =
  "Não foi possível alterar: o membro mudou desde que a lista foi aberta, saiu desta academia, ou seu papel (ou a assinatura da academia) não permite. Confira a lista atualizada e tente de novo.";

/** Papel e estado que a tela mostrava: a alteração só vale se o vínculo ainda estiver assim. */
export type VinculoVisto = { papel: string; ativo: boolean };

async function alterarMembro(
  academiaId: string,
  userId: string,
  mudanca: { papel: PapelEquipe } | { ativo: boolean },
  visto: VinculoVisto
): Promise<Resultado> {
  if (!supabase) return { sucesso: false, mensagem: "O painel precisa de conexão com o servidor." };
  let resposta;
  try {
    resposta = await supabase
      .from("membros_academia")
      .update(mudanca)
      .eq("academia_id", academiaId)
      .eq("user_id", userId)
      // Mudança concorrente (outro dono trocou o papel ou reativou antes):
      // nenhuma linha casa e nada é gravado.
      .eq("papel", visto.papel)
      .eq("ativo", visto.ativo)
      .select("user_id")
      .maybeSingle();
  } catch {
    return { sucesso: false, mensagem: MSG_FALHA };
  }
  const { data, error } = resposta;
  if (error) {
    const hint = hintDoPostgrest(error);
    if (hint) return { sucesso: false, mensagem: mensagemDoHint(hint) };
    if (error.code === "42501") return { sucesso: false, mensagem: MSG_SEM_LINHA };
    return { sucesso: false, mensagem: MSG_FALHA };
  }
  // RLS que recusa o update não dá erro: só não devolve a linha.
  if (!data) return { sucesso: false, mensagem: MSG_SEM_LINHA };
  return { sucesso: true };
}

export function trocarPapel(academiaId: string, userId: string, papel: PapelEquipe, visto: VinculoVisto): Promise<Resultado> {
  return alterarMembro(academiaId, userId, { papel }, visto);
}

export function definirAtivo(academiaId: string, userId: string, ativo: boolean, visto: VinculoVisto): Promise<Resultado> {
  return alterarMembro(academiaId, userId, { ativo }, visto);
}
