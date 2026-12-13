import React, { useState } from "react";
import { pedirLinkDeAcesso } from "../../lib/convites";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";

/**
 * Pedido de link de acesso por e-mail, sem sessão: para quem foi convidado
 * e ainda não tem senha (ou perdeu a sessão no meio da senha incerta). O
 * link leva a /painel/convites e não cria conta. A resposta é a mesma com
 * ou sem conta para o e-mail.
 */
export const PedirLinkDeAcesso: React.FC<{ idBase: string }> = ({ idBase }) => {
  const [aberto, setAberto] = useState(false);
  const [email, setEmail] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [resposta, setResposta] = useState<{ ok: boolean; texto: string } | null>(null);

  if (!aberto) {
    return (
      <button
        type="button"
        className="text-sm text-zinc-400 underline-offset-4 hover:text-white hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500 rounded-sm"
        onClick={() => setAberto(true)}
      >
        Recebeu um convite e ainda não tem senha? Receber um link de acesso
      </button>
    );
  }

  const enviar = async (e: React.FormEvent) => {
    e.preventDefault();
    setEnviando(true);
    setResposta(null);
    const res = await pedirLinkDeAcesso(email.trim());
    setEnviando(false);
    setResposta(
      res.sucesso
        ? { ok: true, texto: "Se houver uma conta com esse e-mail, o link chega em instantes. Ele abre a tela de convites." }
        : { ok: false, texto: res.mensagem }
    );
  };

  return (
    <form onSubmit={enviar} className="space-y-2" aria-label="Receber um link de acesso">
      <Label htmlFor={`${idBase}-link-email`}>E-mail do convite</Label>
      <div className="flex gap-2">
        <Input
          id={`${idBase}-link-email`}
          type="email"
          autoComplete="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <Button type="submit" variant="outline" disabled={enviando}>
          {enviando ? "Enviando..." : "Enviar link"}
        </Button>
      </div>
      {resposta && (
        <p role={resposta.ok ? "status" : "alert"} className={`text-sm ${resposta.ok ? "text-emerald-400" : "text-red-400"}`}>
          {resposta.texto}
        </p>
      )}
    </form>
  );
};
