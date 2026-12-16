import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  MeuConvite,
  RECUSAS_QUE_PEDEM_CONFERENCIA,
  Resultado,
  aceitarConvite,
  aceiteNaAba,
  aceiteGravado,
  confirmarAceite,
  definirSenha,
  emailDaSessao,
  esquecerAceite,
  listarMeusConvites,
  meuConviteAceito,
  recusarConvite,
  renovarSeFaltar,
  renovarSessao,
  MSG_LOGIN_TROCADO,
  observarTrocaDeSessao,
  recusaComHint,
  senhaGravada,
  senhaResolvida,
  pendenciaDaSenha,
  situacaoDaConta,
  validarSenha,
  verificarSegundoFator,
  listarFatoresDoApp,
  FatorDoApp,
} from "../../lib/convites";
import { PAPEL_NA_FRASE } from "../../lib/equipe";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { Alert, AlertDescription } from "../../components/ui/alert";
import { PedirLinkDeAcesso } from "./pedir-link";

type Estado =
  | { fase: "carregando" }
  | { fase: "erro" }
  | { fase: "sem_sessao" }
  // O login mudou (outra aba): nenhuma ação da sessão anterior segue.
  | { fase: "login_trocado" }
  // `recuperar`: a senha volta a valer para um vínculo já aceito (trocada
  // fora do fluxo); sem convite, a tela é só a senha.
  | { fase: "pronto"; definirSenha: boolean; recuperar?: boolean; convites: MeuConvite[]; sessaoId?: string };

// Aviso preso a um convite, ao formulário da senha ou ao topo da tela
// ("geral": também os de convites que saíram da lista).
type Aviso = { linha: string; tipo: "ok" | "erro"; texto: string };

const DIA_E_MES = new Intl.DateTimeFormat("pt-BR", { day: "numeric", month: "long" });

// Senha salva ou convite aceito, mas o token novo ainda não vale para o vínculo
// (vale_a_partir). A tela oferece renovar de novo, sem repetir a senha nem o aceite.
// "incerto": a resposta do aceite se perdeu e a repetição também; a tela
// repete o aceite antes de renovar ou de liberá-lo (retomarAceite).
// "senha_incerta": a resposta da senha se perdeu e a prova não apareceu. A
// tentativa pode ainda chegar ao banco e sobrescrever uma senha nova: esta
// sessão não grava outra, nem depois de recarregar a página (a marca fica no
// navegador). A tela oferece conferir de novo (só a prova no banco libera)
// e um link novo, que sai de todos os aparelhos (a saída global derruba a
// sessão da tentativa). `operacao` e `sessaoId`: o envio desta montagem.
// `nome` falta quando a pendência veio de uma montagem anterior da tela.
type Pendente =
  | { tipo: "senha" }
  | { tipo: "senha_incerta"; operacao?: string; sessaoId?: string }
  | { tipo: "aceite"; academiaId: string; nome?: string }
  | { tipo: "incerto"; academiaId: string; conviteId: string; nome?: string };

const acaoTexto =
  "text-sm text-zinc-400 hover:text-white underline-offset-4 hover:underline disabled:opacity-50 disabled:pointer-events-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500 rounded-sm";

/**
 * Renovação que ainda falta quando uma gravação da tela termina: null quando
 * nada falta; `{}` depois da senha (todos os vínculos); `{ academiaId }`
 * depois do aceite (só o vínculo aceito). `incerto`: não se sabe se a
 * gravação aconteceu (respostas perdidas); o aceite incerto leva o
 * `conviteId`, para ser repetido.
 */
/** `sessaoId`: senha incerta, a sessão da tentativa (o link e a saída vão por ela). */
/**
 * Que Sair o cabeçalho do painel oferece com a tela de convites aberta:
 * local; global presa à sessão da senha incerta; ou nenhum (ação em
 * andamento, ou senha incerta sem saber a sessão).
 */
export type ModoDeSair = { tipo: "local" } | { tipo: "global"; sessaoId: string } | { tipo: "nenhum" };

export type RenovacaoQueFalta = { academiaId?: string; conviteId?: string; incerto?: true; sessaoId?: string } | null;

/**
 * Aceite com a resposta perdida: repete o aceite. aceitar_convite trava o
 * convite e o vínculo, então a repetição espera uma tentativa ainda em
 * andamento; se ela gravou, a repetição recusa (convite_invalido ou
 * ja_membro), e só então meu_convite_aceito decide pelo id do convite. null:
 * ainda sem resposta definitiva (sem conexão).
 */
export async function retomarAceite(conviteId: string, academiaId: string, papel?: string): Promise<Resultado | null> {
  const res = await aceitarConvite(conviteId, academiaId, papel);
  if (res.sucesso) return res;
  // Sem resposta, ou sem conseguir ler a sessão ou gravar a marca para
  // repetir: a tentativa
  // anterior continua sem desfecho (e a marca dela, guardada).
  if (res.hint === null || res.hint === "sessao_ilegivel" || res.hint === "sem_armazenamento") return null;
  return decidirRecusaDoAceite(conviteId, academiaId, res);
}

/**
 * Recusa que não diz se um aceite anterior gravou (convite_invalido,
 * ja_membro): meu_convite_aceito decide. Sem resposta da conferência: null
 * (ainda incerto).
 */
export async function decidirRecusaDoAceite(
  conviteId: string,
  academiaId: string,
  res: Resultado
): Promise<Resultado | null> {
  if (res.sucesso || !res.hint || !RECUSAS_QUE_PEDEM_CONFERENCIA.includes(res.hint)) return res;
  const aceito = await meuConviteAceito(conviteId).catch(() => null);
  if (aceito === null) return null;
  // Aceito: a mesma transição da resposta normal (marca de renovação antes
  // de tirar a da aba). Não aceito: desfecho definitivo, a marca da aba sai.
  if (aceito) return aceiteGravado(conviteId, academiaId, res.sessaoId);
  esquecerAceite(conviteId, res.sessaoId);
  return res;
}

