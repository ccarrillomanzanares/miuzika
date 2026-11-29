/**
 * `npm run valoraciones`: which recipe works, by the ear (requested 25-Nov). Reads the archive of rated takes and
 * counts, for each module → model → task, how the takes were rated on each axis, then the same for each value of
 * every setting that took more than one value there. Counts with their N, never a "best": the conclusions are the
 * user's, and they go to ESTADO.md as verdicts.
 *
 * Pure: the script reads the records and prints what this returns. No language model: the reasons are listed as they
 * were written, never grouped by meaning.
 */

import { ETIQUETA_NIVEL, NIVELES, type Nivel } from "./valoraciones.ts";

/** A record of the archive, as much of it as the report reads (server/valoraciones-archivo.ts writes them). */
export interface FichaInforme {
  hash: string;
  clase?: "song" | "take";
  lugares: { proyecto: string; fichero: string }[];
  valoracion: { t: string; pidio: Nivel | null; gusta: Nivel | null; porque: string };
  historial: { t: string }[];
  toma: { modulo: string; modelo: string; tarea: string; texto: string; semilla: number | null } | null;
  linaje: unknown;
  analisis?: { calidad?: { PQ: number; CE: number; CU: number; PC: number } | null } | null;
}

type Cuenta = Record<Nivel | "nada", number>;
export interface Recuento {
  n: number;
  pidio: Cuenta;
  gusta: Cuenta;
}

export function contar(fichas: readonly FichaInforme[]): Recuento {
  const vacia = (): Cuenta => ({ pass: 0, "so-so": 0, fail: 0, nada: 0 });
  const r: Recuento = { n: fichas.length, pidio: vacia(), gusta: vacia() };
  for (const f of fichas) {
    r.pidio[f.valoracion.pidio ?? "nada"] += 1;
    r.gusta[f.valoracion.gusta ?? "nada"] += 1;
  }
  return r;
}

/** "ace-step · acestep-v15-base · lego". Audio with no lineage is told apart by what it is. */
export function grupoDe(f: FichaInforme): string {
  if (!f.toma) return f.clase === "song" ? "exported songs" : "audio with no lineage (imported, recorded)";
  return [f.toma.modulo, f.toma.modelo, f.toma.tarea].filter(Boolean).join(" · ");
}

/** Free text and names are not settings: a text is shown in its own table, a name says nothing, a seed never repeats. */
const NO_SON_AJUSTES = new Set(["prompt", "letra", "nombre", "instruccion", "audio", "negativo", "estilo", "semilla", "tarea", "modelo"]);
const SIN_VALOR = "—";

/**
 * The settings of a take as the report compares them: what its recipe sent (minus texts and names), and its place
 * in the run ("toma": first, second… of the same Run), since a later take of a run was seen to fail more than once.
 */
export function ajustesDe(f: FichaInforme): Record<string, string> {
  const l = (typeof f.linaje === "object" && f.linaje !== null ? f.linaje : {}) as { recipe?: { parametros?: Record<string, unknown> }; outputs?: { file?: unknown }[] };
  const ajustes: Record<string, string> = {};
  for (const [clave, valor] of Object.entries(l.recipe?.parametros ?? {})) {
    if (NO_SON_AJUSTES.has(clave) || valor === null || typeof valor === "object") continue;
    const texto = String(valor);
    if (texto !== "" && texto.length <= 40) ajustes[clave] = texto;
  }
  const nombres = new Set(f.lugares.map((lugar) => lugar.fichero.split("/").pop()));
  const posicion = (l.outputs ?? []).findIndex((o) => typeof o.file === "string" && nombres.has(o.file.split("/").pop()));
  if (posicion >= 0 && (l.outputs ?? []).length > 1) ajustes.toma = String(posicion + 1);
  return ajustes;
}

export interface PorAjuste {
  ajuste: string;
  /** Other settings that split these takes the very same way: their effect cannot be told apart from this one's here. */
  igualQue: string[];
  valores: { valor: string; recuento: Recuento }[];
}

/** Only the settings that took more than one value among these takes: the rest say nothing here. */
export function porAjuste(fichas: readonly FichaInforme[]): PorAjuste[] {
  const todos = fichas.map((f) => ({ f, ajustes: ajustesDe(f) }));
  const claves = [...new Set(todos.flatMap((x) => Object.keys(x.ajustes)))].sort();
  const tablas: PorAjuste[] = [];
  /** Two settings that split the takes the same way are one table, and it says so (an adapter and its scale; or two
   *  settings that happened to change together, which no count can then tell apart). */
  const repartos = new Map<string, PorAjuste>();
  for (const ajuste of claves) {
    const porValor = new Map<string, FichaInforme[]>();
    for (const { f, ajustes } of todos) {
      const valor = ajustes[ajuste] ?? SIN_VALOR;
      porValor.set(valor, [...(porValor.get(valor) ?? []), f]);
    }
    if (porValor.size < 2) continue;
    const reparto = [...porValor.values()].map((fs) => fs.map((f) => f.hash).sort().join(",")).sort().join("|");
    const igual = repartos.get(reparto);
    if (igual) {
      igual.igualQue.push(ajuste);
      continue;
    }
    const tabla: PorAjuste = { ajuste, igualQue: [], valores: [...porValor.entries()].sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true })).map(([valor, fs]) => ({ valor, recuento: contar(fs) })) };
    repartos.set(reparto, tabla);
    tablas.push(tabla);
  }
  return tablas;
}

const NOTAS = ["PQ", "CE", "CU", "PC"] as const;

