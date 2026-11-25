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
const SSH = ["-o", "BatchMode=yes", "-o", "ConnectTimeout=15"];
const ssh = (d: Destino, comando: string, segundos: number, senal?: AbortSignal) =>
  correrProceso("ssh", [...SSH, d.host, comando], { segundos, senal, windowsHide: true, nombre: "ssh" });
const fallo = (r: { codigo: number | null; errores: string; errorArranque?: string }): string =>
  r.errorArranque ? `ssh could not be started: ${r.errorArranque}` : r.errores.trim().split("\n").slice(-3).join(" ") || `exit ${r.codigo}`;

export function rutasAnalisis(server: ViteDevServer, ctx: Contexto): void {
  const { carpetaTrabajo } = ctx;
  const herramientas = resolve(carpetaTrabajo, "herramientas", "analisis");
  const anotar = ctx.anotarGpu;

  server.middlewares.use("/api/analisis/config", (req, res) => {
    if (req.method === "GET") {
      rutaJson({ metodo: "GET" }, async ({ responder }) => {
        const d = leerDestino();
        if (!d) return responder(200, { ok: true, host: "", carpeta: CARPETA_POR_DEFECTO, listo: false, estado: "no server set" });
        const r = await ssh(d, `cd ${d.carpeta} && test -x venv/bin/python && test -x venv-ab/bin/python && test -f modelos/discogs-effnet-bs64-1.pb && echo listo`, 30);
        const listo = r.codigo === 0 && r.salida.includes("listo");
        responder(200, { ok: true, ...d, listo, estado: listo ? "ready" : r.codigo === 1 ? "reached, but the tools are not installed in that folder" : `not reached: ${fallo(r)}` });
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
      const exigir = (r: Awaited<ReturnType<typeof ssh>>, que: string): void => {
        if (control.signal.aborted) throw new Error("cancelled");
        if (r.codigo !== 0) throw new Error(`${que}: ${r.porTiempo ? "the time limit cut it off" : fallo(r)}`);
      };
      try {
        linea({ aviso: "connecting…" });
        exigir(await ssh(d, `mkdir -p ${remota}`, 30, control.signal), "the server did not answer");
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
        const descripcion = await ssh(d, `cd ${d.carpeta} && ./venv/bin/python etiquetar.py modelos entrada/${id}/* 2>/dev/null`, 1800, control.signal);
        if (control.signal.aborted) throw new Error("cancelled");
        linea({ aviso: `scoring ${subidos.length} file(s)… (the slow part: about 7 s each)` });
        const calidad = await ssh(d, `cd ${d.carpeta} && ./venv-ab/bin/python calidad.py entrada/${id}/* 2>/dev/null`, 3600, control.signal);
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
          if (analisis.errores.length > 0) conFallos += 1;
          guardados[s.fichero] = analisis;
          anotarAnalisis(carpetaArchivo(carpetaTrabajo), s.hash, analisis);
          linea({ analisis: { fichero: s.fichero, ...analisis } });
        }
        writeFileSync(resolve(carpeta, FICHERO_ANALISIS), `${JSON.stringify(guardados, null, 2)}\n`, "utf8");
        anotar({ tool: "analisis", ficheros: subidos.length, conFallos, ms: Date.now() - t0 });
        linea({ resultado: { ok: true, ficheros: subidos.length, conFallos, ms: Date.now() - t0, fuera: pedidos.length - ficheros.length } });
      } catch (error) {
        anotar({ tool: "analisis", error: mensajeDe(error), ms: Date.now() - t0 });
        linea({ error: mensajeDe(error) });
      } finally {
        // The uploaded audio never stays on the server. `id` is hex and the folder was checked when saved.
        await ssh(d, `rm -rf ${remota}`, 30).catch(() => undefined);
        res.end();
      }
    }),
  );

  server.middlewares.use(
    "/api/analisis",
    rutaJson({ metodo: "GET" }, ({ url, responder }) => {
      const carpeta = carpetaDeSlug(carpetaTrabajo, url.searchParams.get("slug"));
      if (!carpeta) return responder(400, { ok: false, error: "'slug': the folder of an existing project" });
      responder(200, { ok: true, analisis: leerAnalisis(carpeta) });
    }),
  );
}
