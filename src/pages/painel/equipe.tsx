import React, { useCallback, useEffect, useRef, useState } from "react";
import { usarPainel } from "./contexto";
import { usuarioDaSessao } from "../../lib/painel";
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

type Dados = { membros: Membro[]; convites: ConvitePendente[]; eu: string | null };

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
  const [dados, setDados] = useState<Dados | "erro" | null>(null);
  const [aberta, setAberta] = useState<Aberta>(null);
  const [aviso, setAviso] = useState<Aviso | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const geracao = useRef(0);

  const gere = podeGerirEquipe(academia.papel, academia.ativa);
  const pode = (papelDoAlvo: string) => gere && podeAgirSobre(academia.papel, papelDoAlvo);

  const carregar = useCallback(() => {
    const minha = ++geracao.current;
    Promise.all([listarEquipe(academia.academia_id), listarConvitesPendentes(academia.academia_id), usuarioDaSessao()])
      .then(([membros, convites, eu]) => {
        if (minha === geracao.current) setDados({ membros, convites, eu });
      })
      .catch(() => {
        if (minha === geracao.current) setDados("erro");
      });
  }, [academia.academia_id]);

  useEffect(() => {
    carregar();
    return () => {
      geracao.current++;
    };
  }, [carregar]);

  // Executa uma ação, mostra o resultado na linha e recarrega o quadro.
  const executar = async (linha: string, acao: () => Promise<Resultado>, textoOk: string) => {
    setOcupado(true);
    setAviso(null);
    const res = await acao();
    setOcupado(false);
    if (res.sucesso) {
      setAberta(null);
      setAviso({ linha, tipo: "ok", texto: textoOk });
    } else {
      setAviso({ linha, tipo: "erro", texto: res.mensagem });
    }
    carregar();
  };

  if (dados === null) {
    return <p className="text-sm text-zinc-500" role="status">Carregando a equipe...</p>;
  }
  if (dados === "erro") {
    return (
      <div className="space-y-3">
        <Alert variant="destructive" role="alert">
          <AlertDescription>Não foi possível carregar a equipe. Verifique a conexão e tente de novo.</AlertDescription>
        </Alert>
        <Button variant="outline" size="sm" onClick={() => { setDados(null); carregar(); }}>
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

  const avisoDa = (linha: string) =>
    aviso && aviso.linha === linha ? (
      <p
        role={aviso.tipo === "erro" ? "alert" : "status"}
        className={`basis-full text-xs ${aviso.tipo === "erro" ? "text-red-400" : "text-emerald-400"}`}
      >
        {aviso.texto}
      </p>
    ) : null;

  const email = (m: { email: string | null }) =>
    m.email ?? <span className="italic text-zinc-500">sem e-mail confirmado</span>;

  const linhaMembro = (m: Membro) => {
    const linha = `membro:${m.user_id}`;
    const ehEu = m.user_id === dados.eu;
    const editando = aberta?.tipo === "papel" && aberta.userId === m.user_id;
    const confirmando = aberta?.tipo === "desativar" && aberta.userId === m.user_id;
    return (
      <li key={linha} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <span className="text-sm text-zinc-100 break-all">
          {email(m)}
          {ehEu && <span className="text-zinc-500"> (você)</span>}
        </span>
        {pode(m.papel) && !editando && !confirmando && (
          <span className="flex gap-3">
            <button type="button" className={acaoTexto} disabled={ocupado}
              onClick={() => { setAviso(null); setAberta({ tipo: "papel", userId: m.user_id }); }}>
              Trocar papel
            </button>
            <button type="button" className={acaoTexto} disabled={ocupado}
              onClick={() => { setAviso(null); setAberta({ tipo: "desativar", userId: m.user_id }); }}>
              Desativar
            </button>
          </span>
        )}
        {editando && (
          <TrocaDePapel
            atual={m.papel as PapelEquipe}
            opcoes={papeisQueAtribui(academia.papel)}
            ocupado={ocupado}
            aoVoltar={() => setAberta(null)}
            aoSalvar={(papel) =>
              executar(linha, () => trocarPapel(academia.academia_id, m.user_id, papel), `Papel trocado para ${ROTULO_PAPEL[papel]}.`)
            }
          />
        )}
        {confirmando && (
          <span className="flex flex-wrap items-baseline gap-3 text-xs text-zinc-300">
            {ehEu ? "Tirar você mesmo da equipe?" : "Tirar da equipe?"}
            <button type="button" className={`${acaoTexto} text-red-400 hover:text-red-300`} disabled={ocupado}
              onClick={() => executar(linha, () => definirAtivo(academia.academia_id, m.user_id, false), "Membro desativado.")}>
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
              onClick={() => executar(linha, () => convidar(academia.academia_id, c.email, c.papel), MSG_CONVITE_CRIADO)}>
              {valido ? "Reenviar" : "Convidar de novo"}
            </button>
            <button type="button" className={acaoTexto} disabled={ocupado}
              onClick={() => executar(linha, () => cancelarConvite(c.id), "Convite cancelado.")}>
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

  const atribui = papeisQueAtribui(academia.papel);

  return (
    <div>
      <h2 className="text-lg font-bold text-white">Equipe</h2>
      <p className="mb-4 text-xs text-zinc-500">Quem entra no painel desta academia, e com qual papel.</p>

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
                {pode(m.papel) && (
                  <button type="button" className={acaoTexto} disabled={ocupado}
                    onClick={() => executar(linha, () => definirAtivo(academia.academia_id, m.user_id, true), "Membro reativado.")}>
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

const TrocaDePapel: React.FC<{
  atual: PapelEquipe;
  opcoes: PapelEquipe[];
  ocupado: boolean;
  aoVoltar: () => void;
  aoSalvar: (papel: PapelEquipe) => void;
}> = ({ atual, opcoes, ocupado, aoVoltar, aoSalvar }) => {
  const [papel, setPapel] = useState<PapelEquipe>(atual);
  return (
    <span className="flex flex-wrap items-center gap-3">
      <select
        aria-label="Novo papel"
        value={papel}
        onChange={(e) => setPapel(e.target.value as PapelEquipe)}
        className="h-9 rounded-md border border-zinc-700 bg-zinc-900 px-2 text-sm text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500"
      >
        {opcoes.map((p) => (
          <option key={p} value={p}>{ROTULO_PAPEL[p]}</option>
        ))}
      </select>
      <Button size="sm" disabled={ocupado || papel === atual} onClick={() => aoSalvar(papel)}>Salvar</Button>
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
