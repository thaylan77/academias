import React, { useEffect, useRef, useState } from "react";
import {
  AcademiaPublica,
  MatriculaOnlinePayload,
} from "../../types/app";
import { buscarAcademiaPublica, submeterMatriculaOnline } from "../../lib/supabase";
import {
  cn,
  formatarCPF,
  formatarTelefone,
  formatarMoeda,
  formatarDiaSemana,
  calcularIdade,
} from "../../lib/utils";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";

// Matrícula pública: tema claro próprio (tokens algodao, faixa, tatame e
// ponteira em src/index.css), separado do resto do app, que é escuro.

const ETAPAS = 4;

/**
 * Telefone digitado, colado ou preenchido pelo navegador. Nunca corta nem
 * troca dígitos: número com mais de 11 dígitos fica visível, sem máscara, e
 * o envio recusa (telefoneCompleto), pedindo só DDD e número.
 *
 * Só o "+55" explícito é tirado como código do país. Sem "+", um 55 no
 * começo é sempre DDD (RS): adivinhar o código do país por tamanho ou por
 * tipo de colagem já trocou DDD em casos de colagem parcial.
 */
export function telefoneNacional(novo: string): string {
  const texto = novo.trim();
  let digitos = texto.replace(/\D/g, "");
  if (texto.startsWith("+55")) {
    digitos = digitos.slice(2);
  } else if (texto.startsWith("+")) {
    // Outro país: fica como veio, com o "+", e o envio recusa.
    return `+${digitos}`;
  }
  return digitos.length <= 11 ? formatarTelefone(digitos) : digitos;
}

// DDDs em uso no Brasil (Anatel).
const DDDS = new Set([
  11, 12, 13, 14, 15, 16, 17, 18, 19, 21, 22, 24, 27, 28, 31, 32, 33, 34, 35, 37, 38,
  41, 42, 43, 44, 45, 46, 47, 48, 49, 51, 53, 54, 55, 61, 62, 63, 64, 65, 66, 67, 68, 69,
  71, 73, 74, 75, 77, 79, 81, 82, 83, 84, 85, 86, 87, 88, 89,
  91, 92, 93, 94, 95, 96, 97, 98, 99,
]);

/**
 * Telefone brasileiro utilizável: DDD em uso + celular (11 dígitos, começa
 * com 9) ou fixo (10 dígitos, começa de 2 a 5). Número de outro país, não.
 */
export function telefoneCompleto(telefone: string): boolean {
  if (telefone.trim().startsWith("+")) return false;
  const d = telefone.replace(/\D/g, "");
  if (!DDDS.has(Number(d.slice(0, 2)))) return false;
  if (d.length === 11) return d[2] === "9";
  if (d.length === 10) return d[2] >= "2" && d[2] <= "5";
  return false;
}

/**
 * Telefone completo em E.164 (55 + DDD + número), como o banco guarda; null
 * se não estiver completo. Mesmo formato de `telefoneE164` em lib/alunos,
 * repetido aqui para a página pública não carregar o código do painel.
 */
export function telefoneE164(telefone: string): string | null {
  return telefoneCompleto(telefone) ? `55${telefone.replace(/\D/g, "")}` : null;
}

const CAMPO =
  "mt-1.5 h-11 rounded-md border-faixa/20 bg-white text-base text-faixa placeholder:text-faixa/40 focus-visible:ring-tatame";
const ROTULO = "text-sm font-semibold text-faixa";
const AJUDA = "mt-1.5 text-sm text-faixa/65";

/**
 * A faixa preta com a ponteira vermelha: cada etapa preenchida ganha um grau
 * (uma fita branca na ponteira), como a faixa de quem treina.
 */
