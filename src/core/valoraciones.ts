/**
 * Ratings of takes (requested 25-Nov): what the ear said of ONE audio file, on two axes that the verdicts so far
 * already kept apart: whether it did what was asked, and whether it is liked. The first serves to choose modules and
 * settings, the second to choose material.
 *
 * They live beside the lineage, never inside it: `proyectos/<p>/valoraciones.jsonl`, one JSON line per rating. The
 * lineage is what the script wrote at the time and Repeat reads it; a rating changes with listening, and imported,
 * Strudel and Pad audio has no lineage at all. The last line of a file is its rating; the earlier ones stay as its
 * history (a rating that changes on the third listen is information).
 */

import type { Project } from "./types.ts";

export const NIVELES = ["pass", "so-so", "fail"] as const;
export type Nivel = (typeof NIVELES)[number];
export const ETIQUETA_NIVEL: Record<Nivel, string> = { pass: "PASS", "so-so": "So-so", fail: "FAIL" };

export interface Valoracion {
  t: string;
  /** The file as the project names it: "generado/toma-1.wav". */
  fichero: string;
  /** Did what was asked. Null: not said. */
  pidio: Nivel | null;
  /** Liked. Null: not said. */
  gusta: Nivel | null;
  porque: string;
  /** sha256 of the audio the rating is about, stamped when it is written (bug 54). Lines before 26-Nov have none. */
  hash?: string;
}

const MAX_PORQUE = 500;

/** A file of the project as its master file names it: relative, forward slashes, inside the folder, not the master file. */
export function ficheroValido(fichero: unknown): fichero is string {
  if (typeof fichero !== "string" || fichero === "" || fichero.length > 300) return false;
  if (fichero.includes("\\") || fichero.startsWith("/") || /^[a-zA-Z]:/.test(fichero) || fichero.includes("\0")) return false;
  if (fichero.split("/").some((parte) => parte === "" || parte === "." || parte === "..")) return false;
  return fichero !== "proyecto.json";
}

const nivelDe = (valor: unknown): Nivel | null | undefined => (valor === null || valor === undefined ? null : NIVELES.find((n) => n === valor));

/**
 * The line to write for what the page sent, or why it is refused. Both axes empty and no words: the rating is taken back.
 *
 * A key the page did not send keeps what the rating in force says (`vigente`). Bug 57: the page used to send the
 * whole rating from what it knew, and a second click made before the first save came back wrote the first axis as
 * "not said". Now a click sends its own axis, and the merge is done here, where the saves arrive one after the other.
 */
export function valoracionDe(datos: unknown, ahora: Date, vigente?: Valoracion): { valoracion: Valoracion } | { error: string } {
  const d = (typeof datos === "object" && datos !== null ? datos : {}) as Record<string, unknown>;
  if (!ficheroValido(d.fichero)) return { error: "'fichero': a file of the project, as the project names it" };
  const pidio = "pidio" in d ? nivelDe(d.pidio) : (vigente?.pidio ?? null);
  const gusta = "gusta" in d ? nivelDe(d.gusta) : (vigente?.gusta ?? null);
  if (pidio === undefined || gusta === undefined) return { error: `'pidio' and 'gusta': one of ${NIVELES.join(", ")}, or null` };
  const porque = "porque" in d ? (typeof d.porque === "string" ? d.porque.trim() : "") : (vigente?.porque ?? "");
  if (porque.length > MAX_PORQUE) return { error: `'porque': at most ${MAX_PORQUE} characters` };
  return { valoracion: { t: ahora.toISOString(), fichero: d.fichero, pidio, gusta, porque } };
}

export const vacia = (v: Valoracion | undefined): boolean => !v || (v.pidio === null && v.gusta === null && v.porque === "");

/** Every readable line of the file, oldest first. A broken line does not hide the others. */
export function historial(contenido: string): Valoracion[] {
  const lineas: Valoracion[] = [];
  for (const linea of contenido.split("\n")) {
    if (linea.trim() === "") continue;
    try {
      const r = JSON.parse(linea) as Record<string, unknown>;
      const pidio = nivelDe(r.pidio);
      const gusta = nivelDe(r.gusta);
      if (!ficheroValido(r.fichero) || pidio === undefined || gusta === undefined) continue;
      lineas.push({ t: String(r.t ?? ""), fichero: r.fichero, pidio, gusta, porque: typeof r.porque === "string" ? r.porque : "", ...(typeof r.hash === "string" ? { hash: r.hash } : {}) });
    } catch {
      /* a line cut by a crash */
    }
  }
  return lineas;
}

