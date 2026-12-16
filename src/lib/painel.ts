import { criarClienteIsolado, supabase } from "./supabase";
import { MembroEquipePapel } from "../types/app";

/**
 * Painel da equipe: quem entra, em quais academias e o que vê.
 *
 * O banco protege tudo por RLS; aqui o front decide só o que mostrar. As
 * regras de papel seguem a tabela "Papéis e permissões" do AGENTS.md.
 */

export type PapelPainel = Exclude<MembroEquipePapel, "totem">;

export interface AcademiaDoMembro {
  academia_id: string;
  nome: string;
  slug: string;
  papel: PapelPainel;
  // Assinatura ativa ou trial válido (academia_ativa). Sem isso, a academia
  // lê, mas não altera.
  ativa: boolean;
  // Fuso da academia (academias.fuso): datas de negócio usam o dia de lá.
  fuso: string;
}

const FUSO_PADRAO = "America/Fortaleza";

export type SecaoPainel = "inicio" | "alunos" | "turmas" | "matriculas" | "cobrancas" | "graduacoes" | "equipe";

export interface ItemMenu {
  secao: SecaoPainel;
  rotulo: string;
}

const PAPEIS_PAINEL: PapelPainel[] = ["dono", "admin", "professor", "recepcao"];

// Quem vê cada seção (leitura), conforme a tabela de papéis do AGENTS.md.
const MENU: Array<ItemMenu & { papeis: PapelPainel[] }> = [
  { secao: "inicio", rotulo: "Início", papeis: PAPEIS_PAINEL },
  { secao: "alunos", rotulo: "Alunos", papeis: ["dono", "admin", "professor", "recepcao"] },
  { secao: "turmas", rotulo: "Turmas", papeis: ["dono", "admin", "professor", "recepcao"] },
  { secao: "matriculas", rotulo: "Matrículas", papeis: ["dono", "admin", "recepcao"] },
  { secao: "cobrancas", rotulo: "Cobranças", papeis: ["dono", "admin", "recepcao"] },
  { secao: "graduacoes", rotulo: "Graduações", papeis: ["dono", "admin", "professor", "recepcao"] },
  { secao: "equipe", rotulo: "Equipe", papeis: ["dono", "admin"] },
];

export function itensDoMenu(papel: PapelPainel): ItemMenu[] {
  return MENU.filter((m) => m.papeis.includes(papel)).map(({ secao, rotulo }) => ({ secao, rotulo }));
}

export function papelPodeVer(papel: PapelPainel, secao: SecaoPainel): boolean {
  return itensDoMenu(papel).some((m) => m.secao === secao);
}

function ehPapelPainel(papel: unknown): papel is PapelPainel {
  return typeof papel === "string" && (PAPEIS_PAINEL as string[]).includes(papel);
}

// ------------------------------------------------------------------ dados

const ACADEMIAS_DEMO: AcademiaDoMembro[] = [
  { academia_id: "demo-a", nome: "Honor Team Demo A", slug: "honor-demo-a", papel: "dono", ativa: true, fuso: FUSO_PADRAO },
  { academia_id: "demo-b", nome: "Honor Team Demo B", slug: "honor-demo-b", papel: "professor", ativa: false, fuso: FUSO_PADRAO },
];
let sessaoDemo = false;

type ClienteSupabase = NonNullable<typeof supabase>;

/**
 * Academias em que o usuário é membro ativo da equipe, sem o papel `totem`
 * (o aparelho do totem não entra no painel), consultadas com o cliente dado.
 *
 * O filtro por `user_id` é obrigatório: a política de leitura de
 * `membros_academia` deixa dono e admin verem os vínculos de outras
 * pessoas da academia, e esses não são academias deste login.
 */