/** Mean of each Analyze score for the takes at each level of "I like it", with how many takes it is the mean of. */
export function notasPorNivel(fichas: readonly FichaInforme[]): { nivel: Nivel; n: number; medias: Record<(typeof NOTAS)[number], number> }[] {
  return NIVELES.map((nivel) => {
    const con = fichas.filter((f) => f.valoracion.gusta === nivel && f.analisis?.calidad);
    const medias = Object.fromEntries(NOTAS.map((k) => [k, con.length > 0 ? con.reduce((s, f) => s + f.analisis!.calidad![k], 0) / con.length : 0])) as Record<(typeof NOTAS)[number], number>;
    return { nivel, n: con.length, medias };
  }).filter((x) => x.n > 0);
}

/** How many ratings were given after `desde` (an ISO date; "" for all), and the takes they are of. */
export function nuevasDesde(fichas: readonly FichaInforme[], desde: string): { valoraciones: number; fichas: FichaInforme[] } {
  let valoraciones = 0;
  const tocadas: FichaInforme[] = [];
  for (const f of fichas) {
    const n = f.historial.filter((h) => h.t > desde).length;
    if (n > 0) {
      valoraciones += n;
      tocadas.push(f);
    }
  }
  return { valoraciones, fichas: tocadas };
}

/** The newest rating in the archive: what `--leidas` writes down as read. */
export const ultimaValoracion = (fichas: readonly FichaInforme[]): string => fichas.flatMap((f) => f.historial.map((h) => h.t)).sort().pop() ?? "";

// --- Text -----------------------------------------------------------------------

const ANCHO = 34;
const celda = (n: number): string => String(n).padStart(5);
const filaDe = (nombre: string, r: Recuento): string => {
  const eje = (c: Cuenta): string => `${celda(c.pass)}${celda(c["so-so"])}${celda(c.fail)}${celda(c.nada)}`;
  return `  ${nombre.slice(0, ANCHO - 2).padEnd(ANCHO)}${String(r.n).padStart(3)}  |${eje(r.pidio)}  |${eje(r.gusta)}`;
};
const CABECERA = [`  ${"".padEnd(ANCHO)}  N  |   did what I asked   |      I like it`, `  ${"".padEnd(ANCHO)}     | PASS So-so FAIL   —  | PASS So-so FAIL   —`];
const dicho = (n: Nivel | null): string => (n ? ETIQUETA_NIVEL[n] : "—");
const corto = (t: string, n: number): string => (t.length > n ? `${t.slice(0, n - 1)}…` : t);

/** The whole report. `desde`: the newest rating a session already read ("" when none was). */
export function informe(todas: readonly FichaInforme[], desde: string): string {
  const lineas: string[] = [];
  // What is new is counted over every record: a rating taken back since the last read is news too.
  const nuevas = nuevasDesde(todas, desde);
  // Bug 61: a take whose rating was taken back keeps its record (the archive must not go on holding a PASS that was
  // withdrawn), but it is not a rated take: it was counted in the header and in its group's N, with — on both axes.
  const fichas = todas.filter((f) => f.valoracion.pidio !== null || f.valoracion.gusta !== null || f.valoracion.porque !== "");
  lineas.push(`${fichas.length} rated take(s) in the archive; ${nuevas.valoraciones} rating(s) on ${nuevas.fichas.length} take(s) since the last read${desde ? ` (${desde})` : ""}.`);
  if (fichas.length === 0) return lineas.join("\n");
  lineas.push("Counts, never a verdict: with few takes a difference is a hint. — means that axis was not rated.");

  const grupos = new Map<string, FichaInforme[]>();
  for (const f of fichas) grupos.set(grupoDe(f), [...(grupos.get(grupoDe(f)) ?? []), f]);
  for (const [grupo, fs] of [...grupos.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    lineas.push("", `== ${grupo} — ${fs.length} take(s)`, ...CABECERA, filaDe("all", contar(fs)));
    for (const tabla of porAjuste(fs)) {
      lineas.push(`  by ${tabla.ajuste}:${tabla.igualQue.length > 0 ? `   (the same split as ${tabla.igualQue.join(", ")}: these counts cannot tell them apart)` : ""}`);
      for (const v of tabla.valores) lineas.push(filaDe(`  ${tabla.ajuste} = ${v.valor}`, v.recuento));
    }
    const textos = new Map<string, FichaInforme[]>();
    for (const f of fs) if (f.toma?.texto) textos.set(f.toma.texto, [...(textos.get(f.toma.texto) ?? []), f]);
    if (textos.size > 1) {
      lineas.push("  by text:");
      for (const [texto, ts] of textos) lineas.push(filaDe(`  “${corto(texto, ANCHO - 6)}”`, contar(ts)));
    }
    const notas = notasPorNivel(fs);
    if (notas.length > 0) {
      lineas.push("  Analyze scores (mean, 1-10) by “I like it”:  PQ production · CE enjoyment · CU usefulness · PC complexity");
      for (const x of notas) lineas.push(`    ${ETIQUETA_NIVEL[x.nivel].padEnd(6)} N=${String(x.n).padEnd(3)} PQ ${x.medias.PQ.toFixed(2)}  CE ${x.medias.CE.toFixed(2)}  CU ${x.medias.CU.toFixed(2)}  PC ${x.medias.PC.toFixed(2)}${x.n < 3 ? "   (too few to read)" : ""}`);
    }
    const conMotivo = fs.filter((f) => f.valoracion.porque !== "");
    if (conMotivo.length > 0) {
      lineas.push("  reasons, as written:");
      for (const f of conMotivo) {
        const lugar = f.lugares[f.lugares.length - 1]!;
        lineas.push(`    ${dicho(f.valoracion.pidio).padEnd(5)} / ${dicho(f.valoracion.gusta).padEnd(5)}  ${lugar.proyecto}/${lugar.fichero}: ${f.valoracion.porque}`);
      }
    }
  }
  return lineas.join("\n");
}
