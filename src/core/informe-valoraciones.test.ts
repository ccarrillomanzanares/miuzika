import { strict as assert } from "node:assert";
import { test } from "node:test";
import { ajustesDe, contar, grupoDe, informe, notasPorNivel, nuevasDesde, porAjuste, ultimaValoracion, type FichaInforme } from "./informe-valoraciones.ts";
import type { Nivel } from "./valoraciones.ts";

let n = 0;
/** A take of a run of two, as the archive keeps it. */
function toma(o: { run: string; puesto: 1 | 2; pidio: Nivel | null; gusta: Nivel | null; lm?: string; adaptador?: string; tarea?: string; porque?: string; t?: string; pq?: number }): FichaInforme {
  n += 1;
  const fichero = `generado/${o.run}-${o.puesto}.wav`;
  return {
    hash: `h${n}`,
    clase: "take",
    lugares: [{ proyecto: "p", fichero }],
    valoracion: { t: o.t ?? "2026-11-25T10:00:00.000Z", pidio: o.pidio, gusta: o.gusta, porque: o.porque ?? "" },
    historial: [{ t: o.t ?? "2026-11-25T10:00:00.000Z" }],
    toma: { modulo: "ace-step", modelo: "base", tarea: o.tarea ?? "text2music", texto: "dark song", semilla: 4241 + o.puesto },
    linaje: {
      recipe: { modulo: "ace-step", parametros: { tarea: o.tarea ?? "text2music", modelo: "base", prompt: "dark song", nombre: o.run, semilla: 4242, pasos: 50, lm: o.lm ?? "none", ...(o.adaptador ? { adaptador: o.adaptador, adaptador_escala: 1 } : {}) } },
      outputs: [{ file: `${o.run}-1.wav` }, { file: `${o.run}-2.wav` }],
    },
    ...(o.pq !== undefined ? { analisis: { calidad: { PQ: o.pq, CE: 5, CU: 6, PC: 4 } } } : {}),
  };
}

const FICHAS: FichaInforme[] = [
  toma({ run: "a", puesto: 1, pidio: "pass", gusta: "pass", lm: "1.7B", pq: 8 }),
  toma({ run: "a", puesto: 2, pidio: "so-so", gusta: "fail", lm: "1.7B", porque: "thin", pq: 7 }),
  toma({ run: "b", puesto: 1, pidio: "so-so", gusta: "so-so", adaptador: "goth-1", pq: 6 }),
  toma({ run: "b", puesto: 2, pidio: "fail", gusta: "fail", adaptador: "goth-1", t: "2026-11-26T09:00:00.000Z", pq: 5 }),
  toma({ run: "c", puesto: 1, pidio: "fail", gusta: null, tarea: "lego" }),
  { hash: "imp", clase: "take", lugares: [{ proyecto: "p", fichero: "entrada/riff.wav" }], valoracion: { t: "2026-11-25T10:00:00.000Z", pidio: null, gusta: "so-so", porque: "" }, historial: [{ t: "2026-11-25T10:00:00.000Z" }], toma: null, linaje: null },
  { hash: "mix", clase: "song", lugares: [{ proyecto: "p", fichero: "salida/song.wav" }], valoracion: { t: "2026-11-25T10:00:00.000Z", pidio: null, gusta: "pass", porque: "" }, historial: [{ t: "2026-11-25T10:00:00.000Z" }], toma: null, linaje: null },
];
const canciones = FICHAS.filter((f) => grupoDe(f) === "ace-step · base · text2music");

test("takes are grouped by module, model and task; audio with no lineage by what it is", () => {
  assert.deepEqual([...new Set(FICHAS.map(grupoDe))].sort(), ["ace-step · base · lego", "ace-step · base · text2music", "audio with no lineage (imported, recorded)", "exported songs"]);
  assert.equal(canciones.length, 4);
});

test("counts on each axis, an unrated axis apart", () => {
  assert.deepEqual(contar(canciones), { n: 4, pidio: { pass: 1, "so-so": 2, fail: 1, nada: 0 }, gusta: { pass: 1, "so-so": 1, fail: 2, nada: 0 } });
  assert.equal(contar(FICHAS).gusta.nada, 1);
});

test("the settings of a take: no texts, no names, no seed; its place in the run", () => {
  assert.deepEqual(ajustesDe(canciones[1]!), { pasos: "50", lm: "1.7B", toma: "2" });
  assert.deepEqual(ajustesDe(FICHAS[5]!), {});
});

test("only settings that took more than one value are tabled; a setting some takes lack counts as —", () => {
  const tablas = porAjuste(canciones);
  // In this set the LM and the adapter changed together: one table, which says it cannot tell them apart.
  assert.deepEqual(tablas.map((t) => [t.ajuste, t.igualQue]), [["adaptador", ["adaptador_escala", "lm"]], ["toma", []]]);
  const adaptador = tablas[0]!;
  assert.deepEqual(adaptador.valores.map((v) => [v.valor, v.recuento.n, v.recuento.gusta.fail]), [["—", 2, 1], ["goth-1", 2, 1]]);
  const puesto = tablas[1]!;
  assert.deepEqual(puesto.valores.map((v) => [v.valor, v.recuento.gusta.fail]), [["1", 0], ["2", 2]]);
});

test("the Analyze scores, as a mean per level of “I like it”, with its N", () => {
  assert.deepEqual(notasPorNivel(canciones).map((x) => [x.nivel, x.n, x.medias.PQ]), [["pass", 1, 8], ["so-so", 1, 6], ["fail", 2, 6]]);
  assert.deepEqual(notasPorNivel([FICHAS[4]!]), []);
});

test("what is new since the last read", () => {
  assert.equal(ultimaValoracion(FICHAS), "2026-11-26T09:00:00.000Z");
  assert.equal(nuevasDesde(FICHAS, "").valoraciones, 7);
  assert.deepEqual(nuevasDesde(FICHAS, "2026-11-25T10:00:00.000Z").fichas.map((f) => f.hash), [FICHAS[3]!.hash]);
  assert.equal(nuevasDesde(FICHAS, ultimaValoracion(FICHAS)).valoraciones, 0);
});

test("the report as text: every group, its counts, the reasons as written, and never a best", () => {
  const texto = informe(FICHAS, "2026-11-25T10:00:00.000Z");
  assert.match(texto, /^7 rated take\(s\) in the archive; 1 rating\(s\) on 1 take\(s\) since the last read/);
  assert.match(texto, /== ace-step · base · text2music — 4 take\(s\)/);
  assert.match(texto, /toma = 2 +2 +\| +0 +1 +1 +0 +\| +0 +0 +2 +0/);
  assert.match(texto, /So-so \/ FAIL {3}p\/generado\/a-2\.wav: thin/);
  assert.match(texto, /== exported songs — 1 take\(s\)/);
  assert.doesNotMatch(texto, /best|recommend/i);
  assert.equal(informe([], ""), "0 rated take(s) in the archive; 0 rating(s) on 0 take(s) since the last read.");
});

test("bug 61: a take whose rating was taken back is not a rated take, but taking it back is news", () => {
  const retirada: FichaInforme = { ...toma({ run: "d", puesto: 1, pidio: null, gusta: null, t: "2026-11-27T09:00:00.000Z" }) };
  const texto = informe([...FICHAS, retirada], "2026-11-26T09:00:00.000Z");
  assert.match(texto, /^7 rated take\(s\) in the archive; 1 rating\(s\) on 1 take\(s\) since the last read/);
  assert.match(texto, /== ace-step · base · text2music — 4 take\(s\)/);
});
