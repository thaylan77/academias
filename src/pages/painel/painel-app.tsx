import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AcademiaDoMembro,
  CAMINHO_CONVITES,
  ResultadoEntrada,
  SecaoPainel,
  caminhoPainel,
  ehCaminhoDeConvites,
  entrarNoPainel,
  escolherAcademia,
  guardarAcademia,
  itensDoMenu,
  lerAcademiaGuardada,
  lerCaminhoPainel,
  listarMinhasAcademias,
  observarSessao,
  papelPodeVer,
  sairDoPainel,
  usuarioDaSessao,
} from "../../lib/painel";
import {
  aceiteNaAba,
  avisoDoLinkNovo,
  emailDaSessao,
  enviarLinkPara,
  listarMeusConvites,
  renovarSeFaltar,
  renovarSessao,
  pendenciaDaSenha,
} from "../../lib/convites";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../../components/ui/card";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { Alert, AlertDescription } from "../../components/ui/alert";
import { Badge } from "../../components/ui/badge";
import { Shield, LogOut, Building2 } from "lucide-react";
import { AlunosSecao } from "./alunos";
import { TurmasSecao } from "./turmas";
import { CobrancasSecao } from "./cobrancas";
import { MatriculasSecao } from "./matriculas";
import { GraduacoesSecao } from "./graduacoes";
import { EquipeSecao } from "./equipe";
import { PedirLinkDeAcesso } from "./pedir-link";
import { ConvitesTela, ModoDeSair, RenovacaoQueFalta, concluirRenovacao } from "./convites";
import { PainelContexto, PainelContextoValor } from "./contexto";

const ROTULO_PAPEL: Record<AcademiaDoMembro["papel"], string> = {
  dono: "Dono",
  admin: "Administração",
  professor: "Professor",
  recepcao: "Recepção",
};


// Caminho atual do navegador, atualizado por navegação do painel e pelo voltar/avançar.
// `substituir` corrige o endereço sem criar entrada no histórico; o estado acompanha
// sempre a URL, senão uma navegação seguinte para o caminho antigo não redesenha.
function usarCaminho(): [string, (novo: string) => void, (novo: string) => void] {
  const [caminho, setCaminho] = useState(window.location.pathname);
  useEffect(() => {
    const aoVoltar = () => setCaminho(window.location.pathname);
    window.addEventListener("popstate", aoVoltar);
    return () => window.removeEventListener("popstate", aoVoltar);
  }, []);
  const navegar = useCallback((novo: string) => {
    if (novo !== window.location.pathname) window.history.pushState({}, "", novo);
    setCaminho(novo);
  }, []);
  const substituir = useCallback((novo: string) => {
    if (novo !== window.location.pathname) window.history.replaceState({}, "", novo);
    setCaminho(novo);
  }, []);
  return [caminho, navegar, substituir];
}

// Clique com o botão do meio ou com Ctrl/Cmd/Shift abre em outra aba: deixa o navegador agir.
function ehCliqueSimples(e: React.MouseEvent): boolean {
  return e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
}

type Estado =
  | { fase: "carregando" }
  // `linkPara` e `erroDoLink`: a saída global da senha incerta deu certo,
  // mas o link novo não foi; a tela de login oferece reenviar.
  | { fase: "login"; aviso?: string; linkPara?: string; erroDoLink?: string }
  // Há sessão guardada, mas não deu para confirmá-la ou carregar as academias
  // (rede, Auth fora do ar): nada de dados, nem de formulário fingindo que saiu.
  | { fase: "falha_ao_carregar" }
  // `global` e `linkPara`: a saída que falhou era a da senha incerta; a nova
  // tentativa repete a mesma saída e só então manda o link.
  | { fase: "falha_ao_sair"; global?: true; linkPara?: string; sessaoEsperada?: string }
  // Saída global da sessão da senha incerta com o login já trocado em outra
  // aba: nada foi revogado.
  | { fase: "login_trocado" }
  // Há sessão, mas o login não é da equipe de nenhuma academia: quem chegou
  // por um convite e ainda não aceitou, ou quem foi desativado.
  | { fase: "sem_equipe" }
  // Saiu de /painel/convites com a senha salva ou o convite aceito, mas a
  // sessão ainda não vale para os vínculos afetados: o painel só abre depois
  // de renovar (`academiaId`: o vínculo aceito; sem ele, todos).
  | {
      fase: "sessao_pendente";
      academiaId?: string;
      conviteId?: string;
      incerto?: true;
      tentouDeNovo?: true;
      /** Senha incerta: o link novo sendo enviado, ou a falha ao enviar. */
      enviandoLink?: true;
      /** Senha incerta: a sessão da tentativa (o link e a saída vão por ela). */
      sessaoId?: string;
      erroDoLink?: string;
    }
  | { fase: "pronto"; academias: AcademiaDoMembro[] };

