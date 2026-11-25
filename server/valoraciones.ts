/**
 * Ratings on disk: `proyectos/<slug>/valoraciones.jsonl` (see src/core/valoraciones.ts), and the takes of a project
 * with what their lineage says of them. Pure over a project folder, so it is tested against a temporary one.
 *
 * The file is inside the project folder so that Duplicate carries it (it copies the whole folder) and deleting the
 * folder takes it. A rating outlives its file on purpose: a FAIL take deleted from disk still counts for the recipe
 * that made it, as long as its lineage stays.
 */

import { appendFileSync, closeSync, existsSync, openSync, readFileSync, readSync, readdirSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { tomasDeLinaje, vigentes, type TomaDeLinaje, type Valoracion } from "../src/core/valoraciones.ts";
import { dentroDe } from "./dentro.ts";

export const FICHERO_VALORACIONES = "valoraciones.jsonl";

export function leerValoraciones(carpeta: string): Record<string, Valoracion> {
  const fichero = resolve(carpeta, FICHERO_VALORACIONES);
  return existsSync(fichero) ? vigentes(readFileSync(fichero, "utf8")) : {};
}

/** Appends the line. The file has to be one of this project's, on disk now: a rating of nothing is refused. */
export function anotarValoracion(carpeta: string, valoracion: Valoracion): { ok: true } | { error: string } {
  const destino = resolve(carpeta, valoracion.fichero);
  if (!dentroDe(carpeta, destino) || !existsSync(destino) || !statSync(destino).isFile()) return { error: `${valoracion.fichero} is not a file of this project` };
  appendFileSync(resolve(carpeta, FICHERO_VALORACIONES), `${JSON.stringify(valoracion)}\n`, "utf8");
  return { ok: true };
}

/**
 * Seconds of a PCM WAV read from its chunk headers alone (a take can be 57 MB: the audio is never read). Null for
 * anything else. The chunks are walked, not assumed: a WAV can carry a LIST chunk before its data.
 */
export function segundosDeWav(ruta: string): number | null {
  let fd: number;
  try {
    fd = openSync(ruta, "r");
  } catch {
    return null;
  }
  try {
    const tamano = statSync(ruta).size;
    const cabeza = Buffer.alloc(12);
    if (readSync(fd, cabeza, 0, 12, 0) < 12 || cabeza.toString("latin1", 0, 4) !== "RIFF" || cabeza.toString("latin1", 8, 12) !== "WAVE") return null;
    let posicion = 12;
    let bytesPorSegundo = 0;
    const trozo = Buffer.alloc(8);
    for (let i = 0; i < 64 && posicion + 8 <= tamano; i++) {
      if (readSync(fd, trozo, 0, 8, posicion) < 8) return null;
      const id = trozo.toString("latin1", 0, 4);
      const largo = trozo.readUInt32LE(4);
      if (id === "fmt ") {
        const fmt = Buffer.alloc(16);
        if (readSync(fd, fmt, 0, 16, posicion + 8) < 16) return null;
        bytesPorSegundo = fmt.readUInt32LE(8);
      } else if (id === "data") {
        if (bytesPorSegundo <= 0) return null;
        // A streamed WAV can declare a data size of 0 or 0xFFFFFFFF: what is really there is the rest of the file.
        const real = Math.min(largo === 0 || largo === 0xffffffff ? Infinity : largo, tamano - posicion - 8);
        return real / bytesPorSegundo;
      }
      posicion += 8 + largo + (largo % 2);
    }
    return null;
  } catch {
    return null;
  } finally {
    closeSync(fd);
  }
}

const AUDIO = /\.(wav|mp3|flac|ogg|m4a|aif|aiff)$/i;

export interface TomaEnDisco {
  fichero: string;
  /** "song": a finished mix exported to salida/ (requested 25-Nov: whole songs are rated and kept like takes). */
  clase: "song" | "take";
  bytes: number;
  modificado: string;
  segundos: number | null;
  /** What its lineage says, when a lineage in generado/ names it. */
  linaje: Omit<TomaDeLinaje, "fichero"> | null;
}

/** Every lineage of the project folder, as takes by file. A broken JSON does not hide the others. */
export function linajesDe(carpeta: string): Record<string, TomaDeLinaje> {
  const porFichero: Record<string, TomaDeLinaje> = {};
  const generado = resolve(carpeta, "generado");
  if (!existsSync(generado)) return porFichero;
  for (const nombre of readdirSync(generado).filter((n) => n.endsWith(".json")).sort()) {
    try {
      for (const toma of tomasDeLinaje(nombre, JSON.parse(readFileSync(resolve(generado, nombre), "utf8")))) porFichero[toma.fichero] = toma;
    } catch {
      /* not JSON */
    }
  }
  return porFichero;
}

/** The audio files of a project folder, takes and exported songs, newest first, each with its lineage if it has one. */
export function tomasEnDisco(carpeta: string): TomaEnDisco[] {
  const linajes = linajesDe(carpeta);
  const tomas: TomaEnDisco[] = [];
  const recorrer = (dir: string, relativo: string): void => {
    for (const entrada of readdirSync(dir, { withFileTypes: true })) {
      const rel = relativo ? `${relativo}/${entrada.name}` : entrada.name;
      const completo = resolve(dir, entrada.name);
      if (entrada.isDirectory()) {
        recorrer(completo, rel);
      } else if (AUDIO.test(entrada.name)) {
        const datos = statSync(completo);
        const { fichero: _fichero, ...linaje } = linajes[rel] ?? { fichero: rel };
        tomas.push({ fichero: rel, clase: rel.startsWith("salida/") ? "song" : "take", bytes: datos.size, modificado: datos.mtime.toISOString(), segundos: segundosDeWav(completo), linaje: linajes[rel] ? (linaje as Omit<TomaDeLinaje, "fichero">) : null });
      }
    }
  };
  recorrer(carpeta, "");
  return tomas.sort((a, b) => b.modificado.localeCompare(a.modificado));
}