function Faixa({ graus }: { graus: number }) {
  return (
    <div
      role="progressbar"
      aria-label="Etapas da matrícula preenchidas"
      aria-valuemin={0}
      aria-valuemax={ETAPAS}
      aria-valuenow={graus}
      aria-valuetext={`${graus} de ${ETAPAS} etapas`}
      className="flex h-4 w-full overflow-hidden rounded-[3px] bg-faixa"
    >
      <div className="flex-1" />
      <div className="flex w-[34%] max-w-[9rem] items-stretch justify-evenly bg-ponteira px-1.5">
        {Array.from({ length: ETAPAS }, (_, i) => (
          <span
            key={i}
            data-grau={i < graus ? "cheio" : "vazio"}
            className={cn(
              "my-0.5 w-1.5 transition-colors duration-300 motion-reduce:transition-none",
              i < graus ? "bg-white" : "bg-white/15"
            )}
          />
        ))}
      </div>
      <div className="w-3" />
    </div>
  );
}

function Etapa({
  numero,
  titulo,
  descricao,
  children,
}: {
  numero: number;
  titulo: string;
  descricao?: string;
  children: React.ReactNode;
}) {
  const id = `etapa-${numero}`;
  return (
    <section aria-labelledby={id} className="border-t border-faixa/15 pt-8">
      <h2 id={id} className="flex items-baseline gap-3 text-xl font-bold text-faixa">
        <span className="tabular-nums text-faixa/45">{numero}</span>
        {titulo}
      </h2>
      {descricao && <p className="mt-1.5 text-base text-faixa/70">{descricao}</p>}
      <div className="mt-6">{children}</div>
    </section>
  );
}

function TelaClara({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-[70vh] bg-algodao text-faixa">
      <div className="mx-auto max-w-[640px] px-4 pb-16 pt-12">{children}</div>
    </div>
  );
}

interface MatriculaPageProps {
  slug: string;
}

