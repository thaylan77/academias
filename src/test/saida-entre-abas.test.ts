// Saída global que apaga a sessão guardada em outra aba: a aba que usava a
// mesma sessão recarrega; outra sessão, ou valor novo, não.
import { describe, it, expect, vi, afterEach } from "vitest";
import { vigiarSaidaEntreAbas } from "../lib/saida-entre-abas";

const CHAVE = "sb-teste-auth-token";
const token = (sessao: string) =>
  `x.${btoa(JSON.stringify({ session_id: sessao })).replace(/=+$/, "")}.y`;
const guardado = (sessao: string) => JSON.stringify({ access_token: token(sessao) });

function cliente() {
  let cb: (evento: string, sessao: { access_token: string } | null) => void = () => {};
  return {
    avisar: (sessao: string | null) => cb("SIGNED_IN", sessao ? { access_token: token(sessao) } : null),
    auth: {
      onAuthStateChange: (fn: typeof cb) => {
        cb = fn;
        return { data: { subscription: { unsubscribe: () => {} } } };
      },
    },
  };
}

function evento(oldValue: string | null, newValue: string | null, key = CHAVE) {
  window.dispatchEvent(new StorageEvent("storage", { key, oldValue, newValue, storageArea: window.localStorage }));
}

describe("vigiarSaidaEntreAbas", () => {
  let parar: () => void = () => {};
  afterEach(() => parar());

  it("outra aba apagou a sessão desta aba (saída global): recarrega", () => {
    const c = cliente();
    const recarregar = vi.fn();
    parar = vigiarSaidaEntreAbas(c, CHAVE, recarregar);
    c.avisar("s1");
    evento(guardado("s1"), null);
    expect(recarregar).toHaveBeenCalledTimes(1);
  });

  it("login trocado durante a revogação: esta aba já usa a sessão nova e não recarrega", () => {
    const c = cliente();
    const recarregar = vi.fn();
    parar = vigiarSaidaEntreAbas(c, CHAVE, recarregar);
    c.avisar("s2");
    evento(guardado("s1"), null);
    expect(recarregar).not.toHaveBeenCalled();
  });

  it("valor novo (renovação ou outro login), outra chave ou aba sem sessão: nada", () => {
    const c = cliente();
    const recarregar = vi.fn();
    parar = vigiarSaidaEntreAbas(c, CHAVE, recarregar);
    c.avisar("s1");
    evento(guardado("s1"), guardado("s1"));
    evento(guardado("s1"), guardado("s2"));
    evento(guardado("s1"), null, "outra-chave");
    c.avisar(null);
    evento(guardado("s1"), null);
    expect(recarregar).not.toHaveBeenCalled();
  });
});
