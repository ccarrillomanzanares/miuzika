/**
 * The Analyze module's server half (see src/modulos/analisis/analisis.ts): carries audio files of a project to a
 * machine reached by ssh, runs the two fixed tools there and stores what they print.
 *   GET  /api/analisis/config      where that machine is (an ssh host and a folder), and whether it answers ready
 *   POST /api/analisis/config      { host, carpeta }
 *   POST /api/analisis/ejecutar    { slug, ficheros } → one JSON line per step and per file, the result last
 *   GET  /api/analisis?slug=       the stored analyses of a project
 *
 * The host is kept in `.miuzika/proveedores.json` under `analisis` (outside git: the repository is public and names
 * no machine). It is an ssh name; the key stays in ~/.ssh and is never read here. Stored per project in
 * `analisis.json`, and in the take's record of the archive when it has one.
 */

import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, resolve } from "node:path";
import type { ViteDevServer } from "vite";
import type { Contexto } from "../contexto.ts";
import { mensajeDe, rutaJson } from "../ruta.ts";
import { dentroDe } from "../dentro.ts";
import { correrProceso } from "../proceso.ts";
import { carpetaDeSlug } from "../proyectos-disco.ts";
import { guardarFicheroProveedores, leerFicheroProveedores } from "../config-proveedores.ts";
import { anotarAnalisis, carpetaArchivo, hashDeFichero } from "../valoraciones-archivo.ts";
import { mismoAudio } from "../valoraciones.ts";
import { ficheroValido } from "../../src/core/valoraciones.ts";
import { analisisDe, carpetaValida, CARPETA_POR_DEFECTO, extensionValida, hostValido, lineasPorFichero, type Analisis } from "../../src/modulos/analisis/analisis.ts";

export const FICHERO_ANALISIS = "analisis.json";

export function leerAnalisis(carpeta: string): Record<string, Analisis> {
  try {
    const datos = JSON.parse(readFileSync(resolve(carpeta, FICHERO_ANALISIS), "utf8")) as unknown;
    return typeof datos === "object" && datos !== null ? (datos as Record<string, Analisis>) : {};
  } catch {
    return {};
  }
}

interface Destino {
  host: string;
  carpeta: string;
}

function leerDestino(): Destino | null {
  const a = leerFicheroProveedores().analisis as { host?: unknown; carpeta?: unknown } | undefined;
  if (!a || !hostValido(a.host)) return null;
  return { host: a.host, carpeta: carpetaValida(a.carpeta) ? a.carpeta : CARPETA_POR_DEFECTO };
}

/** BatchMode: a host that would ask for a password fails at once instead of hanging the request. */
const SSH = ["-o", "BatchMode=yes", "-o", "ConnectTimeout=15", "-o", "ServerAliveInterval=15"];
const ssh = (d: Destino, comando: string, segundos: number, senal?: AbortSignal) =>
  correrProceso("ssh", [...SSH, d.host, comando], { segundos, senal, windowsHide: true, nombre: "ssh" });
const fallo = (r: { codigo: number | null; errores: string; errorArranque?: string }): string =>
  r.errorArranque ? `ssh could not be started: ${r.errorArranque}` : r.errores.trim().split("\n").slice(-3).join(" ") || `exit ${r.codigo}`;
/** The last lines a tool wrote on failing, short enough for a cell's hover. */
const cola = (r: { errores: string }): string =>
  r.errores
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(-3)
    .join(" · ")
    .slice(-400);

/**
 * Is the install whole? Bug 67: the two interpreters and one model were on disk after an install that had stopped at
 * the 1 GB download, and the window said "ready". Now each tool's library has to import. That takes seconds, so a
 * server that passed once is marked with a file (`instalado`) and later checks only look for it.
 */
const COMPROBAR =
  "test -x venv/bin/python && test -x venv-ab/bin/python && test -f modelos/discogs-effnet-bs64-1.pb && " +
  "{ test -f instalado || { ./venv/bin/python -c 'import essentia' >/dev/null 2>&1 && ./venv-ab/bin/python -c 'import audiobox_aesthetics' >/dev/null 2>&1 && touch instalado; }; } && echo listo";

/** Uploads of a run that could not remove them (older than any run can last: 30 + 60 minutes at most) go at the start of the next. */
const BARRER = "find entrada -mindepth 1 -maxdepth 1 -type d -mmin +180 -exec rm -rf {} + 2>/dev/null";

