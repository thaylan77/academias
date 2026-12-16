import React, { useCallback, useEffect, useRef, useState } from "react";
import { usarPainel } from "./contexto";
import { listarMinhasAcademias, usuarioDaSessao } from "../../lib/painel";
import {
  ConvitePendente,
  Membro,
  PAPEL_NA_FRASE,
  PapelEquipe,
  Resultado,
  cancelarConvite,
  conviteValido,
  convidar,
  definirAtivo,
  listarConvitesPendentes,
  listarEquipe,
  papeisQueAtribui,
  podeAgirSobre,
  podeGerirEquipe,
  prazoDoConvite,
  trocarPapel,
} from "../../lib/equipe";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Alert, AlertDescription } from "../../components/ui/alert";

// Título de cada grupo do quadro e o papel como aparece numa frase.
const GRUPOS: Array<{ papel: PapelEquipe; titulo: string }> = [
  { papel: "dono", titulo: "Dono" },
  { papel: "admin", titulo: "Administração" },
  { papel: "professor", titulo: "Professores" },
  { papel: "recepcao", titulo: "Recepção" },
];

const ROTULO_PAPEL: Record<PapelEquipe, string> = {
  dono: "Dono",
  admin: "Administração",
  professor: "Professor",
  recepcao: "Recepção",
};

const MSG_CONVITE_CRIADO = "Convite criado. Se o e-mail não chegar em alguns minutos, reenvie.";

// `permissao`: papel e assinatura relidos a cada carga (o contexto do painel
// pode estar desatualizado: trial vencido, papel trocado em outra sessão).
// null: não deu para reler, ou o vínculo não vale mais; o quadro fica só leitura.
// Prazo de cada leitura da carga: sem resposta, conta como falha passageira.
const PRAZO_DA_LEITURA_MS = 15_000;
function comPrazo<T>(p: Promise<T>): Promise<T> {
  return new Promise<T>((ok, falhou) => {
    const t = setTimeout(() => falhou(new Error("prazo")), PRAZO_DA_LEITURA_MS);
    p.then(
      (v) => {
        clearTimeout(t);
        ok(v);
      },
      (e) => {
        clearTimeout(t);
        falhou(e);
      }
    );
  });
}

// Papéis que leem a equipe (equipe_da_academia: dono e admin).
const PAPEIS_QUE_LEEM = ["dono", "admin"];

type Dados = {
  membros: Membro[];
  convites: ConvitePendente[];
  eu: string | null;
  permissao: { papel: string; ativa: boolean } | null;
};

// Aviso preso a uma linha do quadro (um membro, um convite ou o "Convidar" de um grupo).
type Aviso = { linha: string; tipo: "ok" | "erro"; texto: string };

// Linha aberta para edição: trocar papel, confirmar desativação ou convidar.
type Aberta =
  | { tipo: "papel"; userId: string }
  | { tipo: "desativar"; userId: string }
  | { tipo: "convidar"; papel: PapelEquipe }
  | null;

const acaoTexto =
  "text-xs text-zinc-400 hover:text-white underline-offset-4 hover:underline disabled:opacity-50 disabled:pointer-events-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500 rounded-sm";

