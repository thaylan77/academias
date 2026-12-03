import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  MeuConvite,
  Resultado,
  aceitarConvite,
  definirSenha,
  listarMeusConvites,
  meuConviteAceito,
  recusarConvite,
  renovarSessao,
  senhaGravada,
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

// Aviso preso a um convite, ao formulário da senha ou ao topo da tela
// ("geral": também os de convites que saíram da lista).
type Aviso = { linha: string; tipo: "ok" | "erro"; texto: string };

const DIA_E_MES = new Intl.DateTimeFormat("pt-BR", { day: "numeric", month: "long" });

// Senha salva ou convite aceito, mas o token novo ainda não vale para o vínculo
// (vale_a_partir). A tela oferece renovar de novo, sem repetir a senha nem o aceite.
// "incerto": a resposta do aceite se perdeu e a repetição também; a tela
// repete o aceite antes de renovar ou de liberá-lo (retomarAceite).
// `nome` falta quando a pendência veio de uma montagem anterior da tela.
type Pendente =
  | { tipo: "senha" }
  | { tipo: "senha_incerta" }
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
export type RenovacaoQueFalta = { academiaId?: string; conviteId?: string; incerto?: true } | null;

/**
 * Aceite com a resposta perdida: repete o aceite. aceitar_convite trava o
 * convite e o vínculo, então a repetição espera uma tentativa ainda em
 * andamento; se ela gravou, a repetição recusa (convite_invalido ou
 * ja_membro), e só então meu_convite_aceito decide pelo id do convite. null:
 * ainda sem resposta definitiva (sem conexão).
 */
export async function retomarAceite(conviteId: string, academiaId: string): Promise<Resultado | null> {
  const res = await aceitarConvite(conviteId, academiaId);
  if (res.sucesso) return res;
  if (res.hint === null) return null;
  if (res.hint === "convite_invalido" || res.hint === "ja_membro") {
    const aceito = await meuConviteAceito(conviteId).catch(() => null);
    if (aceito === null) return null;
    if (aceito) return { sucesso: true, sessaoRenovada: await renovarSessao(academiaId).catch(() => false) };
  }
  return res;
}

/** Gravação da senha ainda sem resposta definitiva; `motivo`: a recusa que não decidiu (limite, MFA...). */
export type SenhaIncerta = { incerta: true; motivo: string | null };

/**
 * Senha com a resposta perdida: repete a gravação com a mesma senha. A
 * concluir-senha grava a senha e a prova juntas, com a conta travada: a
 * repetição grava de novo (a primeira não chegou) ou encontra a senha já
 * gravada (senha_repetida). Uma recusa antes da gravação (limite de
 * tentativas, MFA) não diz nada sobre a primeira: a prova decide.
 */
export async function retomarSenha(senha: string, repetidaDecide = true): Promise<Resultado | SenhaIncerta> {
  const res = await definirSenha(senha);
  if (res.sucesso || res.hint === "sem_sessao") return res;
  if (res.hint === null) return { incerta: true, motivo: null };
  return decidirPelaProva(res, repetidaDecide);
}

/**
 * Recusa da concluir-senha com uma gravação anterior talvez feita: só a prova
 * desta sessão (gravada na mesma operação da senha) confirma. Sem prova, a
 * senha_repetida é a recusa de sempre só quando é a mesma senha da tentativa
 * incerta (`repetidaDecide`): comparou com a senha atual depois dela. As
 * outras recusas podem ter vindo antes da gravação e seguem incertas.
 */