async function academiasDoUsuario(cliente: ClienteSupabase, usuarioId: string): Promise<AcademiaDoMembro[]> {
  const { data, error } = await cliente
    .from("membros_academia")
    .select("academia_id, papel, academias(nome, slug, fuso)")
    .eq("user_id", usuarioId)
    .eq("ativo", true);
  if (error) throw error;

  const vinculos = (data ?? []).filter((v) => ehPapelPainel(v.papel) && v.academias);
  const lista = await Promise.all(
    vinculos.map(async (v) => {
      const { data: ativa, error: erroAtiva } = await cliente.rpc("academia_ativa", {
        p_academia_id: v.academia_id,
      });
      if (erroAtiva) throw erroAtiva;
      return {
        academia_id: v.academia_id,
        nome: v.academias!.nome,
        slug: v.academias!.slug,
        fuso: v.academias!.fuso || FUSO_PADRAO,
        papel: v.papel as PapelPainel,
        ativa: ativa === true,
      };
    })
  );
  return lista.sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
}

/**
 * Academias do login da sessão guardada neste navegador. Lista vazia só
 * quando não há sessão. Sessão que não deu para confirmar (token vencido e
 * renovação falhando, Auth fora do ar) é erro: ela pode continuar guardada,
 * e a tela não pode tratar isso como "saiu".
 */
export async function listarMinhasAcademias(): Promise<AcademiaDoMembro[]> {
  if (supabase) {
    const { data: sessao, error: erroSessao } = await supabase.auth.getSession();
    if (erroSessao) throw erroSessao;
    if (!sessao?.session) return [];
    const { data: auth, error: erroUsuario } = await supabase.auth.getUser();
    if (erroUsuario) throw erroUsuario;
    if (!auth?.user) throw new Error("Sessão sem usuário.");
    return academiasDoUsuario(supabase, auth.user.id);
  }

  if (import.meta.env.DEV) return sessaoDemo ? ACADEMIAS_DEMO : [];
  return [];
}

export type ResultadoEntrada =
  // `usuarioId`: quem entrou, para a tela descartar o resultado se a sessão
  // mudar (saída ou outro login em outra aba) antes de ele chegar.
  | { sucesso: true; academias: AcademiaDoMembro[]; usuarioId: string }
  // `sessaoPodeTerFicado`: a tentativa chegou a gravar a sessão, precisou
  // desfazê-la e não conseguiu; a tela trata como saída que falhou.
  | { sucesso: false; mensagem: string; sessaoPodeTerFicado?: true };

// Só credencial recusada vira "senha incorreta"; limite de tentativas e falha de
// rede ou do servidor ganham mensagem própria, para ninguém trocar a senha à toa.
function mensagemDeFalhaNoLogin(erro: { status?: number; code?: string }): string {
  if (erro.code === "email_not_confirmed") return "Confirme o seu e-mail antes de entrar.";
  if (erro.code === "invalid_credentials" || erro.status === 400) return "E-mail ou senha incorretos.";
  if (erro.status === 429) return "Muitas tentativas. Espere um pouco e tente de novo.";
  return "Não foi possível entrar agora. Verifique a conexão e tente de novo.";
}

const MSG_FALHA_AO_CARREGAR = "Não foi possível carregar suas academias. Verifique a conexão e tente de novo.";
const MSG_SEM_VINCULO =
  "Este login não faz parte da equipe de nenhuma academia. Se você recebeu um convite, abra o link que chegou no seu e-mail.";
const MSG_SESSAO_MUDOU = "A sessão deste navegador mudou em outra aba. Entre de novo.";

/**
 * Quem chama decide se a tentativa ainda vale. `podePublicar` é consultado
 * logo antes de gravar a sessão no navegador (e recebe o id de quem entrou,
 * para a tela reconhecer o aviso SIGNED_IN da própria tentativa);
 * `continuaValida`, logo depois.
 */
export interface ControleDaTentativa {
  podePublicar(usuarioId: string): boolean;
  continuaValida(): boolean;
}

/**
 * Login da equipe no painel. A senha e os vínculos são conferidos num cliente
 * isolado, sem sessão guardada; a sessão só vai para o navegador (e para as
 * outras abas) quando o login tem academia. Login recusado não chega a
 * existir no navegador, então não há o que desfazer nem sessão de outra aba
 * para derrubar por engano.
 */
