import { assertEquals, assertRejects } from "@std/assert";
import { type Clientes, depsBase } from "../_shared/clientes.ts";

// Adaptador real (depsBase) com um cliente do Supabase simulado só no
// auth.getUser, devolvendo a resposta HTTP que o Auth daria.
function comGetUser(resposta: { user?: { id: string }; status?: number }): Clientes {
  const servico = {
    auth: {
      getUser: () =>
        Promise.resolve(
          resposta.status
            ? { data: { user: null }, error: { status: resposta.status, message: "x" } }
            : { data: { user: resposta.user }, error: null },
        ),
    },
  };
  return { servico, publico: servico } as unknown as Clientes;
}

Deno.test("token aceito pelo Auth: devolve o id do usuário", async () => {
  assertEquals(await depsBase(comGetUser({ user: { id: "u1" } })).usuarioDoToken("jwt"), "u1");
});

Deno.test("recusa definitiva do token (401, 403, 400): null, vira sem_sessao", async () => {
  for (const status of [400, 401, 403]) {
    assertEquals(await depsBase(comGetUser({ status })).usuarioDoToken("jwt"), null, String(status));
  }
});

Deno.test("falha transitória do Auth (408, 429, 500, 503): exceção, vira erro_interno e não sem_sessao", async () => {
  for (const status of [408, 429, 500, 503]) {
    await assertRejects(() => depsBase(comGetUser({ status })).usuarioDoToken("jwt"), Error, undefined, String(status));
  }
});
