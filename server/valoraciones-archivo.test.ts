import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import type { Nivel } from "../src/core/valoraciones.ts";
import { anotarAnalisis, archivarProyecto, archivarValoracion, type Ficha } from "./valoraciones-archivo.ts";
import { anotarValoracion } from "./valoraciones.ts";

function montar(): { raiz: string; carpeta: string; archivo: string } {
  const raiz = mkdtempSync(join(tmpdir(), "miuzika-arch-"));
  const escribir = (rel: string, contenido: string): void => {
    const destino = join(raiz, "proyectos/hard", rel);
    mkdirSync(dirname(destino), { recursive: true });
    writeFileSync(destino, contenido);
  };
  escribir("generado/toma-1.wav", "RIFF one");
  escribir("generado/toma-2.wav", "RIFF two");
  escribir("entrada/voz.wav", "RIFF voice");
  escribir(
    "generado/toma.lineage.json",
    JSON.stringify({ task: "lego", training: "non-commercial", recipe: { modulo: "ace-step", parametros: { prompt: "bass" } }, generator: { license: "MIT" }, outputs: [{ file: "toma-1.wav", seed: 1 }, { file: "toma-2.wav", seed: 2 }] }),
  );
  return { raiz, carpeta: join(raiz, "proyectos/hard"), archivo: join(raiz, "valoraciones") };
}

let reloj = 0;
const V = (fichero: string, pidio: Nivel | null, gusta: Nivel | null, porque = "") => ({ t: `2026-11-25T10:00:${String(reloj++).padStart(2, "0")}.000Z`, fichero, pidio, gusta, porque });
const ficha = (r: ReturnType<typeof archivarValoracion>): Ficha => {
  assert.ok("ficha" in r, JSON.stringify(r));
  return r.ficha;
};

test("a liked take is copied with its record; a failed one keeps its record only", () => {
  const { raiz, carpeta, archivo } = montar();
  try {
    const buena = ficha(archivarValoracion(archivo, "hard", carpeta, V("generado/toma-1.wav", "pass", "so-so", "nice harmony")));
    assert.equal(buena.audio, `audio/${buena.hash}.wav`);
    assert.equal(readFileSync(join(archivo, buena.audio!), "utf8"), "RIFF one");
    assert.equal(buena.licencia, "MIT");
    assert.equal(buena.entrenamiento, "non-commercial");
    assert.equal(buena.toma?.modulo, "ace-step");
    assert.equal(buena.toma?.semilla, 1);
    assert.deepEqual(buena.lugares, [{ proyecto: "hard", fichero: "generado/toma-1.wav" }]);
    assert.deepEqual(JSON.parse(readFileSync(join(archivo, "fichas", `${buena.hash}.json`), "utf8")), buena);

    const mala = ficha(archivarValoracion(archivo, "hard", carpeta, V("generado/toma-2.wav", "fail", "fail", "awful")));
    assert.equal(mala.audio, null);
    assert.equal(mala.valoracion.porque, "awful");
    assert.ok(!existsSync(join(archivo, "audio", `${mala.hash}.wav`)));

    // Imported audio: no lineage, no licence, and still a record.
    const voz = ficha(archivarValoracion(archivo, "hard", carpeta, V("entrada/voz.wav", null, "pass")));
    assert.equal(voz.toma, null);
    assert.equal(voz.licencia, null);
    assert.ok(voz.audio);
  } finally {
    rmSync(raiz, { recursive: true, force: true });
  }
});

