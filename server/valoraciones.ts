/**
 * Ratings on disk: `proyectos/<slug>/valoraciones.jsonl` (see src/core/valoraciones.ts), and the takes of a project
 * with what their lineage says of them. Pure over a project folder, so it is tested against a temporary one.
 *
 * The file is inside the project folder so that Duplicate carries it (it copies the whole folder) and deleting the
 * folder takes it. A rating outlives its file on purpose: a FAIL take deleted from disk still counts for the recipe
 * that made it, as long as its lineage stays.
 */

import { createHash } from "node:crypto";
import { appendFileSync, closeSync, existsSync, openSync, readFileSync, readSync, readdirSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { tomasDeLinaje, vigentes, type TomaDeLinaje, type Valoracion } from "../src/core/valoraciones.ts";
import { dentroDe } from "./dentro.ts";

export const FICHERO_VALORACIONES = "valoraciones.jsonl";

/** Hashing a 57 MB take on every click would be felt: the hash of an unchanged file is remembered. */
const hashes = new Map<string, string>();
export function hashDeFichero(ruta: string): string {
  const datos = statSync(ruta);
  const clave = `${ruta}|${datos.size}|${datos.mtimeMs}`;
  let hash = hashes.get(clave);
  if (!hash) {
    hash = createHash("sha256").update(readFileSync(ruta)).digest("hex");
    hashes.set(clave, hash);
  }
  return hash;
}

/**
 * Is what was said of `fichero` at `t`, of the audio with that hash, still about the file now on disk? Bug 54: an
 * export writes over salida/<name>.wav, and the new render showed the old one's rating and analysis. A file gone
 * from disk keeps what was said of it (a deleted FAIL still counts), and so does one said without a hash (the lines
 * written before 26-Nov). The file is hashed only when it was written after `t`: a take is never written over, so
 * the first reading of a project does not hash every take in it.
 */
export function mismoAudio(carpeta: string, fichero: string, hash: string | undefined, t: string): boolean {
  if (!hash) return true;
  const ruta = resolve(carpeta, fichero);
  try {
    if (!dentroDe(carpeta, ruta)) return true;
    const datos = statSync(ruta);
    const dicho = Date.parse(t);
    if (Number.isFinite(dicho) && datos.mtimeMs <= dicho) return true;
    return hashDeFichero(ruta) === hash;
  } catch {
    return true;
  }
}

/** The rating in force of each file, minus those given to another audio than the one now under that name. */
export function leerValoraciones(carpeta: string): Record<string, Valoracion> {
  const fichero = resolve(carpeta, FICHERO_VALORACIONES);
  const todas = existsSync(fichero) ? vigentes(readFileSync(fichero, "utf8")) : {};
  return Object.fromEntries(Object.entries(todas).filter(([f, v]) => mismoAudio(carpeta, f, v.hash, v.t)));
}

/**
 * Appends the line, stamped with the hash of the audio it is about. The file has to be one of this project's, on
 * disk now: a rating of nothing is refused.
 */
export function anotarValoracion(carpeta: string, valoracion: Valoracion): { ok: true; valoracion: Valoracion } | { error: string } {
  const destino = resolve(carpeta, valoracion.fichero);
  if (!dentroDe(carpeta, destino) || !existsSync(destino) || !statSync(destino).isFile()) return { error: `${valoracion.fichero} is not a file of this project` };
  const escrita: Valoracion = { ...valoracion, hash: hashDeFichero(destino) };
  const fichero = resolve(carpeta, FICHERO_VALORACIONES);
  // Bug 68: a file left without its last line break glued the new line to the last one, and both were lost.
  appendFileSync(fichero, `${terminaEnSalto(fichero) ? "" : "\n"}${JSON.stringify(escrita)}\n`, "utf8");
  return { ok: true, valoracion: escrita };
}

function terminaEnSalto(fichero: string): boolean {
  let fd: number;
  try {
    fd = openSync(fichero, "r");
  } catch {
    return true; // no file yet
  }
  try {
    const tamano = statSync(fichero).size;
    const ultimo = Buffer.alloc(1);
    return tamano === 0 || readSync(fd, ultimo, 0, 1, tamano - 1) < 1 || ultimo[0] === 0x0a;
  } finally {
    closeSync(fd);
  }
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