/**
 * Faz o que falta depois de uma gravação: resolve a incerta e renova a
 * sessão. "ok": nada mais falta (renovou, ou a gravação não aconteceu);
 * "falhou": gravada, mas a renovação não deu certo; "incerto": ainda sem
 * resposta definitiva.
 */
export async function concluirRenovacao(
  falta: NonNullable<RenovacaoQueFalta>
): Promise<"ok" | "falhou" | "incerto"> {
  if (falta.incerto && falta.academiaId && falta.conviteId) {
    const res = await retomarAceite(falta.conviteId, falta.academiaId);
    if (res === null) return "incerto";
    if (!res.sucesso) return "ok";
    return res.sessaoRenovada ? "ok" : "falhou";
  }
  // Senha incerta: nada se repete; só uma prova da sessão resolve (uma
  // leitura sem prova pode vir antes da gravação, e então só resta sair).
  if (falta.incerto && !(await senhaResolvida(falta.sessaoId).catch(() => false))) return "incerto";
  // Sem academia (senha, ou a carga do painel): o banco diz o que falta.
  const renovou = falta.academiaId
    ? await renovarSessao(falta.academiaId).catch(() => false)
    : await renovarSeFaltar().catch(() => false);
  return renovou ? "ok" : "falhou";
}

/**
 * /painel/convites: convites do e-mail confirmado do login. Com a conta
 * marcada para definir senha, a senha vem antes (etapa 1) e o aceite depois
 * (etapa 2). `aoAceitar` recebe a academia aceita, para o painel abri-la.
 * `aoGravar` entrega ao painel cada gravação (senha, aceite, nova renovação)
 * enquanto ela corre: se a pessoa sair por outro caminho (Voltar do
 * navegador), o painel espera a gravação terminar e faz a renovação que
 * faltar antes de reler as academias.
 * `gravacaoAnterior`: gravação de uma montagem anterior (a pessoa saiu e
 * voltou com ela ainda correndo, ou com a renovação pendente). A tela não
 * começa outra antes de ela terminar e herda a renovação que faltar.
 * `aoRecuperarSenha`: a saída global do painel pela sessão, seguida do link novo para o e-mail;
 * é a única saída da senha incerta, depois de mandar um link novo.
 */
