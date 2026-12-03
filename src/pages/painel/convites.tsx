import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  MeuConvite,
  SituacaoDaConta,
  aceitarConvite,
  definirSenha,
  listarMeusConvites,
  recusarConvite,
  situacaoDaConta,
  validarSenha,
} from "../../lib/convites";
import { PAPEL_NA_FRASE } from "../../lib/equipe";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { Alert, AlertDescription } from "../../components/ui/alert";

type Estado =
  | { fase: "carregando" }
  | { fase: "erro" }
  | { fase: "sem_sessao" }
  | { fase: "pronto"; definirSenha: boolean; convites: MeuConvite[] };

type Aviso = { linha: string; tipo: "ok" | "erro"; texto: string };

const DIA_E_MES = new Intl.DateTimeFormat("pt-BR", { day: "numeric", month: "long" });

const acaoTexto =
  "text-sm text-zinc-400 hover:text-white underline-offset-4 hover:underline disabled:opacity-50 disabled:pointer-events-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500 rounded-sm";

/**
 * /painel/convites: convites do e-mail confirmado do login. Com a conta
 * marcada para definir senha, a senha vem antes (etapa 1) e o aceite depois
 * (etapa 2). `aoAceitar` recebe a academia aceita, para o painel abri-la.
 */
export const ConvitesTela: React.FC<{ aoAceitar: (academiaId: string) => void; aoIrParaPainel: () => void }> = ({
  aoAceitar,
  aoIrParaPainel,
}) => {
  const [estado, setEstado] = useState<Estado>({ fase: "carregando" });
  const [aviso, setAviso] = useState<Aviso | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [recusando, setRecusando] = useState<string | null>(null);
  const geracao = useRef(0);

  const carregar = useCallback(() => {
    const minha = ++geracao.current;
    situacaoDaConta()
      .then(async (conta: SituacaoDaConta) => {
        if (!conta.sessao) return { fase: "sem_sessao" } as const;
        const convites = await listarMeusConvites();
        return { fase: "pronto", definirSenha: conta.definirSenha, convites } as const;
      })
      .then((novo) => {
        if (minha === geracao.current) setEstado(novo);
      })
      .catch(() => {
        if (minha === geracao.current) setEstado({ fase: "erro" });
      });
  }, []);

  useEffect(() => {
    carregar();
    return () => {
      geracao.current++;
    };
  }, [carregar]);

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

  if (estado.fase === "sem_sessao") {
    return (
      <Coluna>
        <h1 className="text-2xl font-extrabold text-white">Seus convites</h1>
        <p className="mt-3 text-sm text-zinc-300">
          Para ver e aceitar um convite, abra o link que chegou no seu e-mail. Ele entra direto nesta tela.
        </p>
        <p className="mt-2 text-sm text-zinc-500">
          O link vale por pouco tempo. Se ele já venceu, peça à academia para reenviar o convite.
        </p>
      </Coluna>
    );
  }

  const { definirSenha: falta, convites } = estado;

  const avisoDa = (linha: string) =>
    aviso && aviso.linha === linha ? (
      <p role={aviso.tipo === "erro" ? "alert" : "status"}
        className={`mt-3 text-sm ${aviso.tipo === "erro" ? "text-red-400" : "text-emerald-400"}`}>
        {aviso.texto}
      </p>
    ) : null;

  const aceitar = async (c: MeuConvite) => {
    const linha = c.convite_id;
    setOcupado(true);
    setAviso(null);
    const res = await aceitarConvite(c.convite_id);
    setOcupado(false);
    if (res.sucesso) {
      aoAceitar(c.academia_id);
      return;
    }
    setAviso({ linha, tipo: "erro", texto: res.mensagem });
    if (res.hint === "senha_pendente") setEstado((e) => (e.fase === "pronto" ? { ...e, definirSenha: true } : e));
    if (res.hint === "convite_invalido") carregar();
  };

  const recusar = async (c: MeuConvite) => {
    setOcupado(true);
    setAviso(null);
    const res = await recusarConvite(c.convite_id);
    setOcupado(false);
    setRecusando(null);
    if (res.sucesso) {
      setAviso({ linha: "geral", tipo: "ok", texto: `Convite de ${c.academia_nome} recusado.` });
    } else {
      setAviso({ linha: c.convite_id, tipo: "erro", texto: res.mensagem });
    }
    carregar();
  };

  const listaDeConvites = (
    <>
      {convites.length === 0 ? (
        <div>
          <p className="text-sm text-zinc-300">Nenhum convite pendente para o seu e-mail.</p>
          <button type="button" className={`${acaoTexto} mt-2`} onClick={aoIrParaPainel}>
            Ir para o painel
          </button>
        </div>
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
              {recusando === c.convite_id ? (
                <p className="mt-4 flex flex-wrap items-baseline gap-4 text-sm text-zinc-300">
                  Recusar o convite de {c.academia_nome}?
                  <button type="button" className={`${acaoTexto} text-red-400 hover:text-red-300`} disabled={ocupado}
                    onClick={() => recusar(c)}>
                    Recusar
                  </button>
                  <button type="button" className={acaoTexto} disabled={ocupado} onClick={() => setRecusando(null)}>
                    Voltar
                  </button>
                </p>
              ) : (
                <div className="mt-4 flex flex-wrap items-center gap-5">
                  <Button disabled={ocupado || falta} onClick={() => aceitar(c)}>Aceitar convite</Button>
                  <button type="button" className={acaoTexto} disabled={ocupado}
                    onClick={() => { setAviso(null); setRecusando(c.convite_id); }}>
                    Recusar
                  </button>
                </div>
              )}
              {falta && <p className="mt-2 text-xs text-zinc-500">Crie sua senha primeiro.</p>}
              {avisoDa(c.convite_id)}
            </li>
          ))}
        </ul>
      )}
    </>
  );

  return (
    <Coluna>
      <h1 className="mb-8 text-sm font-semibold text-zinc-400">Seus convites</h1>
      {avisoDa("geral")}
      {falta ? (
        <ol className="space-y-10">
          <Etapa numero={1} titulo="Crie sua senha">
            <FormSenha
              ocupado={ocupado}
              aoSalvar={async (senha) => {
                setOcupado(true);
                setAviso(null);
                const res = await definirSenha(senha);
                setOcupado(false);
                if (res.sucesso) {
                  setEstado((e) => (e.fase === "pronto" ? { ...e, definirSenha: false } : e));
                  setAviso({ linha: "geral", tipo: "ok", texto: "Senha salva. Agora é só aceitar o convite." });
                } else {
                  setAviso({ linha: "senha", tipo: "erro", texto: res.mensagem });
                }
              }}
            />
            {avisoDa("senha")}
          </Etapa>
          <Etapa numero={2} titulo="Aceite o convite">{listaDeConvites}</Etapa>
        </ol>
      ) : (
        listaDeConvites
      )}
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

const FormSenha: React.FC<{ ocupado: boolean; aoSalvar: (senha: string) => void }> = ({ ocupado, aoSalvar }) => {
  const [senha, setSenha] = useState("");
  const [confirmacao, setConfirmacao] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        const problema = validarSenha(senha, confirmacao);
        setErro(problema);
        if (!problema) aoSalvar(senha);
      }}
    >
      <div className="flex flex-wrap gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="convite-senha">Senha</Label>
          <Input id="convite-senha" type="password" autoComplete="new-password" value={senha}
            onChange={(e) => setSenha(e.target.value)} className="w-56 max-w-full" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="convite-senha-confirmacao">Repita a senha</Label>
          <Input id="convite-senha-confirmacao" type="password" autoComplete="new-password" value={confirmacao}
            onChange={(e) => setConfirmacao(e.target.value)} className="w-56 max-w-full" />
        </div>
      </div>
      <p className="text-xs text-zinc-500">Pelo menos 8 caracteres. É com ela que você entra no painel.</p>
      {erro && <p role="alert" className="text-sm text-red-400">{erro}</p>}
      <Button type="submit" disabled={ocupado}>Salvar senha</Button>
    </form>
  );
};