export const EquipeSecao: React.FC = () => {
  const { academia } = usarPainel();
  // "sem_acesso": o servidor negou a leitura (papel rebaixado, vínculo
  // desativado): nada da equipe fica na tela.
  const [dados, setDados] = useState<Dados | "erro" | "sem_acesso" | null>(null);
  const [aberta, setAberta] = useState<Aberta>(null);
  const [aviso, setAviso] = useState<Aviso | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const geracao = useRef(0);
  // Trava síncrona: dois cliques antes do próximo render não disparam duas ações.
  const emAndamento = useRef(false);

  const permissao = dados && dados !== "erro" && dados !== "sem_acesso" ? dados.permissao : null;
  // O papel relido do servidor; sem ele, nenhuma escrita (gere falso).
  const papelAtual = (permissao?.papel ?? academia.papel) as typeof academia.papel;
  const gere = !!permissao && podeGerirEquipe(papelAtual, permissao.ativa);
  const pode = (papelDoAlvo: string) => gere && podeAgirSobre(papelAtual, papelDoAlvo);

  // Com `manterSeFalhar` (recarga depois de uma ação), uma falha não troca o
  // quadro já carregado pelo erro: só avisa no topo.
  const carregar = useCallback(
    async (manterSeFalhar = false) => {
      const minha = ++geracao.current;
      // Perda de acesso confirmada por qualquer leitura vale na hora em que
      // chega: limpa o quadro, encerra a carga e descarta o resto.
      let negar!: () => void;
      const negacao = new Promise<"negada">((ok) => {
        negar = () => {
          if (minha !== geracao.current) return;
          geracao.current++;
          setAberta(null);
          setDados("sem_acesso");
          ok("negada");
        };
      });
      const vigiar = <T,>(p: Promise<T>, semAcesso?: (v: T) => boolean) =>
        comPrazo(p).then(
          (v) => {
            if (semAcesso?.(v)) negar();
            return v;
          },
          (erro) => {
            if ((erro as { hint?: unknown } | null)?.hint === "sem_permissao") negar();
            throw erro;
          }
        );
      const leituras = Promise.allSettled([
        vigiar(listarEquipe(academia.academia_id)),
        vigiar(listarConvitesPendentes(academia.academia_id)),
        vigiar(usuarioDaSessao()),
        vigiar(listarMinhasAcademias(), (minhas) => {
          const v = minhas.find((a) => a.academia_id === academia.academia_id);
          return !v || !PAPEIS_QUE_LEEM.includes(v.papel);
        }),
      ] as const);
      const fim = await Promise.race([leituras, negacao]);
      if (fim === "negada" || minha !== geracao.current) return;
      // Cada leitura à parte: uma falha de rede não esconde a negativa de
      // outra (sem_permissao, ou o vínculo relido sem acesso à equipe).
      const [rMembros, rConvites, rEu, rMinhas] = fim;
      const resultados = [rMembros, rConvites, rEu, rMinhas];
      const negada = resultados.some(
        (r) => r.status === "rejected" && (r.reason as { hint?: unknown } | null)?.hint === "sem_permissao"
      );
      const vinculo =
        rMinhas.status === "fulfilled" ? rMinhas.value.find((v) => v.academia_id === academia.academia_id) : undefined;
      const semVinculo =
        rMinhas.status === "fulfilled" && (!vinculo || !PAPEIS_QUE_LEEM.includes(vinculo.papel));
      // Perda de acesso confirmada vem antes de qualquer falha passageira:
      // nada da equipe fica na tela.
      if (negada || semVinculo) {
        setAberta(null);
        setDados("sem_acesso");
        return;
      }
      if (
        rMembros.status === "fulfilled" &&
        rConvites.status === "fulfilled" &&
        rEu.status === "fulfilled" &&
        vinculo
      ) {
        setDados({
          membros: rMembros.value,
          convites: rConvites.value,
          eu: rEu.value,
          permissao: { papel: vinculo.papel, ativa: vinculo.ativa },
        });
        return;
      }
      if (manterSeFalhar) {
        // Falha passageira: a lista fica, mas só para leitura (as
        // permissões podem ter mudado).
        setDados((d) => (d && d !== "erro" && d !== "sem_acesso" ? { ...d, permissao: null } : d));
        setAviso({ linha: "geral", tipo: "erro", texto: "Não foi possível atualizar a lista. Recarregue a página." });
      } else {
        setDados("erro");
      }
    },
    [academia.academia_id]
  );

  useEffect(() => {
    carregar();
    return () => {
      geracao.current++;
    };
  }, [carregar]);

  /**
   * Executa uma ação, recarrega o quadro e mostra o resultado na linha (ou
   * no topo, se a linha saiu do quadro). Uma ação por vez, e os botões
   * sempre voltam no fim. Alterar o próprio vínculo muda o que este login vê
   * no painel: a página recarrega para reler o papel.
   */
  const executar = async (linha: string, acao: () => Promise<Resultado>, textoOk: string, proprio = false) => {
    if (emAndamento.current) return;
    emAndamento.current = true;
    setOcupado(true);
    setAviso(null);
    try {
      const res = await acao();
      if (res.sucesso && proprio) {
        window.location.reload();
        return;
      }
      if (res.sucesso) setAberta(null);
      await carregar(true);
      setAviso(res.sucesso ? { linha, tipo: "ok", texto: textoOk } : { linha, tipo: "erro", texto: res.mensagem });
    } catch {
      setAviso({ linha, tipo: "erro", texto: "Não foi possível concluir. Verifique a conexão e tente de novo." });
    } finally {
      emAndamento.current = false;
      setOcupado(false);
    }
  };

  if (dados === null) {
    return <p className="text-sm text-zinc-500" role="status">Carregando a equipe...</p>;
  }
  if (dados === "sem_acesso") {
    return (
      <div className="space-y-3">
        <Alert variant="destructive" role="alert">
          <AlertDescription>
            Você não tem mais acesso à equipe desta academia. O seu papel pode ter mudado em outra sessão.
          </AlertDescription>
        </Alert>
        {/* Recarregar relê o papel e o menu do painel. */}
        <Button variant="outline" size="sm" onClick={() => window.location.reload()}>
          Recarregar o painel
        </Button>
      </div>
    );
  }
  if (dados === "erro") {
    return (
      <div className="space-y-3">
        <Alert variant="destructive" role="alert">
          <AlertDescription>Não foi possível carregar a equipe. Verifique a conexão e tente de novo.</AlertDescription>
        </Alert>
        <Button variant="outline" size="sm" onClick={() => { setDados(null); void carregar(); }}>
          Tentar de novo
        </Button>
      </div>
    );
  }

  const agora = new Date();
  const ativos = dados.membros.filter((m) => m.ativo && m.papel !== "totem");
  const inativos = dados.membros.filter((m) => !m.ativo && m.papel !== "totem");
  const totens = dados.membros.filter((m) => m.papel === "totem");
  const validos = dados.convites.filter((c) => conviteValido(c, agora));
  const semEfeito = dados.convites.filter((c) => !conviteValido(c, agora));

  // Linhas que estão no quadro: aviso de uma linha que saiu (convite
  // cancelado, membro que não está mais na academia) aparece no topo.
  const presentes = new Set<string>([
    ...dados.membros.filter((m) => m.papel !== "totem").map((m) => `membro:${m.user_id}`),
    ...dados.convites.map((c) => `convite:${c.id}`),
    ...(gere ? papeisQueAtribui(papelAtual).map((p) => `convidar:${p}`) : []),
  ]);
  const avisoNoTopo = aviso && !presentes.has(aviso.linha) ? aviso : null;

  const avisoDa = (linha: string) =>
    aviso && aviso.linha === linha ? (
      <p
        role={aviso.tipo === "erro" ? "alert" : "status"}
        className={`basis-full text-xs ${aviso.tipo === "erro" ? "text-red-400" : "text-emerald-400"}`}
      >
        {aviso.texto}
      </p>
    ) : null;

  const email = (m: { email: string | null; user_id: string }) =>
    m.email ?? <span className="italic text-zinc-500">{semEmail(m.user_id)}</span>;

  const linhaMembro = (m: Membro) => {
    const linha = `membro:${m.user_id}`;
    const ehEu = m.user_id === dados.eu;
    const editando = aberta?.tipo === "papel" && aberta.userId === m.user_id;
    const confirmando = aberta?.tipo === "desativar" && aberta.userId === m.user_id;
    const alvo = m.email ?? semEmail(m.user_id);
    // Controle aberto só vale enquanto o papel ainda pode agir sobre o membro.
    const podeAqui = pode(m.papel);
    return (
      <li key={linha} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <span className="text-sm text-zinc-100 break-all">
          {email(m)}
          {ehEu && <span className="text-zinc-500"> (você)</span>}
        </span>
        {podeAqui && !editando && !confirmando && (
          <span className="flex gap-3">
            <button type="button" className={acaoTexto} disabled={ocupado} aria-label={`Trocar o papel de ${alvo}`}
              onClick={() => { setAviso(null); setAberta({ tipo: "papel", userId: m.user_id }); }}>
              Trocar papel
            </button>
            <button type="button" className={acaoTexto} disabled={ocupado} aria-label={`Desativar ${alvo}`}
              onClick={() => { setAviso(null); setAberta({ tipo: "desativar", userId: m.user_id }); }}>
              Desativar
            </button>
          </span>
        )}
        {podeAqui && editando && (
          <TrocaDePapel
            // O papel de quem opera também: rebaixado no meio, o formulário
            // recomeça só com as opções que ainda pode atribuir.
            key={`${m.papel}:${papelAtual}`}
            alvo={alvo}
            atual={m.papel as PapelEquipe}
            // Sem e-mail confirmado, ninguém sabe ao certo quem é: não sobe
            // para dono nem admin por aqui (só pelo convite).
            opcoes={opcoesDeTroca(papelAtual, m)}
            ocupado={ocupado}
            aoVoltar={() => setAberta(null)}
            aoSalvar={(papel) =>
              executar(linha, () => trocarPapel(academia.academia_id, m.user_id, papel, { papel: m.papel, ativo: m.ativo }), `Papel trocado para ${ROTULO_PAPEL[papel]}.`, ehEu)
            }
          />
        )}
        {podeAqui && confirmando && (
          <span className="flex flex-wrap items-baseline gap-3 text-xs text-zinc-300">
            {ehEu ? "Tirar você mesmo da equipe?" : "Tirar da equipe?"}
            <button type="button" autoFocus className={`${acaoTexto} text-red-400 hover:text-red-300`} disabled={ocupado}
              aria-label={`Confirmar: desativar ${alvo}`}
              onClick={() => executar(linha, () => definirAtivo(academia.academia_id, m.user_id, false, { papel: m.papel, ativo: m.ativo }), "Membro desativado.", ehEu)}>
              Desativar
            </button>
            <button type="button" className={acaoTexto} disabled={ocupado} onClick={() => setAberta(null)}>
              Voltar
            </button>
          </span>
        )}
        {avisoDa(linha)}
      </li>
    );
  };

  const linhaConvite = (c: ConvitePendente, valido: boolean) => {
    const linha = `convite:${c.id}`;
    const situacao = valido
      ? `convite enviado, ${prazoDoConvite(c.expira_em, agora)}`
      : new Date(c.expira_em).getTime() <= agora.getTime()
        ? `${PAPEL_NA_FRASE[c.papel]}, convite vencido`
        : `${PAPEL_NA_FRASE[c.papel]}, convite sem efeito (quem convidou perdeu o acesso)`;
    return (
      <li key={linha} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <span className="text-sm text-zinc-400 break-all">
          {c.email} <span className="text-xs text-zinc-500">{situacao}</span>
        </span>
        {pode(c.papel) && (
          <span className="flex gap-3">
            <button type="button" className={acaoTexto} disabled={ocupado}
              aria-label={`${valido ? "Reenviar o convite de" : "Convidar de novo"} ${c.email}`}
              onClick={() => executar(linha, () => convidar(academia.academia_id, c.email, c.papel, c.id), MSG_CONVITE_CRIADO)}>
              {valido ? "Reenviar" : "Convidar de novo"}
            </button>
            <button type="button" className={acaoTexto} disabled={ocupado} aria-label={`Cancelar o convite de ${c.email}`}
              onClick={() => executar(linha, () => cancelarConvite(c.id, c.papel), "Convite cancelado.")}>
              Cancelar
            </button>
          </span>
        )}
        {avisoDa(linha)}
      </li>
    );
  };

  const linhaConvidar = (papel: PapelEquipe) => {
    const linha = `convidar:${papel}`;
    const abertaAqui = aberta?.tipo === "convidar" && aberta.papel === papel;
    return (
      <li key={linha} className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        {abertaAqui ? (
          <FormConvite
            papel={papel}
            ocupado={ocupado}
            aoVoltar={() => setAberta(null)}
            aoEnviar={(email) => executar(linha, () => convidar(academia.academia_id, email, papel), MSG_CONVITE_CRIADO)}
          />
        ) : (
          <button type="button" className={`${acaoTexto} text-sm text-zinc-500 hover:text-red-400`} disabled={ocupado}
            onClick={() => { setAviso(null); setAberta({ tipo: "convidar", papel }); }}>
            + Convidar {PAPEL_NA_FRASE[papel]}
          </button>
        )}
        {avisoDa(linha)}
      </li>
    );
  };

  const atribui = papeisQueAtribui(papelAtual);

  return (
    <div>
      <h2 className="text-lg font-bold text-white">Equipe</h2>
      <p className="mb-4 text-xs text-zinc-500">Quem entra no painel desta academia, e com qual papel.</p>
      {avisoNoTopo && (
        <p role={avisoNoTopo.tipo === "erro" ? "alert" : "status"}
          className={`mb-4 text-sm ${avisoNoTopo.tipo === "erro" ? "text-red-400" : "text-emerald-400"}`}>
          {avisoNoTopo.texto}
        </p>
      )}

      {GRUPOS.map(({ papel, titulo }) => {
        const membros = ativos.filter((m) => m.papel === papel);
        const convites = validos.filter((c) => c.papel === papel);
        const convida = gere && atribui.includes(papel);
        return (
          <Grupo key={papel} titulo={titulo}>
            {membros.map(linhaMembro)}
            {convites.map((c) => linhaConvite(c, true))}
            {membros.length === 0 && convites.length === 0 && (
              <li className="text-sm text-zinc-600">nenhum membro</li>
            )}
            {convida && linhaConvidar(papel)}
          </Grupo>
        );
      })}

      {totens.length > 0 && (
        <Grupo titulo="Totem">
          {totens.map((t) => (
            <li key={t.user_id} className="text-sm text-zinc-300 break-all">
              {email(t)}
              {!t.ativo && <span className="text-xs text-zinc-500"> inativo</span>}
            </li>
          ))}
        </Grupo>
      )}

      {(inativos.length > 0 || semEfeito.length > 0) && (
        <Grupo titulo="Fora da equipe">
          {inativos.map((m) => {
            const linha = `membro:${m.user_id}`;
            return (
              <li key={linha} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <span className="text-sm text-zinc-400 break-all">
                  {email(m)} <span className="text-xs text-zinc-500">{PAPEL_NA_FRASE[m.papel as PapelEquipe]}, inativo</span>
                </span>
                {pode(m.papel) && !m.email && PAPEIS_DE_PODER.includes(m.papel as PapelEquipe) && (
                  <span className="text-xs text-zinc-500">Sem e-mail confirmado: para voltar como {ROTULO_PAPEL[m.papel as PapelEquipe]}, convide pelo e-mail.</span>
                )}
                {pode(m.papel) && (m.email || !PAPEIS_DE_PODER.includes(m.papel as PapelEquipe)) && (
                  <button type="button" className={acaoTexto} disabled={ocupado}
                    aria-label={`Reativar ${m.email ?? semEmail(m.user_id)}`}
                    onClick={() => executar(linha, () => definirAtivo(academia.academia_id, m.user_id, true, { papel: m.papel, ativo: m.ativo }), "Membro reativado.", m.user_id === dados.eu)}>
                    Reativar
                  </button>
                )}
                {avisoDa(linha)}
              </li>
            );
          })}
          {semEfeito.map((c) => linhaConvite(c, false))}
        </Grupo>
      )}
    </div>
  );
};