export const MatriculaPage: React.FC<MatriculaPageProps> = ({ slug }) => {
  const [academia, setAcademia] = useState<AcademiaPublica | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [falhaAoCarregar, setFalhaAoCarregar] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [erroMsg, setErroMsg] = useState<string | null>(null);
  // Erro de um campo específico, mostrado junto dele (com foco nele).
  const [erroCampo, setErroCampo] = useState<{
    campo: "telefone" | "responsavelTelefone";
    mensagem: string;
  } | null>(null);
  const campoTelefone = useRef<HTMLInputElement>(null);
  const campoResponsavelTelefone = useRef<HTMLInputElement>(null);
  // O aviso geral fica no topo, longe do botão: recebe o foco quando aparece.
  const avisoErro = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (erroMsg) avisoErro.current?.focus();
  }, [erroMsg]);
  const [enviada, setEnviada] = useState<{ nome: string; id: string | null } | null>(null);

  // Form states
  const [nome, setNome] = useState("");
  const [cpf, setCpf] = useState("");
  const [dataNascimento, setDataNascimento] = useState("");
  const [telefone, setTelefone] = useState("");
  const [email, setEmail] = useState("");

  // Responsável (se menor de 18)
  const [responsavelNome, setResponsavelNome] = useState("");
  const [responsavelCpf, setResponsavelCpf] = useState("");
  const [responsavelTelefone, setResponsavelTelefone] = useState("");
  const [responsavelEmail, setResponsavelEmail] = useState("");

  // Saúde e emergência
  const [contatoEmergencia, setContatoEmergencia] = useState("");
  const [observacoesMedicas, setObservacoesMedicas] = useState("");

  // Seleções
  const [planoId, setPlanoId] = useState<string>("");
  const [turmasSelecionadas, setTurmasSelecionadas] = useState<string[]>([]);
  const [aceiteTermo, setAceiteTermo] = useState<boolean>(false);

  const idade = calcularIdade(dataNascimento);
  // O banco decide a maioridade pela data da academia (hoje_academia), que
  // pode estar num fuso diferente do navegador. Se ele recusar por menor sem
  // responsável, a página passa a exigir o responsável mesmo que a conta
  // local diga 18 anos, mas só para a data de nascimento que ele recusou:
  // corrigir a data (mesmo com o envio ainda pendente) desfaz a exigência.
  const [responsavelExigidoPara, setResponsavelExigidoPara] = useState<string | null>(null);
  const isMenor =
    (idade !== null && idade < 18) || (dataNascimento !== "" && responsavelExigidoPara === dataNascimento);

  // Cada carga ganha um número; só a mais recente pode mexer na tela. Trocar
  // de unidade com uma consulta pendente não deixa a resposta atrasada
  // (sucesso ou falha) da unidade anterior sobrescrever a atual.
  const cargaAtual = useRef(0);

  useEffect(() => {
    carregarDados();
    // Ao trocar de unidade (o App remonta a página por unidade) ou sair da
    // tela, invalida tudo o que estava pendente: nada de rolar a página nova
    // nem mexer em estado com a resposta de uma consulta ou envio antigos.
    return () => {
      cargaAtual.current++;
    };
  }, [slug]);

  const carregarDados = async () => {
    const carga = ++cargaAtual.current;
    setLoading(true);
    setSubmitting(false);
    setFalhaAoCarregar(false);
    setErroMsg(null);
    setEnviada(null);
    // Turmas e plano são de uma unidade: não passam para a outra.
    setTurmasSelecionadas([]);
    setPlanoId("");
    setResponsavelExigidoPara(null);
    try {
      const data = await buscarAcademiaPublica(slug);
      if (carga !== cargaAtual.current) return;
      setAcademia(data);
      if (data && data.planos.length > 0) {
        setPlanoId(data.planos[0].id);
      }
    } catch {
      if (carga !== cargaAtual.current) return;
      setAcademia(null);
      setFalhaAoCarregar(true);
    } finally {
      if (carga === cargaAtual.current) setLoading(false);
    }
  };

  // Aparelho compartilhado (recepção, celular da família): a próxima
  // matrícula não pode herdar nada da anterior, muito menos dados de saúde.
  const limparFormulario = () => {
    setNome("");
    setCpf("");
    setDataNascimento("");
    setResponsavelExigidoPara(null);
    setTelefone("");
    setEmail("");
    setResponsavelNome("");
    setResponsavelCpf("");
    setResponsavelTelefone("");
    setResponsavelEmail("");
    setContatoEmergencia("");
    setObservacoesMedicas("");
    setTurmasSelecionadas([]);
    setPlanoId(academia?.planos[0]?.id ?? "");
    setAceiteTermo(false);
    setErroMsg(null);
    setEnviada(null);
  };

  const toggleTurma = (id: string) => {
    if (turmasSelecionadas.includes(id)) {
      setTurmasSelecionadas(turmasSelecionadas.filter((t) => t !== id));
    } else {
      setTurmasSelecionadas([...turmasSelecionadas, id]);
    }
  };

  const recusarTelefone = (campo: "telefone" | "responsavelTelefone", mensagem: string) => {
    setErroCampo({ campo, mensagem });
    (campo === "telefone" ? campoTelefone : campoResponsavelTelefone).current?.focus();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErroMsg(null);
    setErroCampo(null);

    // Validações no front
    if (!nome.trim()) {
      setErroMsg("Preencha o nome completo do aluno.");
      return;
    }

    if (!aceiteTermo) {
      setErroMsg("Para enviar, marque que leu e concorda com o termo de adesão.");
      return;
    }

    if (isMenor) {
      if (!responsavelNome.trim() || !responsavelCpf.trim()) {
        setErroMsg("Aluno com menos de 18 anos precisa do nome e do CPF do responsável legal.");
        return;
      }
    }

    // A recepção confirma pelo WhatsApp: número incompleto não pode passar.
    // O erro aparece junto do campo e o foco vai para ele (o botão fica no fim
    // da página, longe do aviso do topo).
    if (!telefoneCompleto(telefone)) {
      recusarTelefone(
        "telefone",
        "Confira o WhatsApp: informe o DDD e o número (celular com 9 na frente, ou fixo), sem o código do país."
      );
      return;
    }
    if (isMenor && responsavelTelefone.trim() && !telefoneCompleto(responsavelTelefone)) {
      recusarTelefone(
        "responsavelTelefone",
        "Confira o WhatsApp do responsável: informe o DDD e o número (celular com 9 na frente, ou fixo), sem o código do país."
      );
      return;
    }

    setSubmitting(true);

    // Telefones vão em E.164 (55 + DDD + número), como o banco guarda.
    const payload: MatriculaOnlinePayload = {
      nome: nome.trim(),
      cpf: cpf.trim() || undefined,
      data_nascimento: dataNascimento || undefined,
      telefone: telefoneE164(telefone) ?? undefined,
      email: email.trim() || undefined,
      responsavel_nome: isMenor ? responsavelNome.trim() : undefined,
      responsavel_cpf: isMenor ? responsavelCpf.trim() : undefined,
      responsavel_telefone: isMenor ? telefoneE164(responsavelTelefone) ?? "" : undefined,
      responsavel_email: isMenor ? responsavelEmail.trim() || undefined : undefined,
      contato_emergencia: contatoEmergencia.trim() || undefined,
      observacoes_medicas: observacoesMedicas.trim() || undefined,
      aceite_termo: true,
      plano_id: planoId || undefined,
      turma_ids: turmasSelecionadas.length > 0 ? turmasSelecionadas : undefined,
    };

    // A resposta pertence à unidade em que o envio foi feito: se a página
    // trocou de unidade (nova carga) enquanto esperava, ela é descartada.
    const carga = cargaAtual.current;
    const nascimentoEnviado = dataNascimento;
    const res = await submeterMatriculaOnline(slug, payload);
    if (carga !== cargaAtual.current) return;
    setSubmitting(false);

    if (res.sucesso) {
      // Só mostra o número que o banco devolveu: nunca um protocolo inventado.
      setEnviada({ nome: nome.trim(), id: res.matricula_id || null });
      window.scrollTo({ top: 0, behavior: "smooth" });
    } else {
      if (res.codigo === "menor_sem_responsavel") {
        setResponsavelExigidoPara(nascimentoEnviado);
        setErroMsg("Na data da academia, o aluno ainda tem menos de 18 anos: preencha o nome e o CPF do responsável legal, logo abaixo da data de nascimento, e envie de novo.");
      } else {
        setErroMsg(res.mensagem || "Não foi possível enviar a matrícula. Tente de novo ou fale com a recepção.");
      }
    }
  };

  if (loading) {
    return (
      <TelaClara>
        <p role="status" className="text-base text-faixa/70">
          Carregando formulário de matrícula...
        </p>
      </TelaClara>
    );
  }

  if (falhaAoCarregar) {
    return (
      <TelaClara>
        <h1 className="text-3xl font-extrabold tracking-[-0.02em]">Não foi possível abrir a matrícula</h1>
        <p className="mt-3 text-base text-faixa/75">
          Confira a conexão e tente de novo. Se continuar, fale com a recepção da academia.
        </p>
        <Button
          type="button"
          onClick={carregarDados}
          className="mt-8 h-11 rounded-md bg-faixa px-6 text-base font-semibold text-white hover:bg-faixa/90 focus-visible:ring-tatame focus-visible:ring-offset-algodao"
        >
          Tentar de novo
        </Button>
      </TelaClara>
    );
  }

  if (!academia || !academia.matricula_online_aberta) {
    return (
      <TelaClara>
        <h1 className="text-3xl font-extrabold tracking-[-0.02em]">Matrículas online fechadas</h1>
        <p className="mt-3 text-base text-faixa/75">
          <strong className="font-semibold text-faixa">{academia?.nome || slug}</strong> não está recebendo
          matrículas pelo site agora. Fale com a recepção da academia para saber de vagas e horários.
        </p>
      </TelaClara>
    );
  }

  if (enviada) {
    return (
      <TelaClara>
        <Faixa graus={ETAPAS} />
        <h1 className="mt-10 text-[2.5rem] font-extrabold leading-[1.1] tracking-[-0.02em]">Matrícula enviada</h1>
        <p className="mt-4 text-lg text-faixa/80">
          A matrícula de <strong className="font-semibold text-faixa">{enviada.nome}</strong> em{" "}
          <strong className="font-semibold text-faixa">{academia.nome}</strong> chegou à recepção. Ela fica
          pendente até a recepção confirmar.
        </p>

        {enviada.id && (
          <p className="mt-6 text-sm text-faixa/65">
            Número da solicitação: <span className="break-all text-faixa">{enviada.id}</span>
          </p>
        )}

        <h2 className="mt-10 text-xl font-bold">O que acontece agora</h2>
        <ol className="mt-3 list-decimal space-y-2 pl-5 text-base text-faixa/80">
          <li>A recepção fala com você pelo WhatsApp informado para confirmar o plano e o início.</li>
          <li>Na primeira aula, peça na recepção o acesso ao portal do aluno e ao check-in por QR.</li>
        </ol>

        <Button
          type="button"
          variant="outline"
          onClick={limparFormulario}
          className="mt-10 h-11 rounded-md border-faixa/25 bg-transparent px-6 text-base font-semibold text-faixa hover:bg-faixa/5 hover:text-faixa focus-visible:ring-tatame focus-visible:ring-offset-algodao"
        >
          Fazer outra matrícula
        </Button>
      </TelaClara>
    );
  }

  // Progresso: uma etapa conta quando o que ela pede está preenchido. Saúde é
  // opcional: conta quando há algo nela ou quando a pessoa já chegou ao termo.
  const turmasOk = academia.turmas.length === 0 || turmasSelecionadas.length > 0;
  const dadosOk =
    nome.trim() !== "" &&
    dataNascimento !== "" &&
    telefone.trim() !== "" &&
    (!isMenor || (responsavelNome.trim() !== "" && responsavelCpf.trim() !== ""));
  const saudeOk = contatoEmergencia.trim() !== "" || observacoesMedicas.trim() !== "" || aceiteTermo;
  const graus = [turmasOk, dadosOk, saudeOk, aceiteTermo].filter(Boolean).length;

  const plano = academia.planos.find((p) => p.id === planoId);
  const turmasEscolhidas = academia.turmas.filter((t) => turmasSelecionadas.includes(t.id));

  return (
    <div className="bg-algodao text-faixa">
      {/* A faixa acompanha a rolagem logo abaixo do cabeçalho do app. */}
      <div className="sticky top-16 z-30 border-b border-faixa/10 bg-algodao/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-[640px] items-center gap-3 px-4 py-3">
          <Faixa graus={graus} />
          <span className="shrink-0 text-sm tabular-nums text-faixa/70" aria-hidden="true">
            {graus} de {ETAPAS}
          </span>
        </div>
      </div>

      <div className="mx-auto max-w-[640px] px-4 pb-20 pt-10">
        <h1 className="text-[2.5rem] font-extrabold leading-[1.1] tracking-[-0.02em]">{academia.nome}</h1>
        <p className="mt-3 text-lg text-faixa/75">
          Matrícula em {ETAPAS} etapas. A recepção confirma pelo WhatsApp que você informar.
        </p>

        {erroMsg && (
          <div
            ref={avisoErro}
            tabIndex={-1}
            role="alert"
            className="mt-8 border-l-4 border-ponteira bg-white px-4 py-3 text-base text-faixa focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-tatame"
          >
            <p className="font-semibold">Não foi possível enviar</p>
            <p className="mt-1 text-faixa/80">{erroMsg}</p>
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-10">
          {/* Durante o envio nada se edita: a resposta (aceite ou recusa) é
              sempre sobre os dados que estão na tela. */}
          <fieldset disabled={submitting} className="m-0 min-w-0 space-y-10 border-0 p-0">
          <Etapa numero={1} titulo="Turmas e plano" descricao="Marque as turmas que pretende frequentar.">
            {academia.turmas.length === 0 ? (
              <p className="text-base text-faixa/70">
                Ainda não há turmas abertas pelo site. A recepção combina os horários com você depois do envio.
              </p>
            ) : (
              <fieldset>
                <legend className="sr-only">Turmas</legend>
                <div className="space-y-3">
                  {academia.turmas.map((turma) => {
                    const selecionada = turmasSelecionadas.includes(turma.id);
                    return (
                      <label
                        key={turma.id}
                        className={cn(
                          "flex cursor-pointer gap-3 rounded-md border bg-white p-4 transition-colors motion-reduce:transition-none",
                          "has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-tatame has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-algodao",
                          selecionada ? "border-tatame bg-tatame/[0.06]" : "border-faixa/15 hover:border-faixa/35"
                        )}
                      >
                        <input
                          type="checkbox"
                          checked={selecionada}
                          onChange={() => toggleTurma(turma.id)}
                          className="mt-1 h-5 w-5 shrink-0 cursor-pointer accent-tatame"
                        />
                        <span className="min-w-0">
                          <span className="block text-base font-semibold text-faixa">{turma.nome}</span>
                          <span className="block text-sm capitalize text-faixa/60">{turma.publico}</span>
                          <span className="mt-2 block space-y-0.5 text-sm text-faixa/80">
                            {turma.horarios.map((h, idx) => (
                              <span key={idx} className="block">
                                {formatarDiaSemana(h.dia_semana)}, {h.inicio} às {h.fim}
                              </span>
                            ))}
                          </span>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            )}

            {academia.planos.length > 0 && (
              <fieldset className="mt-8">
                <legend className={ROTULO}>Plano de preferência</legend>
                <div className="mt-3 space-y-3">
                  {academia.planos.map((p) => {
                    const ativo = planoId === p.id;
                    return (
                      <label
                        key={p.id}
                        className={cn(
                          "flex cursor-pointer items-center gap-3 rounded-md border bg-white p-4 transition-colors motion-reduce:transition-none",
                          "has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-tatame has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-algodao",
                          ativo ? "border-tatame bg-tatame/[0.06]" : "border-faixa/15 hover:border-faixa/35"
                        )}
                      >
                        <input
                          type="radio"
                          name="plano"
                          value={p.id}
                          checked={ativo}
                          onChange={() => setPlanoId(p.id)}
                          className="h-5 w-5 shrink-0 cursor-pointer accent-tatame"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block text-base font-semibold text-faixa">{p.nome}</span>
                          <span className="block text-sm capitalize text-faixa/60">Cobrança {p.periodicidade}</span>
                        </span>
                        <span className="shrink-0 text-lg font-bold tabular-nums text-faixa">
                          {formatarMoeda(p.valor)}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            )}
          </Etapa>

          <Etapa numero={2} titulo="Dados do aluno">
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <Label htmlFor="nome" required className={ROTULO}>Nome completo do aluno</Label>
                <Input
                  id="nome"
                  autoComplete="name"
                  value={nome}
                  onChange={(e) => setNome(e.target.value)}
                  className={CAMPO}
                  required
                />
              </div>

              <div>
                <Label htmlFor="dataNascimento" required className={ROTULO}>Data de nascimento</Label>
                <Input
                  id="dataNascimento"
                  type="date"
                  value={dataNascimento}
                  onChange={(e) => {
                    setDataNascimento(e.target.value);
                    // O aviso de responsável era sobre a data recusada.
                    if (responsavelExigidoPara !== null) setErroMsg(null);
                  }}
                  className={CAMPO}
                  aria-describedby={idade !== null ? "idadeCalculada" : undefined}
                  required
                />
                {idade !== null && (
                  <p id="idadeCalculada" className={AJUDA}>
                    {idade} anos
                  </p>
                )}
              </div>

              <div>
                <Label htmlFor="cpf" required={!isMenor} className={ROTULO}>
                  CPF do aluno {isMenor && <span className="font-normal text-faixa/60">(opcional para menor)</span>}
                </Label>
                <Input
                  id="cpf"
                  inputMode="numeric"
                  placeholder="000.000.000-00"
                  value={cpf}
                  onChange={(e) => setCpf(formatarCPF(e.target.value))}
                  maxLength={14}
                  className={CAMPO}
                />
              </div>

              <div>
                <Label htmlFor="telefone" required className={ROTULO}>WhatsApp</Label>
                <Input
                  id="telefone"
                  ref={campoTelefone}
                  type="tel"
                  autoComplete="tel-national"
                  placeholder="(00) 00000-0000"
                  value={telefone}
                  onChange={(e) => {
                    setTelefone(telefoneNacional(e.target.value));
                    if (erroCampo?.campo === "telefone") setErroCampo(null);
                  }}
                  className={CAMPO}
                  aria-invalid={erroCampo?.campo === "telefone" || undefined}
                  aria-describedby={erroCampo?.campo === "telefone" ? "telefoneErro" : undefined}
                  required
                />
                {erroCampo?.campo === "telefone" && (
                  <p id="telefoneErro" className="mt-1.5 text-sm font-medium text-ponteira">
                    {erroCampo.mensagem}
                  </p>
                )}
              </div>

              <div>
                <Label htmlFor="email" className={ROTULO}>E-mail</Label>
                <Input
                  id="email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className={CAMPO}
                  aria-describedby="emailAjuda"
                />
                <p id="emailAjuda" className={AJUDA}>É o seu login no portal do aluno.</p>
              </div>
            </div>

            {isMenor && (
              <div className="mt-8 border-l-4 border-tatame pl-5">
                <h3 className="text-lg font-bold text-faixa">Responsável legal</h3>
                <p className="mt-1 text-base text-faixa/70">
                  O aluno tem menos de 18 anos: nome e CPF do responsável são obrigatórios.
                </p>

                <div className="mt-5 grid grid-cols-1 gap-5 sm:grid-cols-2">
                  <div className="sm:col-span-2">
                    <Label htmlFor="responsavelNome" required className={ROTULO}>Nome completo do responsável</Label>
                    <Input
                      id="responsavelNome"
                      value={responsavelNome}
                      onChange={(e) => setResponsavelNome(e.target.value)}
                      className={CAMPO}
                      required
                    />
                  </div>
                  <div>
                    <Label htmlFor="responsavelCpf" required className={ROTULO}>CPF do responsável</Label>
                    <Input
                      id="responsavelCpf"
                      inputMode="numeric"
                      placeholder="000.000.000-00"
                      value={responsavelCpf}
                      onChange={(e) => setResponsavelCpf(formatarCPF(e.target.value))}
                      maxLength={14}
                      className={CAMPO}
                      required
                    />
                  </div>
                  <div>
                    <Label htmlFor="responsavelTelefone" className={ROTULO}>WhatsApp do responsável</Label>
                    <Input
                      id="responsavelTelefone"
                      ref={campoResponsavelTelefone}
                      type="tel"
                      placeholder="(00) 00000-0000"
                      value={responsavelTelefone}
                      onChange={(e) => {
                        setResponsavelTelefone(telefoneNacional(e.target.value));
                        if (erroCampo?.campo === "responsavelTelefone") setErroCampo(null);
                      }}
                      className={CAMPO}
                      aria-invalid={erroCampo?.campo === "responsavelTelefone" || undefined}
                      aria-describedby={
                        erroCampo?.campo === "responsavelTelefone" ? "responsavelTelefoneErro" : undefined
                      }
                    />
                    {erroCampo?.campo === "responsavelTelefone" && (
                      <p id="responsavelTelefoneErro" className="mt-1.5 text-sm font-medium text-ponteira">
                        {erroCampo.mensagem}
                      </p>
                    )}
                  </div>
                  <div className="sm:col-span-2">
                    <Label htmlFor="responsavelEmail" className={ROTULO}>E-mail do responsável</Label>
                    <Input
                      id="responsavelEmail"
                      type="email"
                      value={responsavelEmail}
                      onChange={(e) => setResponsavelEmail(e.target.value)}
                      className={CAMPO}
                      aria-describedby="responsavelEmailAjuda"
                    />
                    <p id="responsavelEmailAjuda" className={AJUDA}>
                      Com ele, o responsável entra no portal do aluno para fazer o check-in.
                    </p>
                  </div>
                </div>
              </div>
            )}
          </Etapa>

          <Etapa
            numero={3}
            titulo="Saúde e emergência"
            descricao="Opcional. Ajuda a equipe a agir rápido se algo acontecer no tatame."
          >
            <div className="space-y-5">
              <div>
                <Label htmlFor="contatoEmergencia" className={ROTULO}>Contato de emergência</Label>
                <Input
                  id="contatoEmergencia"
                  placeholder="Nome e telefone"
                  value={contatoEmergencia}
                  onChange={(e) => setContatoEmergencia(e.target.value)}
                  className={CAMPO}
                />
              </div>

              <div>
                <Label htmlFor="observacoesMedicas" className={ROTULO}>Observações médicas ou alergias</Label>
                <textarea
                  id="observacoesMedicas"
                  rows={3}
                  value={observacoesMedicas}
                  onChange={(e) => setObservacoesMedicas(e.target.value)}
                  className="mt-1.5 w-full rounded-md border border-faixa/20 bg-white px-3 py-2.5 text-base text-faixa placeholder:text-faixa/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-tatame"
                />
              </div>
            </div>
          </Etapa>

          <Etapa numero={4} titulo="Termo de adesão">
            <div
              tabIndex={0}
              aria-label="Texto do termo de adesão"
              className="max-h-44 overflow-y-auto rounded-md border border-faixa/15 bg-white p-4 text-sm leading-relaxed text-faixa/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-tatame"
            >
              <ol className="list-decimal space-y-2 pl-5">
                <li>
                  Declaro estar em plenas condições físicas e mentais para a prática de artes marciais e atividades
                  esportivas de contato, não tendo conhecimento de contraindicação médica.
                </li>
                <li>
                  Comprometo-me a seguir as regras de conduta, respeito aos mestres, instrutores e colegas de treino,
                  bem como o uso obrigatório de uniforme/kimono limpo e equipamentos de segurança.
                </li>
                <li>
                  Em caso de aluno menor de idade, o responsável legal assume integral responsabilidade civil pela
                  autorização da prática esportiva na academia.
                </li>
              </ol>
            </div>

            <label className="mt-5 flex cursor-pointer items-start gap-3">
              <input
                type="checkbox"
                checked={aceiteTermo}
                onChange={(e) => setAceiteTermo(e.target.checked)}
                className="mt-0.5 h-5 w-5 shrink-0 cursor-pointer accent-tatame"
                required
              />
              <span className="text-base text-faixa">
                Li e concordo com o termo de adesão e autorizo o envio dos meus dados para a matrícula na academia.
              </span>
            </label>
          </Etapa>

          <section aria-labelledby="resumo" className="rounded-md border border-faixa/15 bg-white p-5">
            <h2 id="resumo" className="text-base font-bold text-faixa">Resumo</h2>
            <dl className="mt-3 space-y-2 text-base">
              <div className="flex gap-3">
                <dt className="w-16 shrink-0 text-faixa/60">Turmas</dt>
                <dd className="min-w-0 text-faixa">
                  {turmasEscolhidas.length > 0
                    ? turmasEscolhidas.map((t) => t.nome).join(", ")
                    : "A combinar com a recepção"}
                </dd>
              </div>
              {plano && (
                <div className="flex gap-3">
                  <dt className="w-16 shrink-0 text-faixa/60">Plano</dt>
                  <dd className="min-w-0 text-faixa">
                    {plano.nome}, {formatarMoeda(plano.valor)}
                  </dd>
                </div>
              )}
            </dl>

            <Button
              type="submit"
              size="lg"
              disabled={submitting}
              className="mt-6 h-12 w-full rounded-md bg-ponteira text-base font-bold text-white hover:bg-ponteira/90 focus-visible:ring-tatame focus-visible:ring-offset-white active:scale-100"
            >
              {submitting ? "Enviando..." : "Enviar matrícula"}
            </Button>
          </section>
          </fieldset>
        </form>
      </div>
    </div>
  );
};
