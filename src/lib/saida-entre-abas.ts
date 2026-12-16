// Saída que apaga a sessão guardada direto no localStorage (a saída global
// da senha incerta, que não chama o signOut local do SDK) não gera o
// SIGNED_OUT nas outras abas. Cada aba guarda o session_id que está usando
// (pelos eventos do Auth) e ouve o evento `storage` do navegador: quando a
// sessão guardada some e a que saiu é a desta aba, a aba recarrega e cai no
// login, sem deixar dados na tela. Troca por outro login (valor novo) segue
// pelos eventos do Auth, que as telas já tratam; uma sessão nova gravada por
// outra aba não é tocada.

type ClienteComAuth = {
  auth: {
    onAuthStateChange: (
      cb: (evento: string, sessao: { access_token: string } | null) => void
    ) => { data?: { subscription?: { unsubscribe: () => void } } } | undefined;
  };
};

export function sessaoDoTokenGuardado(valor: string | null): string | null {
  if (!valor) return null;
  try {
    const token = JSON.parse(valor)?.access_token;
    if (typeof token !== "string") return null;
    const base64 = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const claims = JSON.parse(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "=")));
    return typeof claims?.session_id === "string" ? claims.session_id : null;
  } catch {
    return null;
  }
}

function sessaoDoAcesso(token: string): string | null {
  return sessaoDoTokenGuardado(JSON.stringify({ access_token: token }));
}

/** Liga a vigia. Devolve a função que desliga. */
export function vigiarSaidaEntreAbas(
  cliente: ClienteComAuth,
  chave: string,
  recarregar: () => void = () => window.location.reload()
): () => void {
  if (typeof window === "undefined") return () => {};
  let desta: string | null = null;
  const inscricao = cliente.auth.onAuthStateChange((_evento, sessao) => {
    desta = sessao ? sessaoDoAcesso(sessao.access_token) : null;
  });
  const aoMudarArmazenamento = (e: StorageEvent) => {
    if (e.key !== chave || e.storageArea !== window.localStorage) return;
    const saiu = sessaoDoTokenGuardado(e.oldValue);
    // Só a remoção da sessão desta aba.
    if (!saiu || saiu !== desta || e.newValue !== null) return;
    desta = null;
    recarregar();
  };
  window.addEventListener("storage", aoMudarArmazenamento);
  return () => {
    window.removeEventListener("storage", aoMudarArmazenamento);
    inscricao?.data?.subscription?.unsubscribe();
  };
}
