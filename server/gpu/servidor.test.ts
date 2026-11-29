/** The own server behind ProveedorGpu: its settings and what it accepts. Nothing here opens a connection. */

import { test } from "node:test";
import assert from "node:assert/strict";

import { configServidorDesdeEnv, proveedorServidor } from "./servidor.ts";
import { proveedorLambda } from "./lambda.ts";

test("the host is an ssh name; one that ssh would read as an option is refused", () => {
  assert.deepEqual(configServidorDesdeEnv({ SERVIDOR_SSH_HOST: "mi-servidor" }).cfg, { host: "mi-servidor", acestep: "ace-step/acestep.cpp" });
  assert.equal(configServidorDesdeEnv({ SERVIDOR_SSH_HOST: "usuario@10.0.0.2" }).cfg?.host, "usuario@10.0.0.2");
  assert.equal(configServidorDesdeEnv({}).cfg, null);
  assert.deepEqual(configServidorDesdeEnv({}).faltan, ["SERVIDOR_SSH_HOST"]);
  assert.equal(configServidorDesdeEnv({ SERVIDOR_SSH_HOST: "-oProxyCommand=x" }).cfg, null);
  assert.equal(configServidorDesdeEnv({ SERVIDOR_SSH_HOST: "a b" }).cfg, null);
});

test("the acestep.cpp folder goes into a command line: plain, under the home folder, never upwards", () => {
  assert.equal(configServidorDesdeEnv({ SERVIDOR_SSH_HOST: "s", SERVIDOR_ACESTEP: "~/otra/acestep.cpp/" }).cfg?.acestep, "otra/acestep.cpp");
  assert.equal(configServidorDesdeEnv({ SERVIDOR_SSH_HOST: "s", SERVIDOR_ACESTEP: "../fuera" }).cfg, null);
  assert.equal(configServidorDesdeEnv({ SERVIDOR_SSH_HOST: "s", SERVIDOR_ACESTEP: "x; rm -rf y" }).cfg, null);
});

test("it bills nothing, is never 'on', and has nothing to shut down", async () => {
  const p = proveedorServidor({ host: "s", acestep: "ace-step/acestep.cpp" });
  assert.equal(p.sinCoste, true);
  assert.deepEqual(await p.apagables(), []);
  assert.deepEqual(await p.encender(() => {}), { id: "s", ip: "s", reutilizada: true });
});

test("each place takes only the scripts that can run there", () => {
  const propio = proveedorServidor({ host: "s", acestep: "ace-step/acestep.cpp" });
  assert.equal(propio.admite("generar_acestep_cpp.py"), true);
  assert.equal(propio.admite("generar_stableaudio.py"), true);
  // These load their model on a GPU.
  for (const script of ["generar_audio.py", "generar_mulacover.py", "separar_demucs.py"]) assert.equal(propio.admite(script), false, script);
  const lambda = proveedorLambda({ apiKey: "falsa", sshKey: "no-existe", sshKeyName: "k", usuario: "ubuntu", region: "r", tipo: "t", nombre: "n", precioHora: 1 });
  assert.equal(lambda.admite("generar_audio.py"), true);
  assert.equal(lambda.admite("generar_acestep_cpp.py"), false);
  assert.ok(propio.segundosMaximos > lambda.segundosMaximos);
});