export async function entrarNoPainel(
  email: string,
  senha: string,
  controle?: ControleDaTentativa
): Promise<ResultadoEntrada> {
  if (!supabase) {
    if (!import.meta.env.DEV) return { sucesso: false, mensagem: "O painel precisa de conexão com o servidor." };
    sessaoDemo = true;
    return { sucesso: true, academias: ACADEMIAS_DEMO, usuarioId: "demo" };
  }

  const tentativa = criarClienteIsolado();
  if (!tentativa) return { sucesso: false, mensagem: "O painel precisa de conexão com o servidor." };

  const { data, error } = await tentativa.auth.signInWithPassword({ email, password: senha });
  if (error || !data.session) {
    return { sucesso: false, mensagem: error ? mensagemDeFalhaNoLogin(error) : MSG_FALHA_AO_CARREGAR };
  }
  const usuarioId = data.user.id;

  let academias: AcademiaDoMembro[] | null;
  try {
    academias = await academiasDoUsuario(tentativa, usuarioId);
  } catch {
    academias = null;
  }

  if (!academias || academias.length === 0) {
    // Encerra no servidor a sessão da tentativa, que só existia em memória.
    // Falhar aqui não deixa nada guardado no navegador.
    await tentativa.auth.signOut({ scope: "local" }).catch(() => undefined);
    return { sucesso: false, mensagem: academias ? MSG_SEM_VINCULO : MSG_FALHA_AO_CARREGAR };
  }

  // A sessão do navegador mudou enquanto a tentativa corria (entrada ou saída
  // em outra aba, saída aqui): a tentativa não grava nada.
  if (controle && !controle.podePublicar(usuarioId)) {
    await tentativa.auth.signOut({ scope: "local" }).catch(() => undefined);
    return { sucesso: false, mensagem: MSG_SESSAO_MUDOU };
  }

  const { error: erroAoPublicar } = await supabase.auth.setSession({
    access_token: data.session.access_token,
    refresh_token: data.session.refresh_token,
  });
  if (erroAoPublicar) {
    return { sucesso: false, mensagem: "Não foi possível entrar agora. Verifique a conexão e tente de novo." };
  }
  // Mudou durante a própria gravação (o setSession confere o usuário na
  // rede antes de gravar): desfaz, para nenhum login ficar guardado sem que
  // ninguém o tenha pedido por último.
  if (controle && !controle.continuaValida()) {
    if (!(await sairDoPainel())) {
      return { sucesso: false, mensagem: MSG_SESSAO_MUDOU, sessaoPodeTerFicado: true };
    }
    return { sucesso: false, mensagem: MSG_SESSAO_MUDOU };
  }
  return { sucesso: true, academias, usuarioId };
}

/**
 * Sai só neste aparelho: não derruba a sessão do mesmo login em outro lugar
 * (um totem, por exemplo). Devolve `false` se a sessão pode ter ficado
 * guardada: com o token vencido e a renovação falhando (rede), o SDK devolve
 * erro antes de remover a sessão, e ela voltaria ao reabrir o painel.
 * `global`: encerra no servidor todas as sessões do login. É a saída da senha
 * com a resposta perdida: a tentativa que ainda chegar ao banco não encontra
 * mais a sessão e é recusada (convite_exige_link).
 */
/**
 * `sessaoEsperada` (saída global da senha incerta): revoga só essa sessão
 * e as do mesmo login, com o token dela, e não com o que o navegador tiver
 * na hora. Se o login mudou em outra aba, não revoga nada
 * ("sessao_trocada"); a sessão local só é limpa se ainda for a esperada.
 */
