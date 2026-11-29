/**
 * The archive of rated takes: `workspace/valoraciones/`, outside every project, so deleting a project loses none of
 * what was heard (requested 25-Nov, when the first rated project was about to be deleted with its ratings inside).
 *
 * A rating alone serves nothing later; it serves with what audio it was, how it was made and under what licence. So
 * one record per take, written when the take is rated: `fichas/<sha256 of the audio>.json` with the rating and its
 * history, where the file was, a copy of its lineage, its licence and whether it may be used for training.
 *
 * The audio (decided 25-Nov): a take liked PASS or So-so is copied, byte for byte, to `audio/<sha256>.<ext>`: the
 * good ones are kept, and a So-so can be cooked again into something better. A take liked FAIL, or not rated on that
 * axis, keeps its record only. A copy is removed again only while the take's own file is still in its project: the
 * archive never deletes the last copy of anything.
 *
 * A take whose lineage says `training: "forbidden"` never enters (decided 25-Nov): the archive exists to improve
 * models later, and what may not train one has no place in it. Its rating stays in its project, to choose and clean.
 *
 * The folder is ignored by git: the reasons are the user's own words.
 */

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { extname, resolve } from "node:path";
import { historial, tomasDeLinaje, type Nivel, type TomaDeLinaje, type Valoracion } from "../src/core/valoraciones.ts";
import { dentroDe } from "./dentro.ts";
import { FICHERO_VALORACIONES, hashDeFichero, segundosDeWav } from "./valoraciones.ts";

/** MIUZIKA_ARCHIVO points a test server elsewhere, so trying the route never writes among the real records. */
export const carpetaArchivo = (carpetaTrabajo: string): string => process.env.MIUZIKA_ARCHIVO || resolve(carpetaTrabajo, "valoraciones");

export interface Ficha {
  schema: "org.miuzika.rating/0.1";
  /** sha256 of the audio file: the take, wherever it is copied or however it is renamed. */
  hash: string;
  bytes: number;
  segundos: number | null;
  /** Every place the take was rated in. */
  lugares: { proyecto: string; fichero: string }[];
  /** The rating in force: the last line of the history. */
  valoracion: { t: string; pidio: Nivel | null; gusta: Nivel | null; porque: string };
  historial: { t: string; proyecto: string; pidio: Nivel | null; gusta: Nivel | null; porque: string }[];
  /** What its lineage says of it, and the lineage file whole. Null: imported or recorded audio. */
  toma: Omit<TomaDeLinaje, "fichero"> | null;
  linaje: unknown;
  licencia: string | null;
  /** The lineage's own `training` key ("forbidden", "non-commercial"); null when it sets none. */
  entrenamiento: string | null;
  /** The copy kept in the archive ("audio/<hash>.wav"), or null. */
  audio: string | null;
  /** "song": a finished mix exported to salida/; "take": anything else. */
  clase: "song" | "take";
  /** What the Analyze module's tools said of this audio, when it was analysed (src/modulos/analisis/analisis.ts). */
  analisis?: unknown;
}

/** An export of the whole project (salida/) is a song; what a module, an import or a recording left is a take. */
export const claseDe = (fichero: string): "song" | "take" => (fichero.startsWith("salida/") ? "song" : "take");

const conAudio = (gusta: Nivel | null): boolean => gusta === "pass" || gusta === "so-so";

export { hashDeFichero };

/**
 * The lineage in generado/ that names this file, whole, with what it says of this take. Of several naming it, the
 * last by name, as the Takes window reads them (server/valoraciones.ts); `prohibido` when ANY of them forbids
 * training, so a second lineage file cannot lift what the first one said (bug 66).
 */
