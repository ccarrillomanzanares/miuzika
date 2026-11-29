/**
 * Ratings of takes (see src/core/valoraciones.ts and server/valoraciones.ts).
 *   GET  /api/valoraciones/tomas?slug=   the audio files of the project, each with its lineage
 *   GET  /api/valoraciones?slug=         the rating in force of each file
 *   POST /api/valoraciones               one rating: { slug, fichero, pidio, gusta, porque }
 * A rating also goes to the archive outside the project, with a copy of the audio when the take is liked.
 * Only the route reaches tmp/api.log, never the words.
 */

import type { ViteDevServer } from "vite";
import type { Contexto } from "../contexto.ts";
import { rutaJson } from "../ruta.ts";
import { carpetaDeSlug } from "../proyectos-disco.ts";
import { valoracionDe } from "../../src/core/valoraciones.ts";
import { anotarValoracion, leerValoraciones, tomasEnDisco } from "../valoraciones.ts";
import { archivarValoracion, carpetaArchivo } from "../valoraciones-archivo.ts";
import { mensajeDe } from "../ruta.ts";

export function rutasValoraciones(server: ViteDevServer, ctx: Contexto): void {
  const { carpetaTrabajo } = ctx;
  const SIN_PROYECTO = { ok: false, error: "'slug': the folder of an existing project" };

  // Before /api/valoraciones: routes match by prefix.
  server.middlewares.use(
    "/api/valoraciones/tomas",
    rutaJson({ metodo: "GET" }, ({ url, responder }) => {
      const carpeta = carpetaDeSlug(carpetaTrabajo, url.searchParams.get("slug"));
      if (!carpeta) return responder(400, SIN_PROYECTO);
      responder(200, { ok: true, tomas: tomasEnDisco(carpeta), valoraciones: leerValoraciones(carpeta) });
    }),
  );

  server.middlewares.use("/api/valoraciones", (req, res) => {
    if (req.method === "GET") {
      rutaJson({ metodo: "GET" }, ({ url, responder }) => {
        const carpeta = carpetaDeSlug(carpetaTrabajo, url.searchParams.get("slug"));
        if (!carpeta) return responder(400, SIN_PROYECTO);
        responder(200, { ok: true, valoraciones: leerValoraciones(carpeta) });
      })(req, res);
      return;
    }
    rutaJson<{ slug?: unknown; fichero?: unknown }>({ metodo: "POST", limite: 64 * 1024 }, ({ datos, responder }) => {
      const carpeta = carpetaDeSlug(carpetaTrabajo, datos.slug);
      if (!carpeta) return responder(400, SIN_PROYECTO);
      // What the page did not send stays as the rating in force says (bug 57). Read and written in one go, with no
      // await between: two saves of the same file cannot cross here.
      const fichero = typeof datos.fichero === "string" ? datos.fichero : "";
      const r = valoracionDe(datos, new Date(), leerValoraciones(carpeta)[fichero]);
      if ("error" in r) return responder(400, { ok: false, error: r.error });
      const escrita = anotarValoracion(carpeta, r.valoracion);
      if ("error" in escrita) return responder(404, { ok: false, error: escrita.error });
      r.valoracion = escrita.valoracion;
      // The archive outside the project (server/valoraciones-archivo.ts). The rating is already written: a failure
      // here is said, and never undoes it.
      let archivo: { audio: string | null } | { fuera: string } | { error: string };
      try {
        const hecha = archivarValoracion(carpetaArchivo(carpetaTrabajo), String(datos.slug), carpeta, r.valoracion);
        archivo = "ficha" in hecha ? { audio: hecha.ficha.audio } : hecha;
      } catch (error) {
        archivo = { error: mensajeDe(error) };
      }
      responder(200, { ok: true, valoracion: r.valoracion, archivo });
    })(req, res);
  });
}