export async function sairDoPainel(
  escopo: "local" | "global" = "local",
  sessaoEsperada?: string,
): Promise<boolean | "sessao_trocada"> {
  sessaoDemo = false;
  if (!supabase) return true;
  try {
    if (!sessaoEsperada) {
      const { error } = await supabase.auth.signOut({ scope: escopo });
      return !error;
    }
    // Erro na leitura (token vencido e renovação sem rede): falha de saída,
    // não troca de login. Só uma leitura bem-sucedida com outra sessão (ou
    // nenhuma) é "sessao_trocada".
    // Guardada antes da leitura: com o token vencido, a leitura renova, e o
    // SDK apaga a sessão se a renovação for recusada de vez.
    const guardadaAntes = sessaoGuardada();
    const { data, error: erroDaLeitura } = await supabase.auth.getSession();
    if (erroDaLeitura) {
      // Renovação recusada porque a sessão esperada já não existe no
      // servidor (uma saída anterior revogou e a resposta se perdeu): a
      // saída já aconteceu. Qualquer outro erro é falha de saída.
      if (guardadaAntes !== sessaoEsperada || !sessaoNaoExisteMais(erroDaLeitura)) return false;
      limparSessaoGuardadaSeFor(sessaoEsperada);
      return true;
    }
    const token = data.session?.access_token;
    if (!token || sessaoDoToken(token) !== sessaoEsperada) return "sessao_trocada";
    const { error } = await supabase.auth.admin.signOut(token, escopo);
    // session_not_found: o token é da sessão esperada, e o servidor diz que
    // ela não existe mais. Uma saída anterior revogou e a resposta se
    // perdeu; a gravação atrasada da senha já não acha a sessão. Conta como
    // saída feita, para a tela seguir para o link novo.
    if (error && !sessaoNaoExisteMais(error)) return false;
    // A sessão revogada sai deste navegador; outro login que entrou durante
    // a saída fica. Sem chamar o signOut local do SDK, que leria a sessão
    // corrente: confere e apaga a guardada numa só operação síncrona.
    limparSessaoGuardadaSeFor(sessaoEsperada);
    return true;
  } catch {
    return false;
  }
}

/**
 * O Auth disse que a sessão não existe mais: session_not_found (token de
 * sessão revogada) ou refresh_token_not_found (a revogação apaga os refresh
 * tokens). Fora daqui fica refresh_token_already_used, que pode ser só outra
 * aba renovando a mesma sessão, ainda viva.
 */
function sessaoNaoExisteMais(erro: unknown): boolean {
  const codigo = (erro as { code?: unknown } | null)?.code;
  return codigo === "session_not_found" || codigo === "refresh_token_not_found";
}

/** session_id da sessão guardada no navegador, ou null. */
function sessaoGuardada(): string | null {
  const chave = (supabase?.auth as unknown as { storageKey?: string } | undefined)?.storageKey;
  if (!chave) return null;
  try {
    const guardada = localStorage.getItem(chave);
    const token = guardada ? JSON.parse(guardada)?.access_token : null;
    return typeof token === "string" ? sessaoDoToken(token) : null;
  } catch {
    return null;
  }
}

/** Apaga a sessão guardada no navegador só se ela ainda for `sessao`. */
function limparSessaoGuardadaSeFor(sessao: string) {
  const chave = (supabase?.auth as unknown as { storageKey?: string } | undefined)?.storageKey;
  if (!chave) return;
  try {
    const guardada = localStorage.getItem(chave);
    const token = guardada ? JSON.parse(guardada)?.access_token : null;
    if (typeof token === "string" && sessaoDoToken(token) === sessao) localStorage.removeItem(chave);
  } catch {
    /* nada guardado, ou ilegível: nada a apagar */
  }
}

function sessaoDoToken(token: string): string | null {
  try {
    const base64 = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const claims = JSON.parse(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "=")));
    return typeof claims?.session_id === "string" ? claims.session_id : null;
  } catch {
    return null;
  }
}

/**
 * Avisa quando a sessão muda (saída ou entrada em outra aba, troca de
 * login). Recebe o id do usuário (ou `null` sem sessão) e o session_id do
 * token (a renovação mantém o mesmo). Devolve a função que para de observar.
 */
export function observarSessao(aoMudar: (usuarioId: string | null, sessaoId: string | null) => void): () => void {
  if (!supabase) return () => {};
  const { data } = supabase.auth.onAuthStateChange((_evento, sessao) => {
    aoMudar(sessao?.user.id ?? null, sessao ? sessaoDoToken(sessao.access_token) : null);
  });
  return () => data.subscription.unsubscribe();
}

