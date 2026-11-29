/**
 * The local API as a Vite dev-server plugin: only what the GUI needs.
 * `middlewares.use("/api/x", …)` matches by PREFIX, so longer routes go first
 * inside each module (`/api/audio/subir` before `/api/audio`).
 */

import { existsSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { runnerImport, type Plugin, type ViteDevServer } from "vite";
import { dentroDe } from "./dentro.ts";
import { crearContexto, type Contexto } from "./contexto.ts";
import { rutasProyectos } from "./api/proyectos.ts";
import { rutasAudio } from "./api/audio.ts";
import { rutasSistema } from "./api/sistema.ts";
import { rutasGpu } from "./api/gpu.ts";
import { rutasAceStep } from "./api/acestep.ts";
import { rutasAjustes } from "./api/ajustes.ts";
import { rutasTranscribir } from "./api/transcribir.ts";
import { rutasPad } from "./api/pad.ts";
import { rutasNotas } from "./api/notas.ts";
import { rutasValoraciones } from "./api/valoraciones.ts";
import { rutasAnalisis } from "./api/analisis.ts";

/**
 * Routes of the modules kept outside git: `server/privado/<name>/servidor.ts` exporting `rutas(server, ctx)`, the
 * server half of a `ModuloPrivado` (web/src/modulos/anfitrion.ts). A clean clone has none.
 *
 * Bug 53 (24-Nov): they were imported by Node once at start and nothing watched them, so a module added after the
 * server started had no routes (its window read the page as JSON), and Node's module cache would have kept an old
 * copy even across a restart. Now each one is loaded fresh through Vite's `runnerImport` (as Vite loads its own
 * config), and a change under server/privado/, or to any file such a module loaded, restarts the server, as a change
 * to this file does.
 *
 * Two limits of that way of loading, for whoever writes such a module (bug 65). The runner is closed once the file
 * is loaded, so everything has to be imported statically at the top: an `import()` run later, from a route, fails
 * with "Vite module runner has been closed". And the module gets its OWN copy of whatever it imports from server/:
 * a class from there is not the core's class (`instanceof` fails across the two), and a variable of a module is not
 * shared. What has to be shared comes through `ctx`.
 */
async function rutasPrivadas(server: ViteDevServer, ctx: Contexto): Promise<void> {
  const raiz = resolve(process.cwd(), "server");
  const carpeta = resolve(raiz, "privado");
  const usados = new Set<string>();
  if (existsSync(carpeta)) {
    for (const entrada of readdirSync(carpeta, { withFileTypes: true })) {
      const fichero = resolve(carpeta, entrada.name, "servidor.ts");
      if (!entrada.isDirectory() || !existsSync(fichero)) continue;
      try {
        const { module: modulo, dependencies } = await runnerImport<{ rutas?: (s: ViteDevServer, c: Contexto) => void | Promise<void> }>(fichero);
        for (const d of dependencies) usados.add(resolve(d));
        // Awaited (bug 59): an async `rutas` that failed after its first await escaped this try and ended the
        // process, and a route it registered after an await landed behind Vite's page fallback.
        await modulo.rutas?.(server, ctx);
      } catch (error) {
        server.config.logger.error(`server/privado/${entrada.name} did not load: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }
  // All of server/ is watched, so a module folder created later is seen too.
  server.watcher.add(raiz);
  for (const d of usados) if (!dentroDe(raiz, d)) server.watcher.add(d);
  // Files of the config's own chain (this one, contexto.ts, ruta.ts…) already restart the server: Vite does it.
  const deLaConfig = new Set(server.config.configFileDependencies.map((f) => resolve(f)));
  let espera: ReturnType<typeof setTimeout> | null = null;
  server.watcher.on("all", (_evento, ruta) => {
    const r = resolve(ruta);
    const privado = dentroDe(carpeta, r) && r.endsWith(".ts") && !r.endsWith(".test.ts");
    if ((!privado && !usados.has(r)) || deLaConfig.has(r)) return;
    if (espera) clearTimeout(espera);
    espera = setTimeout(() => {
      server.config.logger.info(`${r} changed: restarting for the private modules`);
      server.restart().catch((error: unknown) => server.config.logger.error(`the restart for the private modules failed: ${error instanceof Error ? error.message : String(error)}`));
    }, 300);
  });
}

export function miuzikaApi(): Plugin {
  const ctx = crearContexto();
  return {
    name: "miuzika-api",
    async configureServer(server) {
      server.middlewares.use(ctx.registro);
      rutasProyectos(server, ctx);
      rutasAudio(server, ctx);
      rutasSistema(server, ctx);
      rutasGpu(server, ctx);
      rutasAceStep(server, ctx);
      rutasAjustes(server, ctx);
      rutasTranscribir(server, ctx);
      rutasPad(server, ctx);
      rutasNotas(server, ctx);
      rutasValoraciones(server, ctx);
      rutasAnalisis(server, ctx);
      await rutasPrivadas(server, ctx);
    },
  };
}