export function rutasAnalisis(server: ViteDevServer, ctx: Contexto): void {
  const { carpetaTrabajo } = ctx;
  const herramientas = resolve(carpetaTrabajo, "herramientas", "analisis");
  const anotar = ctx.anotarGpu;

  server.middlewares.use("/api/analisis/config", (req, res) => {
    if (req.method === "GET") {
      rutaJson({ metodo: "GET" }, async ({ responder }) => {
        const d = leerDestino();
        if (!d) return responder(200, { ok: true, host: "", carpeta: CARPETA_POR_DEFECTO, listo: false, estado: "no server set" });
        const r = await ssh(d, `cd ${d.carpeta} && ${COMPROBAR}`, 90);
        const listo = r.codigo === 0 && r.salida.includes("listo");
        responder(200, { ok: true, ...d, listo, estado: listo ? "ready" : r.codigo === 1 ? "reached, but the tools are not installed in that folder, or their install did not finish" : `not reached: ${fallo(r)}` });
      })(req, res);
      return;
    }
    rutaJson<{ host?: unknown; carpeta?: unknown }>({ metodo: "POST" }, ({ datos, responder }) => {
      const carpeta = datos.carpeta === undefined || datos.carpeta === "" ? CARPETA_POR_DEFECTO : datos.carpeta;
      if (!hostValido(datos.host)) return responder(400, { ok: false, error: "'host': an ssh name, as `ssh` takes it (an alias of ~/.ssh/config, or user@host)" });
      if (!carpetaValida(carpeta)) return responder(400, { ok: false, error: "'carpeta': a plain folder path on that machine" });
      guardarFicheroProveedores({ analisis: { host: datos.host, carpeta } });
      responder(200, { ok: true });
    })(req, res);
  });

  /**
   * One JSON line per step, the result last. Closing the request is Cancel: the local ssh is cut and the files
   * uploaded are removed; a tool already running on the server ends by itself.
   */
  server.middlewares.use(
    "/api/analisis/ejecutar",
    rutaJson<{ slug?: unknown; ficheros?: unknown }>({ metodo: "POST" }, async ({ res, datos, responder }) => {
      const carpeta = carpetaDeSlug(carpetaTrabajo, datos.slug);
      if (!carpeta) return responder(400, { ok: false, error: "'slug': the folder of an existing project" });
      const d = leerDestino();
      if (!d) return responder(400, { ok: false, error: "No server is set for the analysis: name it in the window." });
      const pedidos = Array.isArray(datos.ficheros) ? [...new Set(datos.ficheros.filter(ficheroValido))] : [];
      const ficheros = pedidos.filter((f) => {
        const ruta = resolve(carpeta, f);
        return extensionValida(f) && dentroDe(carpeta, ruta) && existsSync(ruta) && statSync(ruta).isFile();
      });
      if (ficheros.length === 0) return responder(400, { ok: false, error: "'ficheros': WAV or FLAC files of the project, on disk" });

      const control = new AbortController();
      res.on("close", () => {
        if (!res.writableFinished) control.abort();
      });
      res.statusCode = 200;
      res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
      const linea = (dato: unknown): void => void res.write(`${JSON.stringify(dato)}\n`);
      const id = randomBytes(6).toString("hex");
      const remota = `${d.carpeta}/entrada/${id}`;
      const t0 = Date.now();
      // The last line is written after the clean-up, so it can say how the clean-up went: the page stops reading at
      // the first error line (bug 58).
      let final: { resultado: Record<string, unknown> } | { error: string } = { error: "ended without a result" };
      const exigir =(r: Awaited<ReturnType<typeof ssh>>, que: string): void => {
        if (control.signal.aborted) throw new Error("cancelled");
        if (r.codigo !== 0) throw new Error(`${que}: ${r.porTiempo ? "the time limit cut it off" : fallo(r)}`);
      };
      try {
        linea({ aviso: "connecting…" });
        exigir(await ssh(d, `cd ${d.carpeta} && { ${BARRER}; mkdir -p entrada/${id}; }`, 30, control.signal), "the server did not answer");
        // The tools travel with every run, so the server always runs this repository's copy.
        exigir(
          await correrProceso("scp", ["-q", ...SSH, "./etiquetar.py", "./calidad.py", `${d.host}:${d.carpeta}/`], { segundos: 60, senal: control.signal, cwd: herramientas, windowsHide: true, nombre: "scp" }),
          "the tools were not uploaded",
        );
        // Each file goes up named by its hash: no name of the project reaches a command line.
        const subidos: { fichero: string; hash: string; remoto: string }[] = [];
        for (const [i, fichero] of ficheros.entries()) {
          linea({ aviso: `uploading ${i + 1} of ${ficheros.length}…` });
          const local = resolve(carpeta, fichero);
          const hash = hashDeFichero(local);
          const remoto = `${hash}${extname(fichero).toLowerCase()}`;
          // Run from the file's own folder with a relative name: a drive letter would be read by scp as a host.
          exigir(
            await correrProceso("scp", ["-q", ...SSH, `./${basename(local)}`, `${d.host}:${remota}/${remoto}`], { segundos: 600, senal: control.signal, cwd: dirname(local), windowsHide: true, nombre: "scp" }),
            `${fichero} was not uploaded`,
          );
          subidos.push({ fichero, hash, remoto });
        }
        linea({ aviso: `describing ${subidos.length} file(s)…` });
        const descripcion = await ssh(d, `cd ${d.carpeta} && ./venv/bin/python etiquetar.py modelos entrada/${id}/*`, 1800, control.signal);
        if (control.signal.aborted) throw new Error("cancelled");
        linea({ aviso: `scoring ${subidos.length} file(s)… (the slow part: about 7 s each)` });
        const calidad = await ssh(d, `cd ${d.carpeta} && ./venv-ab/bin/python calidad.py entrada/${id}/*`, 3600, control.signal);
        if (control.signal.aborted) throw new Error("cancelled");
        const descritos = lineasPorFichero(descripcion.salida);
        const puntuados = lineasPorFichero(calidad.salida);
        if (Object.keys(descritos).length === 0 && Object.keys(puntuados).length === 0) {
          throw new Error(`neither tool gave a result: ${fallo(descripcion)} / ${fallo(calidad)}`);
        }
        const ahora = new Date().toISOString();
        const guardados = leerAnalisis(carpeta);
        let conFallos = 0;
        for (const s of subidos) {
          const analisis = analisisDe(s.hash, ahora, descritos[s.remoto], puntuados[s.remoto]);
          // What the tool wrote on failing (bug 67: it went to /dev/null, and "no result" said nothing of why).
          if (!descritos[s.remoto] && cola(descripcion)) analisis.errores.push(`the description tool said: ${cola(descripcion)}`);
          if (!puntuados[s.remoto] && cola(calidad)) analisis.errores.push(`the scores tool said: ${cola(calidad)}`);
          if (analisis.errores.length > 0) conFallos += 1;
          guardados[s.fichero] = analisis;
          anotarAnalisis(carpetaArchivo(carpetaTrabajo), s.hash, analisis);
          linea({ analisis: { fichero: s.fichero, ...analisis } });
        }
        writeFileSync(resolve(carpeta, FICHERO_ANALISIS), `${JSON.stringify(guardados, null, 2)}\n`, "utf8");
        anotar({ tool: "analisis", ficheros: subidos.length, conFallos, ms: Date.now() - t0 });
        final = { resultado: { ok: true, ficheros: subidos.length, conFallos, ms: Date.now() - t0, fuera: pedidos.length - ficheros.length } };
      } catch (error) {
        anotar({ tool: "analisis", error: mensajeDe(error), ms: Date.now() - t0 });
        final = { error: mensajeDe(error) };
      }
      // The uploaded audio must not stay on the server. `id` is hex and the folder was checked when saved. Bug 58:
      // this ran once and its result was thrown away, so a dropped link left the files there with the window saying
      // they were removed. Now it is tried twice, a failure is said in the last line and in tmp/gpu.log, and the
      // next run sweeps what is left (BARRER).
      let limpieza = await ssh(d, `rm -rf ${remota}`, 30);
      if (limpieza.codigo !== 0) limpieza = await ssh(d, `rm -rf ${remota}`, 30);
      if (limpieza.codigo !== 0) {
        const queda = `the uploaded audio could NOT be removed from the server (folder entrada/${id} there): ${limpieza.porTiempo ? "no answer in 30 s" : fallo(limpieza)}. The next run removes it once it is three hours old`;
        anotar({ tool: "analisis", sinLimpiar: `entrada/${id}`, error: fallo(limpieza) });
        if ("error" in final) final = { error: `${final.error}. Also: ${queda}` };
        else final.resultado.sinLimpiar = queda;
      }
      linea(final);
      res.end();
    }),
  );

  server.middlewares.use(
    "/api/analisis",
    rutaJson({ metodo: "GET" }, ({ url, responder }) => {
      const carpeta = carpetaDeSlug(carpetaTrabajo, url.searchParams.get("slug"));
      if (!carpeta) return responder(400, { ok: false, error: "'slug': the folder of an existing project" });
      // An analysis of another audio than the one now under that name is not shown (bug 54: a song exported again).
      const vigentes = Object.fromEntries(Object.entries(leerAnalisis(carpeta)).filter(([f, a]) => mismoAudio(carpeta, f, a?.hash, a?.t ?? "")));
      responder(200, { ok: true, analisis: vigentes });
    }),
  );
}