export const ConvitesTela: React.FC<{
  aoAceitar: (academiaId: string) => void;
  aoIrParaPainel: () => void;
  aoGravar?: (fim: Promise<RenovacaoQueFalta>) => void;
  gravacaoAnterior?: Promise<RenovacaoQueFalta>;
  aoRecuperarSenha?: (email: string, sessaoEsperada?: string) => void;
  /** O Sair que o cabeçalho deve oferecer; undefined: a tela ainda não conferiu a senha. */
  aoModoDeSair?: (modo: ModoDeSair | undefined) => void;
}> = (props) => {
  // A sessão com que a tela carregou deixou de ser a do navegador (saída, ou
  // outro login em qualquer aba). A trava é definitiva até recarregar a
  // página: nenhuma ação começa, e o que ainda estiver em andamento não muda
  // a tela nem avisa o painel (abrir academia, sair, entregar gravação).
  const loginTrocado = useRef(false);
  const livre = <A extends unknown[]>(fn?: (...a: A) => void) => (...a: A) => {
    if (!loginTrocado.current) fn?.(...a);
  };
  const aoAceitar = livre(props.aoAceitar);
  const aoIrParaPainel = livre(props.aoIrParaPainel);
  const aoRecuperarSenha = props.aoRecuperarSenha && livre(props.aoRecuperarSenha);
  const { gravacaoAnterior } = props;
  // Roda a gravação e a entrega ao painel antes de esperar por ela.
  const gravando = (fazer: () => Promise<RenovacaoQueFalta>) => {
    const fim = fazer();
    if (!loginTrocado.current) props.aoGravar?.(fim);
    return fim;
  };
  const [estado, definirEstado] = useState<Estado>({ fase: "carregando" });
  const [aviso, definirAviso] = useState<Aviso | null>(null);
  const [ocupado, setOcupado] = useState(false);
  // Senha (ou gravação herdada) a caminho: o cabeçalho não oferece Sair.
  const [senhaACaminho, setSenhaACaminho] = useState(false);
  const [recusando, setRecusando] = useState<string | null>(null);
  const [pendente, definirPendente] = useState<Pendente | null>(null);
  // Senha recusada por mfa_necessario: fica só na memória da tela até o
  // código do app autenticador ser verificado, e então é reenviada.
  const [senhaEsperandoFator, setSenhaEsperandoFator] = useState<string | null>(null);
  // Apps autenticadores da conta (mais de um: a pessoa escolhe qual gerou o código).
  const [fatores, setFatores] = useState<FatorDoApp[]>([]);
  // Depois da trava, nada muda a tela (só a própria trava).
  const setEstado = useCallback((v: React.SetStateAction<Estado>) => {
    if (!loginTrocado.current) definirEstado(v);
  }, []);
  const setAviso = useCallback((v: React.SetStateAction<Aviso | null>) => {
    if (!loginTrocado.current) definirAviso(v);
  }, []);
  const setPendente = useCallback((v: React.SetStateAction<Pendente | null>) => {
    if (!loginTrocado.current) definirPendente(v);
  }, []);
  const geracao = useRef(0);
  // Trava síncrona: dois cliques antes do próximo render não disparam duas ações.
  const emAndamento = useRef(false);
  // Tela ainda montada: ação que termina depois de sair da rota ou de trocar
  // de login (a chave remonta a tela) não abre academia nenhuma.
  const viva = useRef(true);
  useEffect(() => {
    viva.current = true;
    return () => {
      viva.current = false;
    };
  }, []);

  // Carrega a situação da conta e os convites. Com `manterSeFalhar`, uma falha
  // não troca a tela já carregada pelo erro (recarga depois de uma ação).
  // Toda carga confere uma senha desta sessão que ficou sem resposta (outra
  // montagem, ou antes de recarregar a página): qualquer carga pode liberar o
  // formulário. Menos enquanto uma gravação herdada ainda corre: a marca dela
  // está lá com a resposta a caminho, e a conferência vem quando ela termina.
  const herdadaCorrendo = useRef(gravacaoAnterior !== undefined);
  const carregar = useCallback(async (manterSeFalhar = false) => {
    // Tela travada pelo login trocado: nada a carregar até recarregar a página.
    if (loginTrocado.current) return;
    const minha = ++geracao.current;
    try {
      const conta = await situacaoDaConta();
      const novo: Estado = conta.sessao
        ? {
            fase: "pronto",
            definirSenha: conta.definirSenha || conta.esperaProva === true,
            ...(conta.esperaProva && !conta.definirSenha ? { recuperar: true } : {}),
            convites: await listarMeusConvites(),
            ...(conta.sessaoId ? { sessaoId: conta.sessaoId } : {}),
          }
        : { fase: "sem_sessao" };
      const conferir = conta.sessao && !herdadaCorrendo.current;
      // Senha desta sessão sem resposta (antes de recarregar, ou em outra aba)
      // e aceite desta aba sem desfecho (a página recarregou com ele a caminho).
      const senha = conferir ? await pendenciaDaSenha() : null;
      const aceite = conferir ? await aceiteNaAba() : null;
      if (minha !== geracao.current) return;
      setEstado(novo);
      // A sessão vem da mesma leitura que achou a pendência.
      if (senha) setPendente({ tipo: "senha_incerta", ...(senha.sessaoId ? { sessaoId: senha.sessaoId } : {}) });
      else if (aceite) setPendente((p) => p ?? { tipo: "incerto", ...aceite });
    } catch {
      if (minha !== geracao.current) return;
      // Só mantém a tela que já estava carregada; ainda carregando (a recarga
      // herdada invalidou a primeira carga), mostra o erro e o "Tentar de novo".
      setEstado((e) => (manterSeFalhar && e.fase === "pronto" ? e : { fase: "erro" }));
      if (manterSeFalhar) {
        setAviso({ linha: "geral", tipo: "erro", texto: "Não foi possível atualizar a lista. Recarregue a página." });
      }
    }
  }, []);

  // Gravação herdada de uma montagem anterior: trava as ações até ela
  // terminar e assume a renovação que ainda faltar. Lida só na montagem.
  const herdada = useRef(gravacaoAnterior);
  useEffect(() => {
    carregar();
    return () => {
      geracao.current++;
    };
  }, [carregar]);

  useEffect(() => {
    const anterior = herdada.current;
    if (!anterior) return;
    emAndamento.current = true;
    setOcupado(true);
    setSenhaACaminho(true);
    let vale = true;
    void anterior
      .catch((): RenovacaoQueFalta => null)
      .then(async (falta) => {
        if (!vale) return;
        if (falta?.academiaId && falta.incerto && falta.conviteId) {
          setPendente({ tipo: "incerto", academiaId: falta.academiaId, conviteId: falta.conviteId });
        } else if (falta?.academiaId) setPendente({ tipo: "aceite", academiaId: falta.academiaId });
        else if (falta?.incerto) setPendente({ tipo: "senha_incerta", ...(falta.sessaoId ? { sessaoId: falta.sessaoId } : {}) });
        else if (falta) setPendente({ tipo: "senha" });
        herdadaCorrendo.current = false;
        await carregar(true);
      })
      .finally(() => {
        if (!vale) return;
        emAndamento.current = false;
        setOcupado(false);
        setSenhaACaminho(false);
      });
    return () => {
      vale = false;
    };
  }, [carregar]);

  // Roda uma ação por vez, sempre liberando os botões no fim.
  const executar = async (acao: () => Promise<void>, daSenha = false) => {
    if (emAndamento.current || loginTrocado.current) return;
    emAndamento.current = true;
    setOcupado(true);
    if (daSenha) setSenhaACaminho(true);
    setAviso(null);
    try {
      await acao();
    } catch {
      setAviso({ linha: "geral", tipo: "erro", texto: "Não foi possível concluir. Verifique a conexão e tente de novo." });
    } finally {
      emAndamento.current = false;
      setOcupado(false);
      setSenhaACaminho(false);
    }
  };
  const executarSenha = (acao: () => Promise<void>) => executar(acao, true);

  // Login trocado em outra aba: trava a tela até a pessoa seguir com o login
  // atual (nova carga, com a sessão nova).
  const sessaoDaTela = estado.fase === "pronto" ? estado.sessaoId : undefined;

  // O Sair do cabeçalho do painel: senha incerta, a saída global presa à
  // sessão da tentativa (sem ela, nenhum); senha (ou gravação herdada) a
  // caminho, nenhum; tela ainda sem conferir a senha, o painel
  // decide; senão, o local. Antes da pintura: a tela e o cabeçalho mudam
  // juntos.
  const { aoModoDeSair } = props;
  const sessaoDaSenhaIncerta = pendente?.tipo === "senha_incerta" ? (pendente.sessaoId ?? "") : undefined;
  const conferida = estado.fase !== "carregando" && estado.fase !== "erro";
  // A senha a caminho vem antes da pendência: durante o Conferir de novo, a
  // resposta pode resolver a incerteza.
  const modo: "local" | "nenhum" | "global" | undefined = senhaACaminho
    ? "nenhum"
    : sessaoDaSenhaIncerta !== undefined
      ? sessaoDaSenhaIncerta
        ? "global"
        : "nenhum"
      : conferida
          ? "local"
          : undefined;
  useLayoutEffect(() => {
    if (!aoModoDeSair) return;
    aoModoDeSair(
      modo === "global"
        ? { tipo: "global", sessaoId: sessaoDaSenhaIncerta! }
        : modo
          ? { tipo: modo }
          : undefined
    );
  }, [aoModoDeSair, modo, sessaoDaSenhaIncerta]);
  useLayoutEffect(() => () => aoModoDeSair?.(undefined), [aoModoDeSair]);
  useEffect(() => {
    if (!sessaoDaTela || loginTrocado.current) return;
    return observarTrocaDeSessao(sessaoDaTela, () => {
      if (loginTrocado.current) return;
      loginTrocado.current = true;
      geracao.current++;
      definirPendente(null);
      definirAviso(null);
      definirEstado({ fase: "login_trocado" });
    });
  }, [sessaoDaTela]);

  // Sessão recusada pelo servidor: a tela pede o link de novo.
  const tratarSemSessao = (res: Resultado) => {
    if (!res.sucesso && res.hint === "sem_sessao") {
      geracao.current++;
      setEstado({ fase: "sem_sessao" });
      return true;
    }
    return false;
  };

  if (estado.fase === "carregando") {
    return <p className="text-sm text-zinc-500" role="status">Carregando os seus convites...</p>;
  }

  if (estado.fase === "erro") {
    return (
      <Coluna>
        <Alert variant="destructive" role="alert">
          <AlertDescription>Não foi possível carregar os seus convites. Verifique a conexão e tente de novo.</AlertDescription>
        </Alert>
        <Button variant="outline" size="sm" className="mt-4" onClick={() => { setEstado({ fase: "carregando" }); carregar(); }}>
          Tentar de novo
        </Button>
      </Coluna>
    );
  }

  if (estado.fase === "login_trocado") {
    return (
      <Coluna>
        <h1 className="text-2xl font-extrabold text-white">Seus convites</h1>
        <p role="alert" className="mt-3 text-sm text-zinc-300">{MSG_LOGIN_TROCADO}</p>
        <Button
          variant="outline"
          size="sm"
          className="mt-4"
          onClick={() => window.location.reload()}
        >
          Continuar com o login atual
        </Button>
      </Coluna>
    );
  }

  if (estado.fase === "sem_sessao") {
    return (
      <Coluna>
        <h1 className="text-2xl font-extrabold text-white">Seus convites</h1>
        <p className="mt-3 text-sm text-zinc-300">
          Para ver e aceitar um convite, abra o link que chegou no seu e-mail. Ele entra direto nesta tela.
        </p>
        <p className="mt-2 text-sm text-zinc-500">
          O link vale por pouco tempo. Se ele já venceu, peça à academia para reenviar o convite, ou receba um
          link de acesso pelo e-mail do convite.
        </p>
        <div className="mt-6">
          <PedirLinkDeAcesso idBase="convites" />
        </div>
      </Coluna>
    );
  }

  const { definirSenha: falta, recuperar, convites } = estado;

  const avisoDa = (linha: string) =>
    aviso && aviso.linha === linha ? (
      <p role={aviso.tipo === "erro" ? "alert" : "status"}
        className={`mt-3 text-sm ${aviso.tipo === "erro" ? "text-red-400" : "text-emerald-400"}`}>
        {aviso.texto}
      </p>
    ) : null;

  const aceitar = (c: MeuConvite) =>
    executar(async () => {
      let res!: Resultado;
      let incerto = false;
      await gravando(async () => {
        res = await aceitarConvite(c.convite_id, c.academia_id, c.papel);
        // Resposta perdida: repete o aceite até uma resposta definitiva. Sem
        // ela (ainda sem conexão), fica incerto. Recusa que pede conferência:
        // meu_convite_aceito decide.
        if (!res.sucesso) {
          const definitiva =
            res.hint === null
              ? await retomarAceite(c.convite_id, c.academia_id, c.papel)
              : await decidirRecusaDoAceite(c.convite_id, c.academia_id, res);
          if (definitiva === null) {
            incerto = true;
            return { academiaId: c.academia_id, conviteId: c.convite_id, incerto: true };
          }
          res = definitiva;
        }
        return res.sucesso && !res.sessaoRenovada ? { academiaId: c.academia_id } : null;
      });
      if (incerto) {
        if (viva.current) {
          setPendente({ tipo: "incerto", academiaId: c.academia_id, conviteId: c.convite_id, nome: c.academia_nome });
        }
        return;
      }
      if (res.sucesso) {
        if (!viva.current) return;
        if (res.sessaoRenovada) {
          aoAceitar(c.academia_id);
        } else {
          await carregar(true);
          setPendente({ tipo: "aceite", academiaId: c.academia_id, nome: c.academia_nome });
        }
        return;
      }
      if (tratarSemSessao(res)) return;
      if (res.hint === "academia_suspensa") {
        await suspensaNoBanco(c, res.mensagem);
        return;
      }
      if (res.hint === "senha_pendente") {
        geracao.current++;
        setEstado((e) => (e.fase === "pronto" ? { ...e, definirSenha: true } : e));
      }
      if (res.hint === "convite_invalido" || res.hint === "convite_mudou") {
        // O convite sai da lista ou volta com o papel novo: o aviso vai para
        // o topo, e um novo aceite precisa de outro clique.
        await carregar(true);
        setAviso({ linha: "geral", tipo: "erro", texto: res.mensagem });
        return;
      }
      setAviso({ linha: c.convite_id, tipo: "erro", texto: res.mensagem });
    });

  // O banco confirmou a academia suspensa: as ações saem da linha antes de
  // reler a lista, e ficam fora se a releitura falhar.
  // Suspensão confirmada pelo servidor: os convites da academia ficam sem
  // ações antes da releitura, que pode falhar e manter a tela anterior.
  const marcarSuspensa = (academiaId: string) => {
    setRecusando(null);
    geracao.current++;
    setEstado((e) =>
      e.fase === "pronto"
        ? { ...e, convites: e.convites.map((x) => (x.academia_id === academiaId ? { ...x, academia_ativa: false } : x)) }
        : e,
    );
  };

  const suspensaNoBanco = async (c: MeuConvite, mensagem: string) => {
    marcarSuspensa(c.academia_id);
    await carregar(true);
    setAviso({ linha: c.convite_id, tipo: "erro", texto: mensagem });
  };

  // Aceite deste convite sem desfecho: ele ainda pode ser repetido (aqui ou
  // pelo painel, ao voltar pelo histórico), e uma recusa no meio perderia a
  // última intenção da pessoa. A recusa espera a tentativa se resolver.
  const aceiteIncertoDe = (c: MeuConvite) => pendente?.tipo === "incerto" && pendente.conviteId === c.convite_id;

  const recusar = (c: MeuConvite) =>
    executar(async () => {
      if (aceiteIncertoDe(c)) {
        setRecusando(null);
        return;
      }
      const res = await recusarConvite(c.convite_id, c.papel);
      setRecusando(null);
      if (tratarSemSessao(res)) return;
      if (!res.sucesso && res.hint === "academia_suspensa") {
        await suspensaNoBanco(c, res.mensagem);
        return;
      }
      if (res.sucesso || res.hint === "convite_invalido" || res.hint === "convite_mudou") {
        // convite_mudou: a lista volta com o papel novo, e recusar pede outra
        // confirmação.
        await carregar(true);
        setAviso({
          linha: "geral",
          tipo: res.sucesso ? "ok" : "erro",
          texto: res.sucesso ? `Convite de ${c.academia_nome} recusado.` : res.mensagem,
        });
        return;
      }
      setAviso({ linha: c.convite_id, tipo: "erro", texto: res.mensagem });
    });

  // Resposta perdida da senha: decide pela prova no banco. "desta": salva
  // (renova); "outra": outra aba desta sessão criou a senha; "trocada": o
  // login mudou em outra aba. null: ainda sem prova (a tentativa pode chegar).
  const decidirSenhaPerdida = async (operacao: string, sessaoId?: string): Promise<Resultado | null> => {
    const gravada = await senhaGravada(operacao, sessaoId).catch(() => null);
    if (gravada === null) return null;
    if (gravada === "desta") return { sucesso: true, sessaoRenovada: await renovarSessao().catch(() => false) };
    return recusaComHint(gravada === "outra" ? "senha_ja_definida" : "sessao_trocada");
  };

  // Desfecho definitivo da senha (resposta, ou prova conferida).
  const aplicarSenha = (res: Resultado) => {
    if (res.sucesso) {
      // Descarta qualquer carga em andamento, que ainda veria a marca antiga.
      geracao.current++;
      setEstado((e) => (e.fase === "pronto" ? { ...e, definirSenha: false } : e));
      if (!res.sessaoRenovada) {
        setPendente({ tipo: "senha" });
        return;
      }
      setPendente(null);
      setAviso({
        linha: "geral",
        tipo: "ok",
        texto: convites.length
          ? "Senha salva. Agora é só aceitar o convite."
          : recuperar
            ? "Senha salva. Seu acesso à equipe voltou."
            : "Senha salva.",
      });
      return;
    }
    if (tratarSemSessao(res)) return;
    if (res.hint === "senha_ja_definida") {
      // Outra aba desta sessão criou a senha: a conta já tem senha.
      geracao.current++;
      setEstado((e) => (e.fase === "pronto" ? { ...e, definirSenha: false } : e));
      setAviso({ linha: "geral", tipo: "erro", texto: res.mensagem });
      return;
    }
    // Login com senha (não pelo link): a concluir-senha recusa. Diz como chegar pelo link.
    const texto =
      res.hint === "convite_exige_link"
        ? "Para criar a senha, entre pelo link de acesso do e-mail: saia e use \"Receber um link de acesso\" na tela de login."
        : res.mensagem;
    setAviso({ linha: "senha", tipo: "erro", texto });
  };

  const salvarSenha = (senha: string) => executarSenha(() => gravarSenha(senha));

  // Código do segundo fator: verifica na sessão da tela e reenvia a senha
  // guardada, na mesma ação (os botões seguem travados).
  const confirmarFator = (codigo: string, fatorId?: string) =>
    executarSenha(async () => {
      const senha = senhaEsperandoFator;
      if (senha === null) return;
      const v = await verificarSegundoFator(codigo, estado.sessaoId, fatorId);
      if (!viva.current || loginTrocado.current) return;
      if (!v.sucesso) {
        // A lista da tela estava desatualizada (falhou ao carregar, ou mudou):
        // passa a oferecer as opções lidas agora, com a senha ainda guardada.
        if (v.fatores) setFatores(v.fatores);
        setAviso({ linha: "fator", tipo: "erro", texto: v.mensagem });
        return;
      }
      setSenhaEsperandoFator(null);
      await gravarSenha(senha);
    });

  const gravarSenha = async (senha: string) => {
      let res!: Resultado;
      let incerta = null as Extract<Pendente, { tipo: "senha_incerta" }> | null;
      await gravando(async () => {
        // Só pela sessão que abriu a tela: com o login trocado em outra aba,
        // nada é enviado (sessao_trocada).
        res = await definirSenha(senha, estado.sessaoId);
        // Resposta perdida: só a prova desta operação (gravada junto com a
        // senha) confirma. A prova de outra operação da sessão (outra aba)
        // encerra esta como recusada. Sem prova, a tentativa pode ainda
        // chegar ao banco, e nada nesta sessão a ordena contra outra senha:
        // não se repete nem se pede outra (senha_incerta).
        if (!res.sucesso && res.hint === null && res.operacao) {
          const decidido = await decidirSenhaPerdida(res.operacao, res.sessaoId);
          if (decidido === null) {
            incerta = { tipo: "senha_incerta", operacao: res.operacao, ...(res.sessaoId ? { sessaoId: res.sessaoId } : {}) };
            const daTentativa = res.sessaoId ?? estado.sessaoId;
            return { incerto: true, ...(daTentativa ? { sessaoId: daTentativa } : {}) };
          }
          res = decidido;
        }
        return res.sucesso && !res.sessaoRenovada ? {} : null;
      });
      if (incerta) {
        if (viva.current) setPendente(incerta);
        return;
      }
      if (!res.sucesso && res.hint === "mfa_necessario") {
        // Nada foi gravado: pede o código e reenvia a mesma senha.
        const lista = await listarFatoresDoApp().catch(() => []);
        if (!viva.current) return;
        setFatores(lista);
        setSenhaEsperandoFator(senha);
        return;
      }
      aplicarSenha(res);
  };

  // Senha incerta: confere de novo a prova no banco, sem reenviar a senha.
  // Sem a operação (pendência de outra montagem ou de antes de recarregar),
  // qualquer prova valendo desta sessão encerra a incerteza (o banco recusa
  // as outras operações enquanto ela vale).
  const reconferirSenha = (p: Extract<Pendente, { tipo: "senha_incerta" }>) =>
    executarSenha(async () => {
      let res = null as Resultado | null;
      await gravando(async () => {
        if (p.operacao) res = await decidirSenhaPerdida(p.operacao, p.sessaoId);
        else if (await senhaResolvida(estado.sessaoId).catch(() => false)) {
          res = { sucesso: true, sessaoRenovada: await renovarSessao().catch(() => false) };
        }
        const daTentativa = p.sessaoId ?? estado.sessaoId;
        if (res === null) return { incerto: true, ...(daTentativa ? { sessaoId: daTentativa } : {}) };
        return res.sucesso && !res.sessaoRenovada ? {} : null;
      });
      if (!viva.current) return;
      if (res === null) {
        setAviso({
          linha: "pendente",
          tipo: "erro",
          texto: "A senha ainda não aparece como salva. Confira de novo em instantes, ou peça um link novo.",
        });
        return;
      }
      setPendente(null);
      aplicarSenha(res);
    });

  // Senha incerta: o link do convite já foi usado. Lê o e-mail da sessão da
  // tela e entrega ao painel, que sai de todos os aparelhos por ela e só
  // então manda o link novo (antes, a gravação atrasada podia apagar o token
  // dele). Tela fechada ou login trocado no meio: para.
  const pedirLinkNovo = () =>
    executar(async () => {
      const sessao = estado.sessaoId;
      const res = await emailDaSessao(sessao);
      if (!viva.current || loginTrocado.current) return;
      if (!res.sucesso) {
        setAviso({ linha: "pendente", tipo: "erro", texto: res.mensagem });
        return;
      }
      aoRecuperarSenha?.(res.email, sessao);
    });

  // Renova de novo, sem repetir a senha nem o aceite. No aceite incerto,
  // repete o aceite até uma resposta definitiva.
  const retomar = (p: Exclude<Pendente, { tipo: "senha_incerta" }>) =>
    executar(async () => {
      const academiaId = p.tipo === "senha" ? undefined : p.academiaId;
      let fim = "falhou" as "renovou" | "falhou" | "nao_gravado" | "incerto";
      let recusa = "";
      let hintDaRecusa: string | null = null;
      await gravando(async () => {
        if (p.tipo === "incerto") {
          const res = await retomarAceite(p.conviteId, p.academiaId);
          if (res === null) {
            fim = "incerto";
            return { academiaId, conviteId: p.conviteId, incerto: true };
          }
          if (!res.sucesso) {
            fim = "nao_gravado";
            recusa = res.mensagem;
            hintDaRecusa = res.hint;
            return null;
          }
          fim = res.sessaoRenovada ? "renovou" : "falhou";
        } else {
          fim = (await renovarSessao(academiaId)) ? "renovou" : "falhou";
        }
        return fim === "renovou" ? null : { academiaId };
      });
      if (!viva.current) return;
      if (fim === "incerto") {
        setAviso({ linha: "pendente", tipo: "erro", texto: "A conexão ainda não voltou. Tente de novo em instantes." });
        return;
      }
      if (fim === "nao_gravado") {
        setPendente(null);
        // Como no aceite: suspensão confirmada tira as ações antes de reler.
        if (hintDaRecusa === "academia_suspensa" && academiaId) marcarSuspensa(academiaId);
        await carregar(true);
        setAviso({ linha: "geral", tipo: "erro", texto: recusa });
        return;
      }
      if (fim === "falhou") {
        if (p.tipo === "incerto") setPendente({ tipo: "aceite", academiaId: p.academiaId, nome: p.nome });
        setAviso({ linha: "pendente", tipo: "erro", texto: "Ainda não foi possível atualizar a sessão." });
        return;
      }
      setPendente(null);
      if (academiaId) {
        aoAceitar(academiaId);
        return;
      }
      setAviso({
        linha: "geral",
        tipo: "ok",
        texto: convites.length ? "Senha salva. Agora é só aceitar o convite." : "Senha salva.",
      });
    });

  const textoDoBloqueio = (p: Pendente) => {
    switch (p.tipo) {
      case "incerto":
        return {
          frase: `A conexão caiu durante o aceite do convite${p.nome ? ` de ${p.nome}` : ""}, e não deu para saber se ele foi gravado.`,
          nota: "Com a conexão de volta, tente de novo: um aceite já gravado não é feito duas vezes, e a sessão é atualizada.",
        };
      case "senha_incerta":
        return {
          frase: "A conexão caiu ao salvar a senha, e não deu para saber se ela foi gravada.",
          nota: "Para não ficar com duas senhas em disputa, esta sessão não salva outra. Com a conexão de volta, confira de novo. Se a senha não aparecer, peça um link novo: ele chega no seu e-mail, e esta sessão termina em todos os aparelhos.",
        };
      case "aceite":
        return {
          frase: `${p.nome ? `Convite de ${p.nome}` : "Convite"} aceito, mas a sua sessão ainda não foi atualizada para abrir a academia.`,
          nota: "Se não der certo, saia e entre de novo com o seu e-mail e a sua senha.",
        };
      case "senha":
        return {
          frase: "Senha salva, mas a sua sessão ainda não foi atualizada. Atualize antes de aceitar o convite.",
          nota: "Se não der certo, recarregue a página.",
        };
    }
  };
  const bloqueio = pendente && textoDoBloqueio(pendente);
  const bloqueioPendente = pendente && bloqueio && (
    <div role="alert" className="mb-8 border-l-2 border-red-500 pl-4">
      <p className="text-sm text-zinc-200">{bloqueio.frase}</p>
      {pendente.tipo === "senha_incerta" ? (
        <div className="mt-3 flex flex-wrap gap-3">
          <Button size="sm" variant="outline" disabled={ocupado} onClick={() => reconferirSenha(pendente)}>
            Conferir de novo
          </Button>
          {aoRecuperarSenha && (
            <Button size="sm" variant="outline" disabled={ocupado} onClick={pedirLinkNovo}>
              Receber um link novo
            </Button>
          )}
        </div>
      ) : (
        <Button size="sm" variant="outline" className="mt-3" disabled={ocupado} onClick={() => retomar(pendente)}>
          {pendente.tipo === "incerto" ? "Tentar de novo" : "Atualizar a sessão"}
        </Button>
      )}
      <p className="mt-2 text-xs text-zinc-500">{bloqueio.nota}</p>
      {avisoDa("pendente")}
    </div>
  );

  // Com o segundo fator pedido, o código no lugar do formulário da senha.
  const formDaSenha =
    senhaEsperandoFator !== null ? (
      <FormFator ocupado={ocupado} fatores={fatores} erroDoServidor={aviso?.linha === "fator" ? aviso.texto : null}
        aoEditar={() => { if (aviso?.linha === "fator") setAviso(null); }} aoConfirmar={confirmarFator}
        aoVoltar={() => { setSenhaEsperandoFator(null); setAviso(null); }} />
    ) : (
      <FormSenha ocupado={ocupado} erroDoServidor={aviso?.linha === "senha" ? aviso.texto : null}
        aoEditar={() => { if (aviso?.linha === "senha") setAviso(null); }} aoSalvar={salvarSenha} />
    );

  const listaDeConvites =
    convites.length === 0 ? (
      <p className="text-sm text-zinc-300">Nenhum convite pendente para o seu e-mail.</p>
    ) : (
      <ul className="divide-y divide-zinc-800" aria-label="Convites pendentes">
        {convites.map((c) => (
          <li key={c.convite_id} className="py-6 first:pt-0">
            <p className="text-2xl font-extrabold leading-tight tracking-tight text-white sm:text-3xl">
              {c.academia_nome} quer você na equipe como {PAPEL_NA_FRASE[c.papel] ?? c.papel}.
            </p>
            <p className="mt-2 text-sm text-zinc-400">
              O convite vale até {DIA_E_MES.format(new Date(c.expira_em))}.
            </p>
            {!c.academia_ativa ? (
              // O banco recusa aceite e recusa com academia_suspensa.
              <p className="mt-4 text-sm text-zinc-300">
                A assinatura de {c.academia_nome} está suspensa. O convite só pode ser respondido quando ela voltar.
              </p>
            ) : recusando === c.convite_id ? (
              <p className="mt-4 flex flex-wrap items-baseline gap-4 text-sm text-zinc-300">
                Recusar o convite de {c.academia_nome}?
                <button type="button" autoFocus className={`${acaoTexto} text-red-400 hover:text-red-300`}
                  disabled={ocupado || aceiteIncertoDe(c)} aria-label={`Confirmar a recusa do convite de ${c.academia_nome}`}
                  onClick={() => recusar(c)}>
                  Recusar
                </button>
                <button type="button" className={acaoTexto} disabled={ocupado} onClick={() => setRecusando(null)}>
                  Voltar
                </button>
              </p>
            ) : (
              <div className="mt-4 flex flex-wrap items-center gap-5">
                <Button disabled={ocupado || falta || pendente !== null} aria-label={`Aceitar o convite de ${c.academia_nome}`}
                  onClick={() => aceitar(c)}>
                  Aceitar convite
                </Button>
                <button type="button" className={acaoTexto} disabled={ocupado || aceiteIncertoDe(c)}
                  aria-label={`Recusar o convite de ${c.academia_nome}`}
                  onClick={() => { setAviso(null); setRecusando(c.convite_id); }}>
                  Recusar
                </button>
              </div>
            )}
            {c.academia_ativa && falta && <p className="mt-2 text-xs text-zinc-500">Crie sua senha primeiro.</p>}
            {c.academia_ativa && aceiteIncertoDe(c) && (
              <p className="mt-2 text-xs text-zinc-500">O aceite deste convite ainda não teve resposta. Resolva acima antes de recusar.</p>
            )}
            {c.academia_ativa && pendente?.tipo === "senha" && (
              <p className="mt-2 text-xs text-zinc-500">Atualize a sessão primeiro.</p>
            )}
            {avisoDa(c.convite_id)}
          </li>
        ))}
      </ul>
    );

  return (
    <Coluna>
      <h1 className="mb-8 text-sm font-semibold text-zinc-400">Seus convites</h1>
      {bloqueioPendente}
      {avisoDa("geral")}
      {(falta || pendente?.tipo === "senha_incerta") && recuperar && convites.length === 0 ? (
        // Vínculo já aceito, sem convite: só a senha nova.
        <section className="mt-4">
          <h2 className="mb-2 text-lg font-bold text-white">Crie uma senha nova</h2>
          <p className="mb-4 text-sm text-zinc-400">
            Sua senha foi trocada fora do painel, e o acesso à equipe fica parado até você criar uma senha nova por aqui.
          </p>
          {pendente?.tipo === "senha_incerta" ? (
            <p className="text-sm text-zinc-400">A senha é criada pelo link novo do e-mail.</p>
          ) : (
            formDaSenha
          )}
        </section>
      ) : falta || pendente?.tipo === "senha_incerta" ? (
        <ol className="mt-4 space-y-10">
          <Etapa numero={1} titulo="Crie sua senha">
            {/* Senha incerta: outra senha nesta sessão poderia ser sobrescrita
                pela tentativa que ainda chegar ao banco. */}
            {pendente?.tipo === "senha_incerta" ? (
              <p className="text-sm text-zinc-400">A senha é criada pelo link novo do e-mail.</p>
            ) : (
              formDaSenha
            )}
          </Etapa>
          <Etapa numero={2} titulo="Aceite o convite">{listaDeConvites}</Etapa>
        </ol>
      ) : (
        <div className="mt-4">{listaDeConvites}</div>
      )}
      {/* Com a sessão pendente, o painel ainda não vê o que mudou: primeiro atualizar. */}
      <button type="button" className={`${acaoTexto} mt-10`} onClick={aoIrParaPainel}
        disabled={ocupado || pendente !== null}>
        Ir para o painel
      </button>
    </Coluna>
  );
};