function linajeDe(carpeta: string, fichero: string): { toma: Omit<TomaDeLinaje, "fichero">; json: Record<string, unknown>; prohibido: boolean } | null {
  const generado = resolve(carpeta, "generado");
  if (!existsSync(generado)) return null;
  let hallado: { toma: Omit<TomaDeLinaje, "fichero">; json: Record<string, unknown>; prohibido: boolean } | null = null;
  let prohibido = false;
  for (const nombre of readdirSync(generado).filter((n) => n.endsWith(".json")).sort()) {
    try {
      const json = JSON.parse(readFileSync(resolve(generado, nombre), "utf8")) as Record<string, unknown>;
      const toma = tomasDeLinaje(nombre, json).find((t) => t.fichero === fichero);
      if (toma) {
        const { fichero: _fichero, ...resto } = toma;
        prohibido ||= json.training === "forbidden";
        hallado = { toma: resto, json, prohibido };
      }
    } catch {
      /* not JSON */
    }
  }
  return hallado ? { ...hallado, prohibido } : null;
}

/**
 * The audio that may never enter, by its hash: `vetados.json` beside fichas/. Bug 66: the rule only saw a lineage
 * of the same project naming that very file, so the same audio imported into another project and rated there went
 * in. A hash is written here the first time its take is refused, and refused from then on wherever it is rated.
 * It knows a copy byte for byte; audio MADE from such a take (a stem, a cover, a mix that contains it) is other
 * audio, and nothing here can tell.
 */
const FICHERO_VETADOS = "vetados.json";
function leerVetados(archivo: string): Set<string> {
  try {
    const datos = JSON.parse(readFileSync(resolve(archivo, FICHERO_VETADOS), "utf8")) as unknown;
    return new Set(Array.isArray(datos) ? datos.filter((h): h is string => typeof h === "string") : []);
  } catch {
    return new Set();
  }
}
function vetar(archivo: string, hash: string, origen: string): void {
  const vetados = leerVetados(archivo);
  if (!vetados.has(hash)) {
    mkdirSync(archivo, { recursive: true });
    writeFileSync(resolve(archivo, FICHERO_VETADOS), `${JSON.stringify([...vetados, hash].sort(), null, 2)}\n`, "utf8");
  }
  // A record made before the audio was known to be forbidden (rated first where it had no lineage) goes, with its
  // copy: `origen` holds the same bytes (it was just hashed), so the copy is not the last one.
  const rutaFicha = resolve(archivo, "fichas", `${hash}.json`);
  if (!existsSync(rutaFicha) || !existsSync(origen)) return;
  try {
    const ficha = JSON.parse(readFileSync(rutaFicha, "utf8")) as Ficha;
    if (ficha.audio) rmSync(resolve(archivo, ficha.audio), { force: true });
  } catch {
    /* an unreadable record names no copy */
  }
  rmSync(rutaFicha, { force: true });
}

/**
 * Writes or updates the record of one rating. `carpeta` is the project's folder, `proyecto` its name in proyectos/.
 * A file no longer on disk has no hash: its rating stays in the project's own file and nothing is archived.
 */