const Grupo: React.FC<{ titulo: string; children: React.ReactNode }> = ({ titulo, children }) => {
  const id = `equipe-grupo-${titulo.toLowerCase().replace(/\s+/g, "-")}`;
  return (
    <section aria-labelledby={id} className="grid gap-x-6 gap-y-2 border-t border-zinc-800 py-4 md:grid-cols-[9rem_1fr]">
      <h3 id={id} className="text-sm font-semibold text-zinc-300">{titulo}</h3>
      <ul className="space-y-3" aria-labelledby={id}>{children}</ul>
    </section>
  );
};

// Vínculo anterior ao convite: a RPC não mostra o e-mail. Um código curto da
// conta distingue dois vínculos iguais sem revelar o e-mail.
function semEmail(userId: string): string {
  return `sem e-mail confirmado (conta ${userId.replace(/-/g, "").slice(0, 6)})`;
}

const PAPEIS_DE_PODER: PapelEquipe[] = ["dono", "admin"];

function opcoesDeTroca(papelAtual: Parameters<typeof papeisQueAtribui>[0], m: Membro): PapelEquipe[] {
  const todas = papeisQueAtribui(papelAtual);
  if (m.email) return todas;
  // Mantém o papel atual na lista (o select mostra o valor de hoje).
  return todas.filter((p) => !PAPEIS_DE_PODER.includes(p) || p === m.papel);
}