test("the history grows, the last line rules, and a copy goes only while the take's own file is there", () => {
  const { raiz, carpeta, archivo } = montar();
  try {
    const a = ficha(archivarValoracion(archivo, "hard", carpeta, V("generado/toma-1.wav", "pass", "pass")));
    const b = ficha(archivarValoracion(archivo, "hard", carpeta, V("generado/toma-1.wav", "pass", "fail", "third listen")));
    assert.equal(b.hash, a.hash);
    assert.equal(b.historial.length, 2);
    assert.equal(b.valoracion.gusta, "fail");
    assert.equal(b.audio, null);
    assert.ok(!existsSync(join(archivo, a.audio!)));
    // Liked again, then its file leaves the project: nothing can be hashed, and the copy in the archive stays.
    const c = ficha(archivarValoracion(archivo, "hard", carpeta, V("generado/toma-1.wav", "pass", "pass")));
    rmSync(join(carpeta, "generado/toma-1.wav"));
    assert.ok("error" in archivarValoracion(archivo, "hard", carpeta, V("generado/toma-1.wav", "fail", "fail")));
    assert.equal(readFileSync(join(archivo, c.audio!), "utf8"), "RIFF one");
    assert.ok("error" in archivarValoracion(archivo, "hard", carpeta, V("../../x.wav", "pass", "pass")));
  } finally {
    rmSync(raiz, { recursive: true, force: true });
  }
});

test("the same audio rated in two projects is one take; the record outlives its lineage file", () => {
  const { raiz, carpeta, archivo } = montar();
  try {
    const copia = join(raiz, "proyectos/hard-copy");
    mkdirSync(join(copia, "generado"), { recursive: true });
    writeFileSync(join(copia, "generado/renamed.wav"), "RIFF one");
    const a = ficha(archivarValoracion(archivo, "hard", carpeta, V("generado/toma-1.wav", "pass", "so-so")));
    const b = ficha(archivarValoracion(archivo, "hard-copy", copia, V("generado/renamed.wav", "so-so", "so-so")));
    assert.equal(b.hash, a.hash);
    assert.equal(b.lugares.length, 2);
    assert.equal(b.historial.length, 2);
    // The copy's folder has no lineage: what the first project said of the take is kept.
    assert.equal(b.toma?.modulo, "ace-step");
    assert.equal(b.licencia, "MIT");
  } finally {
    rmSync(raiz, { recursive: true, force: true });
  }
});

test("a project rated before the archive existed goes in whole, and twice changes nothing", () => {
  const { raiz, carpeta, archivo } = montar();
  try {
    anotarValoracion(carpeta, V("generado/toma-1.wav", "pass", null));
    anotarValoracion(carpeta, V("generado/toma-1.wav", "pass", "pass", "keeps"));
    anotarValoracion(carpeta, V("generado/toma-2.wav", "fail", "fail"));
    anotarValoracion(carpeta, V("entrada/voz.wav", "so-so", "so-so"));
    rmSync(join(carpeta, "entrada/voz.wav"));
    const uno = archivarProyecto(archivo, "hard", carpeta);
    assert.deepEqual(uno, { fichas: 2, conAudio: 1, sinFichero: ["entrada/voz.wav"] });
    assert.deepEqual(archivarProyecto(archivo, "hard", carpeta), uno);
    const hash = JSON.parse(readFileSync(join(archivo, "fichas", `${ficha(archivarValoracion(archivo, "hard", carpeta, V("generado/toma-2.wav", "fail", "fail"))).hash}.json`), "utf8")) as Ficha;
    assert.equal(hash.historial.length, 2);
  } finally {
    rmSync(raiz, { recursive: true, force: true });
  }
});

test("an exported song is a song in its record; an analysis joins the record and survives a new rating", () => {
  const { raiz, carpeta, archivo } = montar();
  try {
    mkdirSync(join(carpeta, "salida"));
    writeFileSync(join(carpeta, "salida/mezcla.wav"), "RIFF mix");
    const cancion = ficha(archivarValoracion(archivo, "hard", carpeta, V("salida/mezcla.wav", "pass", "pass")));
    assert.equal(cancion.clase, "song");
    assert.ok(cancion.audio);
    const toma = ficha(archivarValoracion(archivo, "hard", carpeta, V("generado/toma-1.wav", "pass", "so-so")));
    assert.equal(toma.clase, "take");
    assert.equal(toma.analisis, undefined);
    assert.ok(anotarAnalisis(archivo, toma.hash, { hash: toma.hash, bpm: 120 }));
    assert.ok(!anotarAnalisis(archivo, "0".repeat(64), { bpm: 1 }));
    const otra = ficha(archivarValoracion(archivo, "hard", carpeta, V("generado/toma-1.wav", "pass", "pass")));
    assert.deepEqual(otra.analisis, { hash: toma.hash, bpm: 120 });
    // Analysed before it was ever rated: the project's own file gives the record its analysis.
    writeFileSync(join(carpeta, "analisis.json"), JSON.stringify({ "generado/toma-2.wav": { hash: "other audio", bpm: 99 }, "salida/mezcla.wav": { hash: cancion.hash, bpm: 100 } }));
    assert.equal(ficha(archivarValoracion(archivo, "hard", carpeta, V("generado/toma-2.wav", "fail", "fail"))).analisis, undefined);
    assert.deepEqual(ficha(archivarValoracion(archivo, "hard", carpeta, V("salida/mezcla.wav", "pass", "pass"))).analisis, { hash: cancion.hash, bpm: 100 });
  } finally {
    rmSync(raiz, { recursive: true, force: true });
  }
});