export const PainelApp: React.FC = () => {
  const [estado, setEstado] = useState<Estado>({ fase: "carregando" });
  const [caminho, navegar, substituir] = usarCaminho();
  // Cada carga de academias tem um número; resposta de carga antiga (de outro
  // usuário, ou de antes de sair) é descartada.
  const geracao = useRef(0);
  const usuarioAtual = useRef<string | null | undefined>(undefined);
  const sessaoAtual = useRef<string | null | undefined>(undefined);
  // Quantas vezes outra sessão entrou neste navegador (descarta a saída antiga).
  const trocasDeSessao = useRef(0);
  // Saída em andamento, pela sessão que a começou (o valor de
  // trocasDeSessao): outra sessão que assume o painel começa a sua própria
  // saída. Ref para a trava síncrona; estado para a tela.
  const saidaEmCurso = useRef<number | null>(null);
  const [saidaEmAndamento, setSaidaEmAndamento] = useState(false);
  // Usuário que a tentativa do formulário está gravando agora: o SIGNED_IN
  // dele é da própria tentativa, não de outra aba.
  const publicando = useRef<string | null>(null);

  // Número de convites pendentes do login, para o link no cabeçalho.
  const [convitesPendentes, setConvitesPendentes] = useState(0);
  // Convite aceito: a tela espera a carga que abre a academia.
  const [abrindoAceita, setAbrindoAceita] = useState(false);
  // O Sair que a tela de convites pede para o cabeçalho (undefined: ela
  // ainda não conferiu a senha).
  const [modoDaTela, setModoDaTela] = useState<ModoDeSair | undefined>(undefined);
  const emConvites = ehCaminhoDeConvites(caminho);
  // Última gravação da tela de convites (senha, aceite, nova renovação), com o
  // login que a fez: ao sair da rota, o painel espera por ela.
  const gravacao = useRef<{ login: string | null | undefined; fim: Promise<RenovacaoQueFalta> } | null>(null);
  // Saída dos convites que não relê: a do próprio aceite (que já carregou e
  // abre a academia aceita) e a do Sair (que decide sozinho o que mostrar).
  const saidaSemRecarga = useRef(false);
  // Saída (signOut) em andamento: nenhuma carga ou navegação disparada por um
  // aceite ou pela troca de rota vale até ela terminar.
  const saindo = useRef(false);
  // A última saída falhou (a sessão pode ter ficado): nenhuma releitura, por
  // nenhuma rota (Voltar e Avançar inclusive), até um Sair dar certo.
  const saidaFalhou = useRef(false);
  const estavaEmConvites = useRef(emConvites);

  // `alvo`: academia a abrir quando a carga terminar (a do convite recém-aceito).
  // Antes das academias: senha desta sessão sem resposta (marca no
  // navegador, que sobrevive à recarga), o painel não abre e só oferece o
  // link novo. Senão, vínculo que ainda não vale para o token (aceite ou
  // senha gravados com a renovação perdida) faz renovar antes de ler; quem
  // diz é o banco (renovarSeFaltar).
  const carregar = useCallback((alvo?: string) => {
    const minha = ++geracao.current;
    return pendenciaDaSenha()
      .then(async (senha): Promise<Estado | null> => {
        // A sessão vem da mesma leitura que achou a pendência.
        if (senha) return { fase: "sessao_pendente", incerto: true, ...(senha.sessaoId ? { sessaoId: senha.sessaoId } : {}) };
        // Aceite desta aba sem desfecho (a página recarregou com ele a
        // caminho): repetir o aceite decide, antes de ler as academias.
        const aceite = await aceiteNaAba();
        if (aceite) {
          const fim = await concluirRenovacao({ ...aceite, incerto: true });
          if (fim === "incerto") return { fase: "sessao_pendente", ...aceite, incerto: true };
          if (fim === "falhou") return { fase: "sessao_pendente", academiaId: aceite.academiaId };
        }
        // Vínculo que ainda não vale para o token: renova antes de ler; sem
        // conexão para renovar, pede para atualizar a sessão.
        if (!(await renovarSeFaltar())) return { fase: "sessao_pendente" };
        return null;
      })
      .then(async (pendente): Promise<Estado> => {
        if (pendente) return pendente;
        const academias = await listarMinhasAcademias();
        if (academias.length) return { fase: "pronto", academias };
        return (await usuarioDaSessao()) ? { fase: "sem_equipe" } : { fase: "login" };
      })
      .then((novo) => {
        if (minha !== geracao.current || saindo.current || saidaFalhou.current) return;
        const aceita = alvo && novo.fase === "pronto" ? novo.academias.find((a) => a.academia_id === alvo) : undefined;
        if (aceita) {
          if (ehCaminhoDeConvites(window.location.pathname)) saidaSemRecarga.current = true;
          guardarAcademia(aceita.slug);
          navegar(caminhoPainel(aceita.slug));
        } else if (alvo) {
          if (ehCaminhoDeConvites(window.location.pathname)) saidaSemRecarga.current = true;
          navegar("/painel");
        }
        setEstado(novo);
      })
      .catch(() => {
        if (minha !== geracao.current) return;
        setEstado({ fase: "falha_ao_carregar" });
      });
  }, [navegar]);

  // Convites pendentes do login: só um aviso no cabeçalho, e falha não atrapalha.
  useEffect(() => {
    if (estado.fase !== "pronto" && estado.fase !== "sem_equipe") {
      setConvitesPendentes(0);
      return;
    }
    let vale = true;
    listarMeusConvites()
      .then((lista) => {
        if (vale) setConvitesPendentes(lista.length);
      })
      .catch(() => {
        if (vale) setConvitesPendentes(0);
      });
    return () => {
      vale = false;
    };
    // Sair de /painel/convites relê: o login pode ter recusado ou aceitado lá.
  }, [estado, emConvites]);

  useEffect(() => {
    carregar();
    return () => {
      geracao.current++;
    };
  }, [carregar]);

  // Saída de /painel/convites por qualquer caminho (botão, Voltar do
  // navegador, link): a senha ou um aceite podem ter mudado as academias, e a
  // lista de antes não vale. Espera a gravação em andamento do mesmo login
  // terminar e faz a renovação que ainda faltar: confirmada, relê; senão o
  // painel fica em sessao_pendente até renovar (ou sair). A nova carga também
  // invalida a do aceite em andamento, que então não navega mais. Durante um
  // Sair, nada disso roda.
  useEffect(() => {
    const estava = estavaEmConvites.current;
    estavaEmConvites.current = emConvites;
    if (!estava || emConvites) return;
    if (saindo.current || saidaFalhou.current) return;
    if (saidaSemRecarga.current) {
      saidaSemRecarga.current = false;
      return;
    }
    const minha = ++geracao.current;
    setEstado({ fase: "carregando" });
    // A gravação continua guardada até a sessão se confirmar: outra saída
    // (Voltar, Avançar, Voltar) espera a mesma gravação e renova de novo.
    const g = gravacao.current;
    const resolvida = () => {
      if (gravacao.current === g) gravacao.current = null;
      return true;
    };
    const preparar = async () => {
      if (!g) return true;
      if (g.login !== usuarioAtual.current) return resolvida();
      const falta = await g.fim.catch((): RenovacaoQueFalta => null);
      if (!falta) return resolvida();
      const fim = await concluirRenovacao(falta);
      if (fim === "ok") return resolvida();
      const sessaoId = fim === "incerto" && !falta.academiaId ? falta.sessaoId : undefined;
      if (minha === geracao.current) {
        setEstado({
          fase: "sessao_pendente",
          academiaId: falta.academiaId,
          ...(fim === "incerto" ? { conviteId: falta.conviteId, incerto: true as const } : {}),
          ...(sessaoId ? { sessaoId } : {}),
        });
      }
      return false;
    };
    void preparar().then((ok) => {
      if (ok && minha === geracao.current) void carregar();
    });
  }, [emConvites, carregar]);

  // Saída ou troca de login em outra aba: a tela não fica com academias,
  // papel e menu do usuário anterior.
  useEffect(
    () =>
      observarSessao((usuarioId, sessaoId) => {
        const anterior = usuarioAtual.current;
        const sessaoAnterior = sessaoAtual.current;
        usuarioAtual.current = usuarioId;
        sessaoAtual.current = sessaoId;
        if (anterior === undefined) return;
        // Outra sessão do mesmo login (link novo aberto em outra aba) também
        // conta: a pendência e a gravação da sessão anterior não são dela.
        const outraSessao = sessaoAnterior !== undefined && sessaoAnterior !== sessaoId;
        // Entrou outra sessão (não a saída): a saída em andamento não é dela.
        if (sessaoId !== null && sessaoAnterior !== sessaoId) {
          trocasDeSessao.current++;
          // A saída em andamento era da sessão anterior: a nova pode sair.
          setSaidaEmAndamento(false);
          saindo.current = false;
        }
        if (anterior === usuarioId && !outraSessao) return;
        if (usuarioId !== null && usuarioId === publicando.current) return;
        // Qualquer outra mudança (saída, ou entrada em outra aba) invalida a
        // carga e a tentativa de login em andamento.
        geracao.current++;
        gravacao.current = null;
        // A sessão da saída que falhou não é mais a deste aparelho.
        saidaFalhou.current = false;
        if (usuarioId === null) {
          setEstado({ fase: "login" });
          return;
        }
        setEstado({ fase: "carregando" });
        // Fora do callback do Auth: chamar o cliente dentro dele trava a fila de sessão.
        setTimeout(carregar, 0);
      }),
    [carregar]
  );

  // A URL mostra o que está na tela: sem slug (uma academia só, ou a guardada),
  // ganha o slug; seção que o papel não vê volta para o início.
  useEffect(() => {
    if (estado.fase !== "pronto") return;
    const { slug, secao, item } = lerCaminhoPainel(caminho);
    const escolha = escolherAcademia(estado.academias, slug, lerAcademiaGuardada());
    if (escolha.tipo !== "academia") return;
    const { academia } = escolha;
    const pode = papelPodeVer(academia.papel, secao);
    const correto = caminhoPainel(academia.slug, pode ? secao : "inicio", pode ? item : null);
    if (correto !== caminho) substituir(correto);
  }, [estado, caminho, substituir]);

  // `global`: encerra no servidor todas as sessões do login (senha incerta).
  // `aviso`: mostrado na tela de login (o link novo da senha incerta).
  // `linkPara`: depois da saída global da senha incerta, manda o link novo
  // para esse e-mail (só depois: a gravação atrasada já terminou ou é recusada).
  // Uma saída por vez, até o fim do envio do link: um clique repetido não
  // revoga de novo nem pede outro link (uma resposta atrasada de um segundo
  // envio sobrescreveria a do primeiro).
  const encerrar = async (escopo: "local" | "global", aviso?: string, sessaoEsperada?: string, linkPara?: string) => {
    const minha = trocasDeSessao.current;
    if (saidaEmCurso.current === minha) return;
    saidaEmCurso.current = minha;
    setSaidaEmAndamento(true);
    try {
      await encerrarUmaVez(escopo, aviso, sessaoEsperada, linkPara);
    } finally {
      // Só libera a trava se ainda for desta saída: a de uma sessão nova,
      // começada no meio, fica.
      if (saidaEmCurso.current === minha) {
        saidaEmCurso.current = null;
        setSaidaEmAndamento(false);
      }
    }
  };
  const encerrarUmaVez = async (escopo: "local" | "global", aviso?: string, sessaoEsperada?: string, linkPara?: string) => {
    saindo.current = true;
    geracao.current++;
    gravacao.current = null;
    const trocas = trocasDeSessao.current;
    let saiu: boolean | "sessao_trocada" = false;
    try {
      saiu = await sairDoPainel(escopo, sessaoEsperada);
    } finally {
      // Invalida também a carga que um aceite tenha começado durante a espera,
      // a não ser que outra sessão tenha assumido o painel no meio: a carga
      // dela é a que vale (e o observador já liberou o `saindo`).
      if (trocas === trocasDeSessao.current) {
        saindo.current = false;
        geracao.current++;
      }
    }
    // Outra sessão assumiu o painel durante a saída: a conclusão desta saída
    // não navega nem publica nada sobre ela.
    if (trocas !== trocasDeSessao.current) return;
    if (saiu === "sessao_trocada") {
      setEstado({ fase: "login_trocado" });
      return;
    }
    let link: Awaited<ReturnType<typeof enviarLinkPara>> | null = null;
    if (saiu && linkPara) {
      link = await enviarLinkPara(linkPara);
      if (trocas !== trocasDeSessao.current) return;
    }
    guardarAcademia(null);
    // Saindo de /painel/convites, a troca de rota não relê: falha_ao_sair
    // não pode virar uma carga que reabriria o painel com a sessão que ficou.
    if (ehCaminhoDeConvites(window.location.pathname)) saidaSemRecarga.current = true;
    navegar("/painel");
    // Se a sessão pode ter ficado guardada, não finge que saiu: esconde a
    // academia e pede nova tentativa (computador compartilhado da recepção).
    saidaFalhou.current = !saiu;
    setEstado(
      !saiu
        ? {
            fase: "falha_ao_sair",
            ...(escopo === "global" ? { global: true as const } : {}),
            ...(linkPara ? { linkPara } : {}),
            ...(sessaoEsperada ? { sessaoEsperada } : {}),
          }
        : link && !link.sucesso
          ? { fase: "login", linkPara: linkPara!, erroDoLink: link.mensagem }
          : { fase: "login", ...(link?.sucesso ? { aviso: avisoDoLinkNovo(link.email) } : aviso ? { aviso } : {}) }
    );
  };
  const sair = () => encerrar("local");
  const sairDeTodos = (aviso?: string, sessaoEsperada?: string) => encerrar("global", aviso, sessaoEsperada);
  // Senha incerta: sai de todos os aparelhos pela sessão da tentativa e só
  // então manda o link novo para o e-mail dela.
  const recuperarSenha = (email: string, sessaoEsperada?: string) =>
    encerrar("global", undefined, sessaoEsperada, email);
  // Tela de login: reenviar o link que falhou depois da saída.
  // A resposta só vale se nada assumiu o painel no meio (login pelo
  // formulário, outra sessão): senão é descartada.
  const reenviarLink = async (email: string) => {
    const minha = geracao.current;
    const link = await enviarLinkPara(email);
    if (minha !== geracao.current) return;
    setEstado((e) =>
      e.fase !== "login"
        ? e
        : link.sucesso
          ? { fase: "login", aviso: avisoDoLinkNovo(link.email) }
          : { fase: "login", linkPara: email, erroDoLink: link.mensagem }
    );
  };

  // Login pelo formulário. O resultado só vale se nada mudou enquanto ele
  // corria: nenhuma carga mais nova (saída, troca de usuário, outra tentativa)
  // e a sessão observada ainda é de quem entrou. Senão é descartado, e as
  // academias de um login não reaparecem depois de outro.
  const entrar = async (email: string, senha: string): Promise<ResultadoEntrada | null> => {
    const minha = ++geracao.current;
    const valida = () => minha === geracao.current;
    let res: ResultadoEntrada;
    try {
      res = await entrarNoPainel(email, senha, {
        podePublicar: (usuarioId) => {
          if (!valida()) return false;
          publicando.current = usuarioId;
          return true;
        },
        continuaValida: valida,
      });
    } finally {
      publicando.current = null;
    }
    // Recusa só mostra a mensagem, sem dados. Se a tentativa gravou a sessão
    // e não conseguiu desfazê-la, é saída que falhou: nada de cargas pendentes
    // nem de formulário fingindo que não há sessão.
    if (!res.sucesso) {
      if (res.sessaoPodeTerFicado) {
        geracao.current++;
        guardarAcademia(null);
        saidaFalhou.current = true;
        setEstado({ fase: "falha_ao_sair" });
        return null;
      }
      return res;
    }
    if (!valida()) return null;
    const observado = usuarioAtual.current;
    if (observado !== undefined && observado !== res.usuarioId) return null;
    // A lista do cliente isolado só decidiu publicar a sessão. O painel abre
    // pela carga normal: verificação da renovação e academias relidas depois
    // dela (carga mais nova, saída ou troca de login a descartam).
    await carregar();
    return res;
  };

  // A tela de convites tem a própria carga: não depende das academias do
  // painel (nem da falha ao carregá-las). A chave remonta a tela quando o
  // login muda (saída ou entrada em outra aba), sem sobrar convites de outro.
  if (emConvites && estado.fase !== "falha_ao_sair" && estado.fase !== "login_trocado") {
    const logado = estado.fase === "pronto" || estado.fase === "sem_equipe" || estado.fase === "sessao_pendente";
    // Login que abriu a tela: o aceite de um login não abre nada para outro.
    const doLogin = usuarioAtual.current;
    const anterior = gravacao.current;
    // Senha incerta: Sair revoga as sessões pela da tentativa; sem saber qual
    // é, ou com uma ação em andamento, não há Sair. Decide a tela; enquanto
    // ela não conferiu a senha, a pendência que a carga do painel achou.
    const doPainel: ModoDeSair =
      estado.fase === "sessao_pendente" && estado.incerto && !estado.academiaId
        ? estado.sessaoId
          ? { tipo: "global", sessaoId: estado.sessaoId }
          : { tipo: "nenhum" }
        : { tipo: "local" };
    const modo = modoDaTela ?? doPainel;
    const aoSairDaRota = !logado
      ? undefined
      : modo.tipo === "local"
        ? sair
        : modo.tipo === "global"
          ? () => void sairDeTodos(undefined, modo.sessaoId)
          : undefined;
    return (
      <Moldura aoSair={aoSairDaRota}>
        {abrindoAceita ? (
          <p className="text-sm text-zinc-500" role="status">Abrindo a academia...</p>
        ) : (
          <ConvitesTela
            key={String(doLogin)}
            // A saída da rota relê as academias (efeito acima).
            aoIrParaPainel={() => navegar("/painel")}
            aoGravar={(fim) => {
              gravacao.current = { login: doLogin, fim };
            }}
            // Saiu e voltou com uma gravação deste login ainda sem a sessão
            // confirmada: a tela nova espera por ela, sem começar outra.
            gravacaoAnterior={anterior && anterior.login === doLogin ? anterior.fim : undefined}
            aoRecuperarSenha={recuperarSenha}
            aoModoDeSair={setModoDaTela}
            aoAceitar={(academiaId) => {
              if (usuarioAtual.current !== doLogin || saindo.current) return;
              gravacao.current = null;
              setAbrindoAceita(true);
              void carregar(academiaId).finally(() => setAbrindoAceita(false));
            }}
          />
        )}
      </Moldura>
    );
  }

  if (estado.fase === "carregando") {
    return <p className="py-16 text-center text-sm text-zinc-500" role="status">Carregando o painel...</p>;
  }

  if (estado.fase === "sessao_pendente") {
    const { academiaId, conviteId, incerto, sessaoId } = estado;
    // Senha com a resposta perdida e sem prova: a tentativa pode ainda chegar
    // ao banco. Conferir de novo (só a prova no banco libera), ou a saída
    // global (que derruba a sessão dela) com o link de novo.
    const senhaIncerta = incerto && !academiaId;
    // O link do convite já foi usado: sai de todos os aparelhos pela sessão
    // da tentativa e só então manda um novo (a tela de login reenvia se falhar).
    // Tudo pela sessão da tentativa (guardada na pendência): o link vai para
    // o e-mail dela e a saída global revoga só ela (e as do mesmo login).
    const pedirLinkNovo = async () => {
      const minha = ++geracao.current;
      const daSessao = sessaoId ? { sessaoId } : {};
      setEstado({ fase: "sessao_pendente", incerto: true, enviandoLink: true, ...daSessao });
      const res = sessaoId
        ? await emailDaSessao(sessaoId)
        : { sucesso: false as const, mensagem: "Não foi possível enviar o link. Recarregue a página e tente de novo." };
      if (minha !== geracao.current) return;
      if (!res.sucesso) {
        setEstado({ fase: "sessao_pendente", incerto: true, erroDoLink: res.mensagem, ...daSessao });
        return;
      }
      await recuperarSenha(res.email, sessaoId);
    };
    // Sair com a senha incerta também é a saída global, presa à sessão da
    // tentativa. Sem saber qual é, nada sai: recarregar relê a pendência.
    const sairDaSenhaIncerta = () => {
      if (sessaoId) {
        void sairDeTodos(undefined, sessaoId);
        return;
      }
      setEstado({
        fase: "sessao_pendente",
        incerto: true,
        erroDoLink: "Não foi possível conferir a sessão deste navegador. Recarregue a página e tente de novo.",
      });
    };
    const tentarDeNovo = () => {
      const minha = ++geracao.current;
      setEstado({ fase: "carregando" });
      void concluirRenovacao({ academiaId, conviteId, ...(incerto ? { incerto } : {}), ...(sessaoId ? { sessaoId } : {}) }).then((fim) => {
        if (minha !== geracao.current) return;
        if (fim === "ok") {
          gravacao.current = null;
          void carregar(academiaId);
          return;
        }
        // Conferida e gravada, só falta a renovação: deixa de ser incerta.
        setEstado({
          fase: "sessao_pendente",
          academiaId,
          ...(fim === "incerto" ? { conviteId, incerto, ...(sessaoId ? { sessaoId } : {}) } : {}),
          tentouDeNovo: true,
        });
      });
    };
    return (
      <Moldura aoSair={senhaIncerta ? sairDaSenhaIncerta : sair}>
        <div role="alert" className="max-w-lg mx-auto border-l-2 border-red-500 pl-4">
          <p className="text-sm text-zinc-200">
            {incerto
              ? academiaId
                ? "A conexão caiu durante o aceite do convite, e não deu para saber se ele foi gravado. O painel abre depois de tentar de novo."
                : "A conexão caiu ao salvar a senha, e não deu para saber se ela foi gravada. Com a conexão de volta, confira de novo. Se a senha não aparecer, peça um link novo: ele chega no seu e-mail, e esta sessão termina em todos os aparelhos."
              : academiaId
                ? "O convite foi aceito, mas a sua sessão ainda não foi atualizada. O painel abre depois disso."
                : "A sua sessão ainda não foi atualizada depois da senha ou do convite. O painel abre depois disso."}
          </p>
          {estado.erroDoLink && <p className="mt-2 text-sm text-red-400">{estado.erroDoLink}</p>}
          {estado.tentouDeNovo && (
            <p className="mt-2 text-sm text-red-400">
              {senhaIncerta
                ? "A senha ainda não aparece como salva. Confira de novo em instantes, ou peça um link novo."
                : incerto
                  ? "A conexão ainda não voltou. Tente de novo em instantes."
                  : "Ainda não foi possível atualizar a sessão."}
            </p>
          )}
          {!senhaIncerta && (
            <p className="mt-2 text-xs text-zinc-500">
              Se não der certo, saia e entre de novo com o seu e-mail e a sua senha.
            </p>
          )}
        </div>
        <div className="flex justify-center gap-3 mt-6">
          {senhaIncerta ? (
            <>
              <Button onClick={pedirLinkNovo} disabled={estado.enviandoLink}>Receber um link novo</Button>
              <Button variant="outline" onClick={tentarDeNovo} disabled={estado.enviandoLink}>Conferir de novo</Button>
            </>
          ) : (
            <>
              <Button onClick={tentarDeNovo}>{incerto ? "Tentar de novo" : "Atualizar a sessão"}</Button>
              <Button variant="outline" onClick={sair}>Sair deste aparelho</Button>
            </>
          )}
        </div>
      </Moldura>
    );
  }

  if (estado.fase === "login_trocado") {
    return (
      <Moldura aoSair={sair}>
        <div role="alert" className="max-w-lg mx-auto border-l-2 border-red-500 pl-4">
          <p className="text-sm text-zinc-200">
            O login mudou em outra aba antes da saída, e nenhum aparelho foi desconectado. Continue com o login atual.
          </p>
        </div>
        <div className="flex justify-center gap-3 mt-6">
          <Button
            onClick={() => {
              setEstado({ fase: "carregando" });
              void carregar();
            }}
          >
            Continuar com o login atual
          </Button>
        </div>
      </Moldura>
    );
  }

  if (estado.fase === "falha_ao_carregar") {
    return (
      <Moldura aoSair={sair}>
        <Alert variant="destructive" role="alert" className="max-w-lg mx-auto">
          <AlertDescription>
            Não foi possível confirmar a sua sessão nem carregar suas academias. Verifique a conexão e tente de
            novo, ou saia deste aparelho.
          </AlertDescription>
        </Alert>
        <div className="flex justify-center gap-3 mt-6">
          <Button
            onClick={() => {
              setEstado({ fase: "carregando" });
              carregar();
            }}
          >
            Tentar de novo
          </Button>
          <Button variant="outline" onClick={sair}>Sair deste aparelho</Button>
        </div>
      </Moldura>
    );
  }

  if (estado.fase === "falha_ao_sair") {
    const { global, linkPara, sessaoEsperada } = estado;
    // A nova tentativa da saída global continua presa à mesma sessão, e o
    // link (se era o caso) só vai depois dela.
    const sairDeNovo = () => (global ? encerrar("global", undefined, sessaoEsperada, linkPara) : sair());
    return (
      <Moldura aoSair={saidaEmAndamento ? undefined : sairDeNovo}>
        <Alert variant="destructive" role="alert" className="max-w-lg mx-auto">
          <AlertDescription>
            Não foi possível encerrar a sessão neste aparelho, e ela pode continuar ativa. Verifique a conexão
            e tente sair de novo antes de deixar o computador.
          </AlertDescription>
        </Alert>
        <div className="text-center mt-6">
          <Button onClick={sairDeNovo} disabled={saidaEmAndamento}>
            Tentar sair de novo
          </Button>
        </div>
      </Moldura>
    );
  }

  if (estado.fase === "sem_equipe") {
    return (
      <Moldura aoSair={sair} convites={convitesPendentes} aoAbrirConvites={() => navegar(CAMINHO_CONVITES)}>
        <div className="max-w-xl">
          <h1 className="text-2xl font-extrabold text-white">Você ainda não faz parte de nenhuma equipe</h1>
          <p className="mt-3 text-sm text-zinc-300">
            Quando uma academia convidar você, o convite chega por e-mail e aparece em Seus convites.
          </p>
          <p className="mt-2 text-sm text-zinc-400">
            Já era da equipe e trocou a senha pelo "esqueci a senha"? Crie uma senha nova em Seus convites, entrando
            pelo link de acesso do e-mail.
          </p>
          <a
            href={CAMINHO_CONVITES}
            onClick={(e) => {
              if (!ehCliqueSimples(e)) return;
              e.preventDefault();
              navegar(CAMINHO_CONVITES);
            }}
            className="mt-6 inline-flex h-10 items-center rounded-lg border border-zinc-700 bg-zinc-900/50 px-4 text-sm font-medium hover:bg-zinc-800 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500"
          >
            Ver seus convites
          </a>
        </div>
      </Moldura>
    );
  }

  if (estado.fase === "login") {
    return (
      <LoginPainel
        entrar={entrar}
        aviso={estado.aviso}
        {...(estado.linkPara ? { linkQueFalhou: { email: estado.linkPara, erro: estado.erroDoLink ?? "" }, reenviarLink } : {})}
      />
    );
  }

  const { slug, secao, item } = lerCaminhoPainel(caminho);
  const escolha = escolherAcademia(estado.academias, slug, lerAcademiaGuardada());

  if (escolha.tipo === "sem_acesso") {
    return (
      <Moldura aoSair={sair}>
        <Alert variant="destructive" role="alert" className="max-w-lg mx-auto">
          <AlertDescription>
            Você não faz parte da equipe da academia <strong>{escolha.slug}</strong>.
          </AlertDescription>
        </Alert>
        <div className="text-center mt-6">
          <Button variant="outline" onClick={() => navegar("/painel")}>Ver minhas academias</Button>
        </div>
      </Moldura>
    );
  }

  if (escolha.tipo === "escolher") {
    return (
      <Moldura aoSair={sair}>
        <EscolhaDeAcademia
          academias={estado.academias}
          aoEscolher={(a) => {
            guardarAcademia(a.slug);
            navegar(caminhoPainel(a.slug));
          }}
        />
      </Moldura>
    );
  }

  const academia = escolha.academia;
  const secaoVisivel: SecaoPainel = papelPodeVer(academia.papel, secao) ? secao : "inicio";
  const contexto: PainelContextoValor = {
    academia,
    item: secaoVisivel === secao ? item : null,
    abrir: (novaSecao, novoItem = null) => navegar(caminhoPainel(academia.slug, novaSecao, novoItem)),
  };

  return (
    <PainelContexto.Provider value={contexto}>
      <Moldura aoSair={sair} convites={convitesPendentes} aoAbrirConvites={() => navegar(CAMINHO_CONVITES)}>
        <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
          <div>
            <h1 className="text-2xl font-extrabold text-white">{academia.nome}</h1>
            <p className="text-xs text-zinc-400">
              Você entrou como <strong>{ROTULO_PAPEL[academia.papel]}</strong>
            </p>
          </div>
          {estado.academias.length > 1 && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                guardarAcademia(null);
                navegar("/painel");
              }}
            >
              <Building2 className="w-4 h-4 mr-1.5" /> Trocar de academia
            </Button>
          )}
        </div>

        {!academia.ativa && (
          <Alert variant="warning" role="alert" className="mb-6">
            <AlertDescription>
              A assinatura desta academia está suspensa ou o período de teste acabou. Você pode consultar os
              dados, mas não alterar.
            </AlertDescription>
          </Alert>
        )}

        <div className="grid gap-6 md:grid-cols-[200px_1fr]">
          <nav aria-label="Menu do painel">
            <ul className="space-y-1">
              {itensDoMenu(academia.papel).map((item) => (
                <li key={item.secao}>
                  <a
                    href={caminhoPainel(academia.slug, item.secao)}
                    aria-current={item.secao === secaoVisivel ? "page" : undefined}
                    onClick={(e) => {
                      if (!ehCliqueSimples(e)) return;
                      e.preventDefault();
                      navegar(caminhoPainel(academia.slug, item.secao));
                    }}
                    className={`block rounded-lg px-3 py-2 text-sm ${
                      item.secao === secaoVisivel
                        ? "bg-red-950/40 text-white border border-red-900/60"
                        : "text-zinc-400 hover:text-white hover:bg-zinc-900"
                    }`}
                  >
                    {item.rotulo}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
          <section>
            {/* A chave zera o estado da tela ao trocar de academia. */}
            {secaoVisivel === "alunos" ? (
              <AlunosSecao key={academia.academia_id} />
            ) : secaoVisivel === "turmas" ? (
              <TurmasSecao key={academia.academia_id} />
            ) : secaoVisivel === "matriculas" ? (
              <MatriculasSecao key={academia.academia_id} />
            ) : secaoVisivel === "cobrancas" ? (
              <CobrancasSecao key={academia.academia_id} />
            ) : secaoVisivel === "graduacoes" ? (
              <GraduacoesSecao key={academia.academia_id} />
            ) : secaoVisivel === "equipe" ? (
              <EquipeSecao key={academia.academia_id} />
            ) : (
              <SecaoEmConstrucao secao={secaoVisivel} />
            )}
          </section>
        </div>
      </Moldura>
    </PainelContexto.Provider>
  );
};

const Moldura: React.FC<{
  // Sem `aoSair`: não há sessão para encerrar (tela de convites sem login).
  aoSair?: () => void;
  convites?: number;
  aoAbrirConvites?: () => void;
  children: React.ReactNode;
}> = ({ aoSair, convites = 0, aoAbrirConvites, children }) => (
  <div className="min-h-screen bg-zinc-950 text-zinc-100">
    <header className="border-b border-zinc-800">
      <div className="container mx-auto px-4 h-14 flex items-center justify-between">
        <span className="flex items-center gap-2 font-extrabold text-white">
          <Shield className="w-5 h-5 text-red-500" /> HONOR TEAM <Badge variant="secondary">Painel</Badge>
        </span>
        <span className="flex items-center gap-2">
          {convites > 0 && aoAbrirConvites && (
            <a
              href={CAMINHO_CONVITES}
              onClick={(e) => {
                if (!ehCliqueSimples(e)) return;
                e.preventDefault();
                aoAbrirConvites();
              }}
              className="rounded-md px-3 py-1.5 text-sm text-zinc-300 hover:bg-zinc-900 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500"
            >
              Convites ({convites})
            </a>
          )}
          {aoSair && (
            <Button variant="ghost" size="sm" onClick={aoSair}>
              <LogOut className="w-4 h-4 mr-1.5" /> Sair
            </Button>
          )}
        </span>
      </div>
    </header>
    <main className="container mx-auto px-4 py-8">{children}</main>
  </div>
);

const ISSUE_DA_SECAO: Partial<Record<SecaoPainel, number>> = {
  alunos: 26,
  turmas: 27,
  cobrancas: 29,
  graduacoes: 30,
};

const SecaoEmConstrucao: React.FC<{ secao: SecaoPainel }> = ({ secao }) => {
  if (secao === "inicio") {
    return <p className="text-sm text-zinc-400">Escolha uma seção no menu.</p>;
  }
  return (
    <p className="text-sm text-zinc-400">
      Esta tela ainda não existe. Ela chega com a issue #{ISSUE_DA_SECAO[secao]}.
    </p>
  );
};

const EscolhaDeAcademia: React.FC<{
  academias: AcademiaDoMembro[];
  aoEscolher: (a: AcademiaDoMembro) => void;
}> = ({ academias, aoEscolher }) => (
  <div className="max-w-lg mx-auto">
    <h1 className="text-xl font-bold text-white mb-4">Em qual academia você quer entrar?</h1>
    <ul className="space-y-2">
      {academias.map((a) => (
        <li key={a.academia_id}>
          <button
            type="button"
            onClick={() => aoEscolher(a)}
            className="w-full text-left rounded-xl border border-zinc-800 bg-zinc-900/60 px-4 py-3 hover:border-zinc-600"
          >
            <span className="block font-semibold text-white">{a.nome}</span>
            <span className="block text-xs text-zinc-400">
              {ROTULO_PAPEL[a.papel]}
              {!a.ativa && " • assinatura suspensa ou teste vencido"}
            </span>
          </button>
        </li>
      ))}
    </ul>
  </div>
);

const LoginPainel: React.FC<{
  // `null`: tentativa descartada porque a sessão mudou no meio.
  entrar: (email: string, senha: string) => Promise<ResultadoEntrada | null>;
  aviso?: string;
  // Saiu de todos os aparelhos, mas o link novo não foi: reenviar.
  linkQueFalhou?: { email: string; erro: string };
  reenviarLink?: (email: string) => Promise<void>;
}> = ({ entrar, aviso, linkQueFalhou, reenviarLink }) => {
  const [reenviando, setReenviando] = useState(false);
  const [email, setEmail] = useState("");
  const [senha, setSenha] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [entrando, setEntrando] = useState(false);

  const enviar = async (e: React.FormEvent) => {
    e.preventDefault();
    setErro(null);
    setEntrando(true);
    const res = await entrar(email.trim(), senha);
    setEntrando(false);
    if (res && !res.sucesso) setErro(res.mensagem);
  };

  return (
    <div className="min-h-screen bg-zinc-950 flex items-center justify-center px-4">
      <Card className="w-full max-w-sm border-zinc-800 bg-zinc-950/90">
        <CardHeader>
          <CardTitle className="text-white">Painel da equipe</CardTitle>
          <CardDescription>Entre com o e-mail e a senha da sua conta da academia.</CardDescription>
        </CardHeader>
        <CardContent>
          {aviso && <p role="status" className="mb-4 text-sm text-emerald-400">{aviso}</p>}
          {linkQueFalhou && reenviarLink && (
            <div role="alert" className="mb-4 border-l-2 border-red-500 pl-3">
              <p className="text-sm text-zinc-200">
                A sessão foi encerrada em todos os aparelhos, mas o link novo para {linkQueFalhou.email} não foi enviado.
              </p>
              {linkQueFalhou.erro && <p className="mt-1 text-sm text-red-400">{linkQueFalhou.erro}</p>}
              <Button
                size="sm"
                variant="outline"
                className="mt-2"
                disabled={reenviando}
                onClick={async () => {
                  setReenviando(true);
                  await reenviarLink(linkQueFalhou.email);
                  setReenviando(false);
                }}
              >
                {reenviando ? "Enviando..." : "Reenviar o link"}
              </Button>
            </div>
          )}
          <form onSubmit={enviar} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="painel-email">E-mail</Label>
              <Input id="painel-email" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="painel-senha">Senha</Label>
              <Input id="painel-senha" type="password" autoComplete="current-password" required value={senha} onChange={(e) => setSenha(e.target.value)} />
            </div>
            {erro && (
              <Alert variant="destructive" role="alert">
                <AlertDescription>{erro}</AlertDescription>
              </Alert>
            )}
            <Button type="submit" className="w-full" disabled={entrando}>
              {entrando ? "Entrando..." : "Entrar"}
            </Button>
          </form>
          <div className="mt-6 border-t border-zinc-800 pt-4">
            <PedirLinkDeAcesso idBase="painel" />
          </div>
        </CardContent>
      </Card>
    </div>
  );
};