const TrocaDePapel: React.FC<{
  alvo: string;
  atual: PapelEquipe;
  opcoes: PapelEquipe[];
  ocupado: boolean;
  aoVoltar: () => void;
  aoSalvar: (papel: PapelEquipe) => void;
}> = ({ alvo, atual, opcoes, ocupado, aoVoltar, aoSalvar }) => {
  const [papel, setPapel] = useState<PapelEquipe>(atual);
  // Só salva um papel que ainda está entre as opções de quem opera.
  const valido = opcoes.includes(papel);
  return (
    <span className="flex flex-wrap items-center gap-3">
      <select
        aria-label={`Novo papel de ${alvo}`}
        autoFocus
        disabled={ocupado}
        value={papel}
        onChange={(e) => setPapel(e.target.value as PapelEquipe)}
        className="h-9 rounded-md border border-zinc-700 bg-zinc-900 px-2 text-sm text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500"
      >
        {opcoes.map((p) => (
          <option key={p} value={p}>{ROTULO_PAPEL[p]}</option>
        ))}
      </select>
      <Button size="sm" disabled={ocupado || papel === atual || !valido}
        onClick={() => { if (valido) aoSalvar(papel); }}>Salvar</Button>
      <button type="button" className={acaoTexto} disabled={ocupado} onClick={aoVoltar}>Voltar</button>
    </span>
  );
};

const FormConvite: React.FC<{
  papel: PapelEquipe;
  ocupado: boolean;
  aoVoltar: () => void;
  aoEnviar: (email: string) => void;
}> = ({ papel, ocupado, aoVoltar, aoEnviar }) => {
  const [email, setEmail] = useState("");
  return (
    <form
      className="flex flex-wrap items-center gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (email.trim()) aoEnviar(email.trim());
      }}
    >
      <Input
        type="email"
        required
        autoFocus
        disabled={ocupado}
        aria-label={`E-mail do novo ${PAPEL_NA_FRASE[papel]}`}
        placeholder="e-mail"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        className="h-9 w-64 max-w-full"
      />
      <Button type="submit" size="sm" disabled={ocupado}>Enviar convite</Button>
      <button type="button" className={acaoTexto} disabled={ocupado} onClick={aoVoltar}>Voltar</button>
    </form>
  );
};