/** The rating in force of each file: its last line. One taken back is not in the result. */
export function vigentes(contenido: string): Record<string, Valoracion> {
  const porFichero: Record<string, Valoracion> = {};
  for (const v of historial(contenido)) {
    if (vacia(v)) delete porFichero[v.fichero];
    else porFichero[v.fichero] = v;
  }
  return porFichero;
}

/** The lower of the two axes, for filtering: a take that failed on either is a FAIL to clean up. Null: not rated. */
export function peorNivel(v: Valoracion | undefined): Nivel | null {
  if (!v) return null;
  const dichos = [v.pidio, v.gusta].filter((n): n is Nivel => n !== null);
  if (dichos.length === 0) return null;
  return dichos.includes("fail") ? "fail" : dichos.includes("so-so") ? "so-so" : "pass";
}

/** The audio files a track plays, in the order of its clips, each once. */
export function ficherosDePista(project: Project, trackId: string): string[] {
  const track = project.tracks.find((t) => t.id === trackId);
  if (!track) return [];
  const rutas = new Map((project.audioAssets ?? []).filter((a) => a.ruta).map((a) => [a.id, a.ruta!]));
  const vistos = new Set<string>();
  for (const clip of track.clips) {
    const ruta = clip.audio ? rutas.get(clip.audio.assetId) : undefined;
    if (ruta) vistos.add(ruta);
  }
  return [...vistos];
}

/** For each audio file, the names of the tracks that play it: such a file is not offered for deletion. */
export function pistasPorFichero(project: Project): Record<string, string[]> {
  const usos: Record<string, string[]> = {};
  for (const track of project.tracks) {
    for (const fichero of ficherosDePista(project, track.id)) (usos[fichero] ??= []).push(track.name);
  }
  return usos;
}

/** The entries of `audioAssets` that name one of these files: they leave the project with the files. */
export function assetsDeFicheros(project: Project, ficheros: readonly string[]): string[] {
  const fuera = new Set(ficheros);
  return (project.audioAssets ?? []).filter((a) => a.ruta && fuera.has(a.ruta)).map((a) => a.id);
}

export interface TomaDeLinaje {
  /** As the project names it. A lineage names its files without the folder: they are next to it, in generado/. */
  fichero: string;
  linaje: string;
  modulo: string;
  modelo: string;
  tarea: string;
  texto: string;
  semilla: number | null;
  creada: string;
}

const texto = (v: unknown): string => (typeof v === "string" ? v : "");

/**
 * The takes a lineage file names. Any module's: a JSON in generado/ with `outputs[].file` or `files` is a lineage,
 * and its module is `recipe.modulo` or `module`. Nothing here knows a module by name.
 */
export function tomasDeLinaje(nombre: string, json: unknown): TomaDeLinaje[] {
  const l = (typeof json === "object" && json !== null ? json : {}) as Record<string, unknown>;
  const receta = (typeof l.recipe === "object" && l.recipe !== null ? l.recipe : {}) as Record<string, unknown>;
  const parametros = (typeof receta.parametros === "object" && receta.parametros !== null ? receta.parametros : {}) as Record<string, unknown>;
  const generador = (typeof l.generator === "object" && l.generator !== null ? l.generator : {}) as Record<string, unknown>;
  const salidas = Array.isArray(l.outputs)
    ? (l.outputs as Record<string, unknown>[]).filter((o) => o && typeof o.file === "string")
    : Array.isArray(l.files)
      ? (l.files as unknown[]).filter((f): f is string => typeof f === "string").map((file) => ({ file }) as Record<string, unknown>)
      : [];
  const modulo = texto(receta.modulo) || texto(l.module);
  if (salidas.length === 0 || !modulo) return [];
  return salidas.map((o) => {
    const fichero = String(o.file);
    return {
      fichero: fichero.includes("/") ? fichero : `generado/${fichero}`,
      linaje: nombre,
      modulo,
      modelo: texto(o.model) || texto(parametros.modelo) || texto(generador.dit) || texto(generador.model),
      tarea: texto(l.task) || texto(parametros.tarea) || texto(parametros.tipo),
      texto: texto(o.prompt) || texto(parametros.prompt) || texto(parametros.estilo),
      semilla: typeof o.seed === "number" ? o.seed : null,
      creada: texto(l.created_at),
    };
  });
}
