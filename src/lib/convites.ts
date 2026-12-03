import { supabase } from "./supabase";
import { PapelEquipe, hintDaFuncao } from "./equipe";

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
}

export type SituacaoDaConta =
  | { sessao: false }
  | { sessao: true; definirSenha: boolean };

/** Há sessão neste navegador? E a conta está marcada para definir senha? */
export async function situacaoDaConta(): Promise<SituacaoDaConta> {
  if (!supabase) return { sessao: false };
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  if (!data.session) return { sessao: false };
  // O app_metadata do token pode estar defasado: a marca vem do Auth.
  const { data: auth, error: erroUsuario } = await supabase.auth.getUser();
  if (erroUsuario) throw erroUsuario;
  return { sessao: true, definirSenha: auth.user?.app_metadata?.definir_senha === true };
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

export type Resultado = { sucesso: true } | { sucesso: false; mensagem: string; hint: string | null };

const MSG_FALHA = "Não foi possível concluir. Verifique a conexão e tente de novo.";

const MENSAGEM_DO_HINT: Record<string, string> = {
  // senha (concluir-senha)
  dados_invalidos: "A senha precisa ter de 8 a 72 caracteres.",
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

/**
 * Renova o token: a prova de senha e o aceite movem o marco do vínculo
 * (vale_a_partir), e só token emitido depois dele vale.
 */
async function renovarSessao(): Promise<boolean> {
  if (!supabase) return false;
  try {
    const { error } = await supabase.auth.refreshSession();
    return !error;
  } catch {
    return false;
  }
}

export async function definirSenha(senha: string): Promise<Resultado> {
  if (!supabase) return falha(null);
  try {
    const { error } = await supabase.functions.invoke("concluir-senha", { body: { senha } });
    if (error) return falha(await hintDaFuncao(error));
  } catch {
    return falha(null);
  }
  // A senha já está gravada: uma falha na renovação não a desfaz, e a
  // renovação automática do cliente traz o token novo depois.
  await renovarSessao();
  return { sucesso: true };
}

export async function aceitarConvite(conviteId: string): Promise<Resultado> {
  if (!supabase) return falha(null);
  const { error } = await supabase.rpc("aceitar_convite", { p_convite_id: conviteId });
  if (error) return falha(hintDoPostgrest(error));
  await renovarSessao();
  return { sucesso: true };
}

export async function recusarConvite(conviteId: string): Promise<Resultado> {
  if (!supabase) return falha(null);
  const { error } = await supabase.rpc("recusar_convite", { p_convite_id: conviteId });
  if (error) return falha(hintDoPostgrest(error));
  return { sucesso: true };
}