export async function decidirPelaProva(res: Resultado, repetidaDecide = true): Promise<Resultado | SenhaIncerta> {
  const gravada = await senhaGravada().catch(() => null);
  if (gravada) return { sucesso: true, sessaoRenovada: await renovarSessao().catch(() => false) };
  if (gravada === false && repetidaDecide && !res.sucesso && res.hint === "senha_repetida") return res;
  return { incerta: true, motivo: res.sucesso ? null : res.mensagem };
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
  // Senha incerta: o painel não tem a senha para repetir; só a prova
  // encontrada resolve (uma leitura sem prova pode vir antes da gravação).
  if (falta.incerto) {
    const gravada = await senhaGravada().catch(() => null);
    if (!gravada) return "incerto";
  }
  return (await renovarSessao(falta.academiaId).catch(() => false)) ? "ok" : "falhou";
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
 */
export const ConvitesTela: React.FC<{
  aoAceitar: (academiaId: string) => void;
  aoIrParaPainel: () => void;
  aoGravar?: (fim: Promise<RenovacaoQueFalta>) => void;
  gravacaoAnterior?: Promise<RenovacaoQueFalta>;
}> = ({ aoAceitar, aoIrParaPainel, aoGravar, gravacaoAnterior }) => {
  // Roda a gravação e a entrega ao painel antes de esperar por ela.
  const gravando = (fazer: () => Promise<RenovacaoQueFalta>) => {
    const fim = fazer();
    aoGravar?.(fim);
    return fim;
  };
  const [estado, setEstado] = useState<Estado>({ fase: "carregando" });
  const [aviso, setAviso] = useState<Aviso | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [recusando, setRecusando] = useState<string | null>(null);
  const [pendente, setPendente] = useState<Pendente | null>(null);
  const geracao = useRef(0);
  // Trava síncrona: dois cliques antes do próximo render não disparam duas ações.
  const emAndamento = useRef(false);
  // Tela ainda montada: ação que termina depois de sair da rota ou de trocar
  // de login (a chave remonta a tela) não abre academia nenhuma.
  const viva = useRef(true);
  // Senha da gravação incerta, para repeti-la. Só em memória, nesta montagem.
  const senhaRetida = useRef<string | null>(null);
  // Incerteza herdada de outra montagem: a senha daquela tentativa não ficou, e
  // ela pode ainda estar a caminho. Só a prova a encerra (nunca uma recusa).
  const incertezaDesconhecida = useRef(false);
  useEffect(() => {
    viva.current = true;
    return () => {
      viva.current = false;
    };
  }, []);

  // Carrega a situação da conta e os convites. Com `manterSeFalhar`, uma falha
  // não troca a tela já carregada pelo erro (recarga depois de uma ação).
  const carregar = useCallback(async (manterSeFalhar = false) => {
    const minha = ++geracao.current;
    try {
      const conta = await situacaoDaConta();
      const novo: Estado = conta.sessao
        ? { fase: "pronto", definirSenha: conta.definirSenha, convites: await listarMeusConvites() }
        : { fase: "sem_sessao" };
      if (minha === geracao.current) setEstado(novo);
    } catch {
      if (minha !== geracao.current) return;
      if (manterSeFalhar) {
        setAviso({ linha: "geral", tipo: "erro", texto: "Não foi possível atualizar a lista. Recarregue a página." });
      } else {
        setEstado({ fase: "erro" });
      }
    }
  }, []);

  useEffect(() => {
    carregar();
    return () => {
      geracao.current++;
    };
  }, [carregar]);

  // Gravação herdada de uma montagem anterior: trava as ações até ela
  // terminar e assume a renovação que ainda faltar. Lida só na montagem.
  const herdada = useRef(gravacaoAnterior);
  useEffect(() => {
    const anterior = herdada.current;
    if (!anterior) return;
    emAndamento.current = true;
    setOcupado(true);
    let vale = true;
    void anterior
      .catch((): RenovacaoQueFalta => null)
      .then(async (falta) => {
        if (!vale) return;
        // Senha incerta: o formulário (ou o aceite) segue disponível e confere de novo.
        if (falta?.academiaId && falta.incerto && falta.conviteId) {
          setPendente({ tipo: "incerto", academiaId: falta.academiaId, conviteId: falta.conviteId });
        } else if (falta?.academiaId) setPendente({ tipo: "aceite", academiaId: falta.academiaId });
        else if (falta?.incerto) {
          incertezaDesconhecida.current = true;
          setPendente({ tipo: "senha_incerta" });
        }
        else if (falta) setPendente({ tipo: "senha" });
        await carregar(true);
      })
      .finally(() => {
        if (!vale) return;
        emAndamento.current = false;
        setOcupado(false);
      });
    return () => {
      vale = false;
    };
  }, [carregar]);

  // Roda uma ação por vez, sempre liberando os botões no fim.
  const executar = async (acao: () => Promise<void>) => {
    if (emAndamento.current) return;
    emAndamento.current = true;
    setOcupado(true);
    setAviso(null);
    try {
      await acao();
    } catch {
      setAviso({ linha: "geral", tipo: "erro", texto: "Não foi possível concluir. Verifique a conexão e tente de novo." });
    } finally {
      emAndamento.current = false;
      setOcupado(false);
    }
  };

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

  const aceitar = (c: MeuConvite) =>
    executar(async () => {
      let res!: Resultado;
      let incerto = false;
      await gravando(async () => {
        res = await aceitarConvite(c.convite_id, c.academia_id);
        // Resposta perdida: repete o aceite até uma resposta definitiva. Sem
        // ela (ainda sem conexão), fica incerto.
        if (!res.sucesso && res.hint === null) {
          const definitiva = await retomarAceite(c.convite_id, c.academia_id);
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
      if (res.hint === "senha_pendente") {
        geracao.current++;
        setEstado((e) => (e.fase === "pronto" ? { ...e, definirSenha: true } : e));
      }
      if (res.hint === "convite_invalido") {
        // O convite sai da lista: o aviso vai para o topo.
        await carregar(true);
        setAviso({ linha: "geral", tipo: "erro", texto: res.mensagem });
        return;
      }
      setAviso({ linha: c.convite_id, tipo: "erro", texto: res.mensagem });
    });

  const recusar = (c: MeuConvite) =>
    executar(async () => {
      const res = await recusarConvite(c.convite_id);
      setRecusando(null);
      if (tratarSemSessao(res)) return;
      if (res.sucesso || res.hint === "convite_invalido") {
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

  const salvarSenha = (senha: string) =>
    executar(async () => {
      // Uma gravação anterior incerta (outra tentativa, ou outra montagem da
      // tela): qualquer recusa desta só decide junto com a prova.
      const haviaIncerteza = pendente?.tipo === "senha_incerta";
      let res!: Resultado;
      let motivo: string | null | undefined;
      // Esta própria tentativa ficou sem resposta: é ela que se repete.
      let perdida = false;
      await gravando(async () => {
        res = await definirSenha(senha);
        // Resposta perdida: repete com a mesma senha até uma resposta
        // definitiva. Senha repetida (de uma tentativa que gravou sem
        // resposta): a prova desta sessão decide.
        if (!res.sucesso && res.hint !== "sem_sessao") {
          const definitiva =
            res.hint === null
              ? await retomarSenha(senha, !incertezaDesconhecida.current)
              : res.hint === "senha_repetida" || haviaIncerteza
                ? // Com uma incerteza anterior (de outra senha, talvez ainda a caminho),
                  // a recusa desta não decide nada sobre aquela.
                  await decidirPelaProva(res, !haviaIncerteza)
                : res;
          if ("incerta" in definitiva) {
            motivo = definitiva.motivo;
            perdida = res.hint === null;
            return { incerto: true };
          }
          res = definitiva;
        }
        return res.sucesso && !res.sessaoRenovada ? {} : null;
      });
      if (motivo !== undefined) {
        // A senha fica só nesta montagem da tela, para "Tentar de novo".
        if (viva.current) {
          if (perdida) senhaRetida.current = senha;
          setPendente({ tipo: "senha_incerta" });
          if (motivo) setAviso({ linha: "pendente", tipo: "erro", texto: motivo });
        }
        return;
      }
      senhaRetida.current = null;
      if (res.sucesso) {
        incertezaDesconhecida.current = false;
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
          texto: convites.length ? "Senha salva. Agora é só aceitar o convite." : "Senha salva.",
        });
        return;
      }
      // Resposta definitiva sem gravar: a incerteza acabou.
      setPendente((p) => (p?.tipo === "senha_incerta" ? null : p));
      if (tratarSemSessao(res)) return;
      setAviso({ linha: "senha", tipo: "erro", texto: res.mensagem });
    });

  // Renova de novo, sem repetir a senha nem o aceite. Na gravação incerta,
  // repete o aceite ou a senha até uma resposta definitiva.
  const retomar = (p: Pendente) =>
    executar(async () => {
      const academiaId = p.tipo === "incerto" || p.tipo === "aceite" ? p.academiaId : undefined;
      const daSenha = p.tipo === "senha" || p.tipo === "senha_incerta";
      let fim = "falhou" as "renovou" | "falhou" | "nao_gravado" | "incerto";
      let recusa = "";
      await gravando(async () => {
        if (p.tipo === "incerto" || p.tipo === "senha_incerta") {
          const senha = senhaRetida.current;
          const retomada =
            p.tipo === "incerto"
              ? await retomarAceite(p.conviteId, p.academiaId)
              : senha
                ? await retomarSenha(senha, !incertezaDesconhecida.current)
                : null;
          const res = retomada && "incerta" in retomada ? null : retomada;
          if (retomada && "incerta" in retomada) recusa = retomada.motivo ?? "";
          if (res === null) {
            fim = "incerto";
            return p.tipo === "incerto" ? { academiaId, conviteId: p.conviteId, incerto: true } : { incerto: true };
          }
          if (!res.sucesso) {
            fim = "nao_gravado";
            recusa = res.mensagem;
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
        setAviso({ linha: "pendente", tipo: "erro", texto: recusa || "A conexão ainda não voltou. Tente de novo em instantes." });
        return;
      }
      if (p.tipo === "senha_incerta") senhaRetida.current = null;
      if (fim === "nao_gravado") {
        setPendente(null);
        if (p.tipo === "senha_incerta") {
          setAviso({ linha: "senha", tipo: "erro", texto: recusa });
          return;
        }
        await carregar(true);
        setAviso({ linha: "geral", tipo: "erro", texto: recusa });
        return;
      }
      if (daSenha) {
        // A senha está gravada: a marca saiu.
        incertezaDesconhecida.current = false;
        geracao.current++;
        setEstado((e) => (e.fase === "pronto" ? { ...e, definirSenha: false } : e));
      }
      if (fim === "falhou") {
        if (p.tipo === "incerto") setPendente({ tipo: "aceite", academiaId: p.academiaId, nome: p.nome });
        if (p.tipo === "senha_incerta") setPendente({ tipo: "senha" });
        setAviso({ linha: "pendente", tipo: "erro", texto: "Ainda não foi possível atualizar a sessão." });
        return;
      }
      setPendente(null);
      if (!daSenha && academiaId) {
        aoAceitar(academiaId);
        return;
      }
      setAviso({
        linha: "geral",
        tipo: "ok",
        texto: convites.length ? "Senha salva. Agora é só aceitar o convite." : "Senha salva.",
      });
    });

  // Senha incerta numa montagem nova: a senha não ficou; o formulário a pede de novo.
  const podeRetomar = pendente !== null && (pendente.tipo !== "senha_incerta" || senhaRetida.current !== null);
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
          nota: senhaRetida.current
            ? "Com a conexão de volta, tente de novo: a mesma senha é enviada outra vez."
            : "Digite a senha de novo no formulário abaixo: se ela já tinha sido gravada, a tela confere e segue.",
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
      {podeRetomar && (
        <Button size="sm" variant="outline" className="mt-3" disabled={ocupado} onClick={() => retomar(pendente)}>
          {pendente.tipo === "incerto" || pendente.tipo === "senha_incerta" ? "Tentar de novo" : "Atualizar a sessão"}
        </Button>
      )}
      <p className="mt-2 text-xs text-zinc-500">{bloqueio.nota}</p>
      {avisoDa("pendente")}
    </div>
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
                  disabled={ocupado} aria-label={`Confirmar a recusa do convite de ${c.academia_nome}`}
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
                <button type="button" className={acaoTexto} disabled={ocupado}
                  aria-label={`Recusar o convite de ${c.academia_nome}`}
                  onClick={() => { setAviso(null); setRecusando(c.convite_id); }}>
                  Recusar
                </button>
              </div>
            )}
            {c.academia_ativa && falta && <p className="mt-2 text-xs text-zinc-500">Crie sua senha primeiro.</p>}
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
      {falta || pendente?.tipo === "senha_incerta" ? (
        <ol className="mt-4 space-y-10">
          <Etapa numero={1} titulo="Crie sua senha">
            {/* Tentativa incerta guardada: só ela resolve ("Tentar de novo", com a
                mesma senha). Outra senha agora poderia ser recusada antes de a
                tentativa incerta chegar ao servidor. */}
            {pendente?.tipo === "senha_incerta" && senhaRetida.current ? (
              <p className="text-sm text-zinc-400">A senha enviada ainda está sendo conferida. Use "Tentar de novo" acima.</p>
            ) : (
              <FormSenha ocupado={ocupado} erroDoServidor={aviso?.linha === "senha" ? aviso.texto : null}
                aoEditar={() => { if (aviso?.linha === "senha") setAviso(null); }} aoSalvar={salvarSenha} />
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