const Coluna: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="max-w-xl">{children}</div>
);

const Etapa: React.FC<{ numero: number; titulo: string; children: React.ReactNode }> = ({ numero, titulo, children }) => (
  <li className="grid grid-cols-[2rem_1fr] gap-x-3">
    <span aria-hidden="true" className="text-2xl font-extrabold leading-none text-red-500">{numero}</span>
    <div>
      <h2 className="mb-4 text-lg font-bold text-white">{titulo}</h2>
      {children}
    </div>
  </li>
);

const FormSenha: React.FC<{
  ocupado: boolean;
  erroDoServidor: string | null;
  aoEditar: () => void;
  aoSalvar: (senha: string) => void;
}> = ({ ocupado, erroDoServidor, aoEditar, aoSalvar }) => {
  const [senha, setSenha] = useState("");
  const [confirmacao, setConfirmacao] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  // Um erro por vez: o da validação local, senão o do servidor.
  const mensagem = erro ?? erroDoServidor;
  const descricao = mensagem ? "convite-senha-ajuda convite-senha-erro" : "convite-senha-ajuda";
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (ocupado) return;
        const problema = validarSenha(senha, confirmacao);
        setErro(problema);
        aoEditar();
        if (!problema) aoSalvar(senha);
      }}
    >
      <div className="flex flex-wrap gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="convite-senha">Senha</Label>
          <Input id="convite-senha" type="password" autoComplete="new-password" value={senha} disabled={ocupado}
            aria-invalid={mensagem ? true : undefined} aria-describedby={descricao}
            onChange={(e) => { setSenha(e.target.value); setErro(null); aoEditar(); }} className="w-56 max-w-full" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="convite-senha-confirmacao">Repita a senha</Label>
          <Input id="convite-senha-confirmacao" type="password" autoComplete="new-password" value={confirmacao}
            disabled={ocupado} aria-invalid={mensagem ? true : undefined} aria-describedby={descricao}
            onChange={(e) => { setConfirmacao(e.target.value); setErro(null); aoEditar(); }} className="w-56 max-w-full" />
        </div>
      </div>
      <p id="convite-senha-ajuda" className="text-xs text-zinc-500">
        Pelo menos 8 caracteres. É com ela que você entra no painel.
      </p>
      {mensagem && <p id="convite-senha-erro" role="alert" className="text-sm text-red-400">{mensagem}</p>}
      <Button type="submit" disabled={ocupado}>Salvar senha</Button>
    </form>
  );
};