export function archivarValoracion(archivo: string, proyecto: string, carpeta: string, v: Valoracion): { ficha: Ficha } | { fuera: string } | { error: string } {
  const origen = resolve(carpeta, v.fichero);
  if (!dentroDe(carpeta, origen) || !existsSync(origen) || !statSync(origen).isFile()) return { error: `${v.fichero} is not on disk: its rating is not archived` };
  const linaje = linajeDe(carpeta, v.fichero);
  const hash = hashDeFichero(origen);
  if (linaje?.prohibido) {
    vetar(archivo, hash, origen);
    return { fuera: "its lineage forbids training with it" };
  }
  if (leerVetados(archivo).has(hash)) return { fuera: "the same audio was refused before: a lineage forbids training with it" };
  const rutaFicha = resolve(archivo, "fichas", `${hash}.json`);
  mkdirSync(resolve(archivo, "fichas"), { recursive: true });
  let ficha: Ficha | null = null;
  if (existsSync(rutaFicha)) {
    try {
      ficha = JSON.parse(readFileSync(rutaFicha, "utf8")) as Ficha;
    } catch {
      /* a record cut by a crash is written again */
    }
  }
  const generador = (linaje?.json.generator ?? {}) as Record<string, unknown>;
  const linea = { t: v.t, proyecto, pidio: v.pidio, gusta: v.gusta, porque: v.porque };
  const lineas = [...(ficha?.historial ?? []).filter((h) => !(h.t === linea.t && h.proyecto === proyecto)), linea].sort((a, b) => a.t.localeCompare(b.t));
  const ultima = lineas[lineas.length - 1]!;
  const lugares = [...(ficha?.lugares ?? [])];
  if (!lugares.some((l) => l.proyecto === proyecto && l.fichero === v.fichero)) lugares.push({ proyecto, fichero: v.fichero });

  const relAudio = `audio/${hash}${extname(v.fichero).toLowerCase()}`;
  const copia = resolve(archivo, relAudio);
  let audio = ficha?.audio ?? null;
  if (conAudio(ultima.gusta)) {
    if (!existsSync(copia)) {
      mkdirSync(resolve(archivo, "audio"), { recursive: true });
      copyFileSync(origen, copia);
    }
    audio = relAudio;
  } else if (audio) {
    // The take's own file is on disk (it was just hashed): the copy is not the last one, and goes.
    rmSync(resolve(archivo, audio), { force: true });
    audio = null;
  }

  const nueva: Ficha = {
    schema: "org.miuzika.rating/0.1",
    hash,
    bytes: statSync(origen).size,
    segundos: segundosDeWav(origen),
    lugares,
    valoracion: { t: ultima.t, pidio: ultima.pidio, gusta: ultima.gusta, porque: ultima.porque },
    historial: lineas,
    // A record once written with a lineage keeps it if the lineage file is gone from the project since.
    toma: linaje?.toma ?? ficha?.toma ?? null,
    linaje: linaje?.json ?? ficha?.linaje ?? null,
    licencia: typeof generador.license === "string" ? generador.license : (ficha?.licencia ?? null),
    entrenamiento: typeof linaje?.json.training === "string" ? linaje.json.training : (ficha?.entrenamiento ?? null),
    audio,
    clase: lugares.some((l) => claseDe(l.fichero) === "song") ? "song" : "take",
    ...(analisisDeProyecto(carpeta, v.fichero, hash) ?? (ficha?.analisis !== undefined ? { analisis: ficha.analisis } : {})),
  };
  writeFileSync(rutaFicha, `${JSON.stringify(nueva, null, 2)}\n`, "utf8");
  return { ficha: nueva };
}

/** The analysis the project keeps of this file (`analisis.json`), if it is of this same audio. */
function analisisDeProyecto(carpeta: string, fichero: string, hash: string): { analisis: unknown } | null {
  try {
    const todos = JSON.parse(readFileSync(resolve(carpeta, "analisis.json"), "utf8")) as Record<string, { hash?: string }>;
    return todos[fichero]?.hash === hash ? { analisis: todos[fichero] } : null;
  } catch {
    return null;
  }
}

/** Adds an analysis to the record of that audio, if the take has one (a take never rated has none, and gets none). */
export function anotarAnalisis(archivo: string, hash: string, analisis: unknown): boolean {
  const rutaFicha = resolve(archivo, "fichas", `${hash}.json`);
  if (!existsSync(rutaFicha)) return false;
  try {
    const ficha = JSON.parse(readFileSync(rutaFicha, "utf8")) as Ficha;
    writeFileSync(rutaFicha, `${JSON.stringify({ ...ficha, analisis }, null, 2)}
`, "utf8");
    return true;
  } catch {
    return false;
  }
}

/** Every rating of a project, oldest first, into the archive: for the ratings given before the archive existed. */
export function archivarProyecto(archivo: string, proyecto: string, carpeta: string): { fichas: number; conAudio: number; sinFichero: string[] } {
  const fichero = resolve(carpeta, FICHERO_VALORACIONES);
  const lineas = existsSync(fichero) ? historial(readFileSync(fichero, "utf8")) : [];
  const hechas = new Map<string, Ficha>();
  const sinFichero = new Set<string>();
  for (const v of lineas) {
    const r = archivarValoracion(archivo, proyecto, carpeta, v);
    if ("ficha" in r) hechas.set(r.ficha.hash, r.ficha);
    else if ("error" in r) sinFichero.add(v.fichero);
  }
  return { fichas: hechas.size, conAudio: [...hechas.values()].filter((f) => f.audio).length, sinFichero: [...sinFichero] };
}
