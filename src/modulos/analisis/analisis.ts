/**
 * The Analyze module (requested 25-Nov): what fixed code says of an audio file, to describe a piece and to flag it.
 * Two tools on a server the user reaches by ssh (workspace/herramientas/analisis/): Essentia (tempo, key, and the top
 * labels of its genre, mood, instrument and voice classifiers) and Meta's Audiobox Aesthetics (four scores, 1 to 10).
 *
 * It informs and decides nothing: no rating, no deletion and no default changes because of it. Tried on 23 rated
 * takes the same day: tempo right on all, genre right in broad strokes, the lowest enjoyment scores on the takes heard
 * as very bad; no agreement with the ear inside the songs. No language model: the same file gives the same result.
 */

export type Etiqueta = [nombre: string, probabilidad: number];

export interface Analisis {
  t: string;
  /** sha256 of the file analysed: a file changed since is analysed again. */
  hash: string;
  segundos: number | null;
  bpm: number | null;
  bpmConfianza: number | null;
  tonalidad: string | null;
  tonalidadFuerza: number | null;
  genero: Etiqueta[];
  caracter: Etiqueta[];
  instrumentos: Etiqueta[];
  voz: Etiqueta[];
  /** PQ production quality, CE enjoyment, CU usefulness, PC complexity. Null when that tool gave nothing. */
  calidad: { PQ: number; CE: number; CU: number; PC: number } | null;
  /** What a tool said instead of a result. */
  errores: string[];
}

/** What the server's two tools can read. An MP3 is left out: one of them reads it only where its library allows. */
export const EXTENSIONES = [".wav", ".flac"] as const;
export const extensionValida = (fichero: string): boolean => EXTENSIONES.some((e) => fichero.toLowerCase().endsWith(e));

/** An ssh host as `ssh` takes it: an alias of ~/.ssh/config or user@host. Never an option. */
export const hostValido = (host: unknown): host is string => typeof host === "string" && /^[A-Za-z0-9_][A-Za-z0-9._@-]{0,99}$/.test(host);
/** The folder on the server, relative to the home or absolute. It goes into a remote command line: plain characters only. */
export const carpetaValida = (carpeta: unknown): carpeta is string =>
  typeof carpeta === "string" && /^(~\/|\/)?[A-Za-z0-9_][A-Za-z0-9._/-]{0,199}$/.test(carpeta) && !carpeta.split("/").includes("..");
export const CARPETA_POR_DEFECTO = "miuzika-essentia";

/** The JSON lines a tool printed, by the `fichero` each names. Lines that are not JSON (a library's warning) are skipped. */
export function lineasPorFichero(salida: string): Record<string, Record<string, unknown>> {
  const porFichero: Record<string, Record<string, unknown>> = {};
  for (const linea of salida.split("\n")) {
    const limpia = linea.trim();
    if (!limpia.startsWith("{")) continue;
    try {
      const dato = JSON.parse(limpia) as Record<string, unknown>;
      if (typeof dato.fichero === "string") porFichero[dato.fichero] = dato;
    } catch {
      /* not a result line */
    }
  }
  return porFichero;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const etiquetas = (v: unknown): Etiqueta[] =>
  Array.isArray(v) ? v.filter((e): e is Etiqueta => Array.isArray(e) && typeof e[0] === "string" && typeof e[1] === "number").map((e) => [e[0], e[1]]) : [];

/** One file's result from what each tool printed for it (either may be missing: the other still counts). */
export function analisisDe(hash: string, t: string, descripcion: Record<string, unknown> | undefined, calidad: Record<string, unknown> | undefined): Analisis {
  const d = descripcion ?? {};
  const c = calidad ?? {};
  const errores: string[] = [];
  if (!descripcion) errores.push("description: no result");
  else if (typeof d.error === "string") errores.push(`description: ${d.error}`);
  if (!calidad) errores.push("scores: no result");
  else if (typeof c.error === "string") errores.push(`scores: ${c.error}`);
  const notas = [num(c.PQ), num(c.CE), num(c.CU), num(c.PC)];
  return {
    t,
    hash,
    segundos: num(d.segundos),
    bpm: num(d.bpm),
    bpmConfianza: num(d.bpm_confianza),
    tonalidad: typeof d.tonalidad === "string" ? d.tonalidad : null,
    tonalidadFuerza: num(d.tonalidad_fuerza),
    genero: etiquetas(d.genero),
    caracter: etiquetas(d.caracter),
    instrumentos: etiquetas(d.instrumentos),
    voz: etiquetas(d.voz),
    calidad: notas.every((n) => n !== null) ? { PQ: notas[0]!, CE: notas[1]!, CU: notas[2]!, PC: notas[3]! } : null,
    errores,
  };
}

/** "Goth Rock 35% · Deathrock 18%": Discogs names come as "Rock---Goth Rock", of which the style is the last part. */
export function etiquetasLegibles(lista: Etiqueta[], cuantas = 3): string {
  return lista
    .slice(0, cuantas)
    .map(([nombre, p]) => `${nombre.split("---").pop()} ${Math.round(p * 100)}%`)
    .join(" · ");
}