const FormFator: React.FC<{
  ocupado: boolean;
  fatores: FatorDoApp[];
  erroDoServidor: string | null;
  aoEditar: () => void;
  aoConfirmar: (codigo: string, fatorId?: string) => void;
  aoVoltar: () => void;
}> = ({ ocupado, fatores, erroDoServidor, aoEditar, aoConfirmar, aoVoltar }) => {
  const [codigo, setCodigo] = useState("");
  const escolher = fatores.length > 1;
  const [fatorId, setFatorId] = useState<string | undefined>(undefined);
  const [erro, setErro] = useState<string | null>(null);
  const mensagem = erro ?? erroDoServidor;
  const descricao = mensagem ? "convite-fator-ajuda convite-fator-erro" : "convite-fator-ajuda";
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (ocupado) return;
        const limpo = codigo.replace(/\s/g, "");
        const problema =
          escolher && !fatorId
            ? "Escolha o app autenticador que gerou o código."
            : /^\d{6}$/.test(limpo)
              ? null
              : "Digite os 6 números do app autenticador.";
        setErro(problema);
        aoEditar();
        if (!problema) aoConfirmar(limpo, escolher ? fatorId : undefined);
      }}
    >
      {escolher && (
        <fieldset className="space-y-1.5">
          <legend className="mb-1 text-sm font-medium">Qual app gerou o código?</legend>
          {fatores.map((f) => (
            <label key={f.id} className="flex items-center gap-2 text-sm text-zinc-300">
              <input type="radio" name="convite-fator-app" value={f.id} checked={fatorId === f.id} disabled={ocupado}
                onChange={() => { setFatorId(f.id); setErro(null); aoEditar(); }} className="accent-red-500" />
              {f.nome}
            </label>
          ))}
        </fieldset>
      )}
      <div className="space-y-1.5">
        <Label htmlFor="convite-fator">Código do app autenticador</Label>
        <Input id="convite-fator" inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={codigo}
          disabled={ocupado} aria-invalid={mensagem ? true : undefined} aria-describedby={descricao}
          onChange={(e) => { setCodigo(e.target.value); setErro(null); aoEditar(); }} className="w-40" />
      </div>
      <p id="convite-fator-ajuda" className="text-xs text-zinc-500">
        Sua conta usa verificação em duas etapas. A senha que você digitou é salva depois do código.
      </p>
      {mensagem && <p id="convite-fator-erro" role="alert" className="text-sm text-red-400">{mensagem}</p>}
      <div className="flex flex-wrap items-center gap-5">
        <Button type="submit" disabled={ocupado}>Verificar e salvar a senha</Button>
        <button type="button" disabled={ocupado} onClick={aoVoltar}
          className="text-sm text-zinc-400 underline-offset-4 hover:text-white hover:underline disabled:opacity-50">
          Digitar outra senha
        </button>
      </div>
    </form>
  );
};