test("a take whose lineage forbids training never enters the archive", () => {
  const { raiz, carpeta, archivo } = montar();
  try {
    writeFileSync(join(carpeta, "generado/x-1.wav"), "RIFF closed");
    writeFileSync(join(carpeta, "generado/x.other.json"), JSON.stringify({ module: "other", training: "forbidden", files: ["x-1.wav"] }));
    assert.ok("fuera" in archivarValoracion(archivo, "hard", carpeta, V("generado/x-1.wav", "pass", "pass")));
    assert.ok(!existsSync(join(archivo, "fichas")) && !existsSync(join(archivo, "audio")));
    anotarValoracion(carpeta, V("generado/x-1.wav", "pass", "pass"));
    assert.deepEqual(archivarProyecto(archivo, "hard", carpeta), { fichas: 0, conAudio: 0, sinFichero: [] });
  } finally {
    rmSync(raiz, { recursive: true, force: true });
  }
});

test("bug 66: audio once refused is refused wherever it is rated, and a record made before goes; a second lineage cannot lift the ban", () => {
  const { raiz, carpeta, archivo } = montar();
  try {
    // The same bytes, imported into another project with no lineage, rated there first: it goes in.
    const otro = join(raiz, "proyectos/otro");
    mkdirSync(join(otro, "entrada"), { recursive: true });
    writeFileSync(join(otro, "entrada/copia.wav"), "RIFF closed");
    const antes = ficha(archivarValoracion(archivo, "otro", otro, V("entrada/copia.wav", "pass", "pass")));
    assert.ok(existsSync(join(archivo, antes.audio!)));
    // Then rated where its lineage forbids training. A second lineage file naming it, later by name, says nothing.
    writeFileSync(join(carpeta, "generado/x-1.wav"), "RIFF closed");
    writeFileSync(join(carpeta, "generado/a.other.json"), JSON.stringify({ module: "other", training: "forbidden", files: ["x-1.wav"] }));
    writeFileSync(join(carpeta, "generado/z.other.json"), JSON.stringify({ module: "other", files: ["x-1.wav"] }));
    assert.ok("fuera" in archivarValoracion(archivo, "hard", carpeta, V("generado/x-1.wav", "pass", "pass")));
    assert.ok(!existsSync(join(archivo, "fichas", `${antes.hash}.json`)), "the record made before is gone");
    assert.ok(!existsSync(join(archivo, antes.audio!)), "and its copy");
    assert.ok("fuera" in archivarValoracion(archivo, "otro", otro, V("entrada/copia.wav", "pass", "pass")), "the copy is refused from now on");
    assert.deepEqual(JSON.parse(readFileSync(join(archivo, "vetados.json"), "utf8")), [antes.hash]);
  } finally {
    rmSync(raiz, { recursive: true, force: true });
  }
});

test("the archive folder is ignored by git: the reasons are the user's words", () => {
  const salida = execFileSync("git", ["check-ignore", "workspace/valoraciones/fichas/x.json"], { encoding: "utf8" });
  assert.equal(salida.trim(), "workspace/valoraciones/fichas/x.json");
});