/**
 * Id do login da sessão guardada neste navegador, sem ir à rede, ou `null`.
 * Serve para a tela distinguir "sem sessão" de "sessão sem academia" e para
 * marcar o próprio usuário na lista da equipe; quem protege é o RLS.
 */
export async function usuarioDaSessao(): Promise<string | null> {
  if (!supabase) return import.meta.env.DEV && sessaoDemo ? "demo" : null;
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  return data.session?.user.id ?? null;
}

// ------------------------------------------------------------------ escolha da academia

const CHAVE_ESCOLHA = "honorteam.painel.academia";

export function lerAcademiaGuardada(): string | null {
  try {
    return localStorage.getItem(CHAVE_ESCOLHA);
  } catch {
    return null;
  }
}

export function guardarAcademia(slug: string | null): void {
  try {
    if (slug) localStorage.setItem(CHAVE_ESCOLHA, slug);
    else localStorage.removeItem(CHAVE_ESCOLHA);
  } catch {
    /* sem armazenamento: só não lembra a escolha */
  }
}

export type Escolha =
  | { tipo: "academia"; academia: AcademiaDoMembro }
  | { tipo: "escolher" }
  | { tipo: "sem_acesso"; slug: string };

/**
 * Qual academia abrir. O slug da URL manda; ele só vale se for de uma
 * academia deste login. Sem slug: com uma academia só, ela; com várias, a
 * guardada da última vez, se ainda for do login; senão, perguntar.
 */
export function escolherAcademia(
  academias: AcademiaDoMembro[],
  slugDaUrl: string | null,
  slugGuardado: string | null
): Escolha {
  if (slugDaUrl) {
    const daUrl = academias.find((a) => a.slug === slugDaUrl);
    return daUrl ? { tipo: "academia", academia: daUrl } : { tipo: "sem_acesso", slug: slugDaUrl };
  }
  if (academias.length === 1) return { tipo: "academia", academia: academias[0] };
  const guardada = academias.find((a) => a.slug === slugGuardado);
  return guardada ? { tipo: "academia", academia: guardada } : { tipo: "escolher" };
}

// ------------------------------------------------------------------ caminho

export interface CaminhoPainel {
  slug: string | null;
  secao: SecaoPainel;
  // Registro aberto dentro da seção: um id (uuid) ou "novo". Null na lista.
  item: string | null;
}

const SECOES: SecaoPainel[] = ["inicio", "alunos", "turmas", "matriculas", "cobrancas", "graduacoes", "equipe"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * `/painel/convites`: os convites do login, fora de qualquer academia. O slug
 * `convites` é reservado no banco (academias_slug_nao_reservado).
 */
export const CAMINHO_CONVITES = "/painel/convites";

export function ehCaminhoDeConvites(pathname: string): boolean {
  const partes = pathname.split("/").filter(Boolean);
  return partes[0] === "painel" && partes[1] === "convites" && partes.length === 2;
}

/** Lê `/painel`, `/painel/<slug>`, `/painel/<slug>/<seção>` e `/painel/<slug>/<seção>/<id ou novo>`. */
export function lerCaminhoPainel(pathname: string): CaminhoPainel {
  const partes = pathname.split("/").filter(Boolean);
  const slug = partes[1] ?? null;
  const secao = SECOES.find((s) => s === partes[2]) ?? "inicio";
  const bruto = secao === "inicio" ? undefined : partes[3];
  const item = bruto === "novo" || (bruto && UUID.test(bruto)) ? bruto.toLowerCase() : null;
  return { slug, secao, item };
}

export function caminhoPainel(slug: string | null, secao: SecaoPainel = "inicio", item: string | null = null): string {
  if (!slug) return "/painel";
  if (secao === "inicio") return `/painel/${slug}`;
  return item ? `/painel/${slug}/${secao}/${item}` : `/painel/${slug}/${secao}`;
}
