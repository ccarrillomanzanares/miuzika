/**
 * Reuse prompt (requested 1-Dec): from a selected audio track, open the window of the module that made its take with
 * that take's text already in the form. Decided the same day: only within the same module (a text does not mean the
 * same thing to two models), and nothing runs by itself: the person sends it through Review as always.
 *
 * This is the choice alone: which of a track's audio files have a text that can go back to a form. Nothing here knows a
 * module by name; which modules take a text back is asked of the caller.
 */

export interface TomaListada {
  fichero: string;
  /** What `tomasDeLinaje` read of it; null for audio with no lineage (imported, recorded, made in the browser). */
  linaje: { linaje: string; modulo: string; texto: string } | null;
}

export interface TomaReutilizable {
  fichero: string;
  /** The lineage file's name, in generado/. */
  linaje: string;
  modulo: string;
  texto: string;
}

/** The takes among `ficheros` whose module takes its text back, in the order given; with none, why. */
export function tomasReutilizables(
  ficheros: readonly string[],
  tomas: readonly TomaListada[],
  conPrompt: (modulo: string) => boolean,
): { candidatas: TomaReutilizable[]; motivo: string } {
  if (ficheros.length === 0) return { candidatas: [], motivo: "this track plays no audio file" };
  const porFichero = new Map(tomas.map((t) => [t.fichero, t]));
  const conLinaje = ficheros.flatMap((f) => {
    const l = porFichero.get(f)?.linaje;
    return l ? [{ fichero: f, linaje: l.linaje, modulo: l.modulo, texto: l.texto }] : [];
  });
  if (conLinaje.length === 0) {
    return { candidatas: [], motivo: "its audio has no recipe (imported, recorded, or not made by a module that keeps one)" };
  }
  const candidatas = conLinaje.filter((t) => conPrompt(t.modulo));
  if (candidatas.length === 0) {
    const modulos = [...new Set(conLinaje.map((t) => t.modulo))].join(", ");
    return { candidatas: [], motivo: `its audio was made with ${modulos}, which takes no text` };
  }
  return { candidatas, motivo: "" };
}
