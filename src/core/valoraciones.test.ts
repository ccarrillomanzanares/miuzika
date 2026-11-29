import { strict as assert } from "node:assert";
import { test } from "node:test";
import { createProject } from "./project.ts";
import type { Project } from "./types.ts";
import { assetsDeFicheros, ficheroValido, ficherosDePista, historial, peorNivel, pistasPorFichero, tomasDeLinaje, valoracionDe, vigentes } from "./valoraciones.ts";

const AHORA = new Date("2026-11-25T10:00:00Z");

test("a rating names one file of the project, never a path out of it", () => {
  assert.ok(ficheroValido("generado/toma-1.wav"));
  for (const malo of ["", "../x.wav", "generado/../../x.wav", "/etc/passwd", "C:/x.wav", "generado\\x.wav", "proyecto.json", "a//b.wav", 3, null]) {
    assert.ok(!ficheroValido(malo), String(malo));
  }
});

test("the line written for what the page sent", () => {
  assert.deepEqual(valoracionDe({ fichero: "generado/a.wav", pidio: "pass", gusta: "so-so", porque: "  thin bass " }, AHORA), {
    valoracion: { t: "2026-11-25T10:00:00.000Z", fichero: "generado/a.wav", pidio: "pass", gusta: "so-so", porque: "thin bass" },
  });
  // One axis alone is a rating; none at all takes it back.
  assert.deepEqual(valoracionDe({ fichero: "generado/a.wav", gusta: "fail" }, AHORA), {
    valoracion: { t: "2026-11-25T10:00:00.000Z", fichero: "generado/a.wav", pidio: null, gusta: "fail", porque: "" },
  });
  assert.ok("valoracion" in valoracionDe({ fichero: "generado/a.wav" }, AHORA));
  assert.ok("error" in valoracionDe({ fichero: "generado/a.wav", pidio: "great" }, AHORA));
  assert.ok("error" in valoracionDe({ fichero: "../a.wav", pidio: "pass" }, AHORA));
  assert.ok("error" in valoracionDe({ fichero: "generado/a.wav", porque: "x".repeat(501) }, AHORA));
});

test("bug 57: what the page did not send stays as the rating in force; a null sent takes that axis back", () => {
  const vigente = { t: "2026-11-25T09:00:00.000Z", fichero: "generado/a.wav", pidio: "pass" as const, gusta: null, porque: "thin bass" };
  // The second click of a quick pair: only its own axis, sent before the page knew of the first.
  assert.deepEqual(valoracionDe({ fichero: "generado/a.wav", gusta: "so-so" }, AHORA, vigente), {
    valoracion: { t: "2026-11-25T10:00:00.000Z", fichero: "generado/a.wav", pidio: "pass", gusta: "so-so", porque: "thin bass" },
  });
  assert.deepEqual(valoracionDe({ fichero: "generado/a.wav", pidio: null, porque: "" }, AHORA, vigente), {
    valoracion: { t: "2026-11-25T10:00:00.000Z", fichero: "generado/a.wav", pidio: null, gusta: null, porque: "" },
  });
});

test("the last line of a file is its rating; the history stays; a rating taken back is gone", () => {
  const linea = (fichero: string, pidio: string | null, gusta: string | null, porque = ""): string => JSON.stringify({ t: "t", fichero, pidio, gusta, porque });
  const contenido = [
    linea("generado/a.wav", "pass", null),
    linea("generado/b.wav", "fail", "fail", "clumps"),
    "{ a line cut by a cra",
    linea("generado/a.wav", "pass", "so-so"),
    linea("generado/c.wav", "pass", "pass"),
    linea("generado/c.wav", null, null),
    "",
  ].join("\n");
  assert.equal(historial(contenido).length, 5);
  const v = vigentes(contenido);
  assert.deepEqual(Object.keys(v).sort(), ["generado/a.wav", "generado/b.wav"]);
  assert.equal(v["generado/a.wav"]!.gusta, "so-so");
  assert.equal(v["generado/b.wav"]!.porque, "clumps");
  assert.deepEqual(vigentes(""), {});
});

test("the lower axis, for filtering", () => {
  const v = (pidio: "pass" | "so-so" | "fail" | null, gusta: "pass" | "so-so" | "fail" | null) => ({ t: "", fichero: "x", pidio, gusta, porque: "" });
  assert.equal(peorNivel(v("pass", "fail")), "fail");
  assert.equal(peorNivel(v("pass", "so-so")), "so-so");
  assert.equal(peorNivel(v("pass", null)), "pass");
  assert.equal(peorNivel(v(null, null)), null);
  assert.equal(peorNivel(undefined), null);
});

function proyecto(): Project {
  const p = createProject({ name: "t", bpm: 120, lengthBars: 8 });
  const clip = (id: string, assetId: string) => ({ id, name: id, start: 0, length: 4, notes: [], audio: { assetId, offset: 0, gainDb: 0 } });
  const pista = (id: string, name: string, clips: ReturnType<typeof clip>[]) => ({ ...({ id, name, kind: "audio", muted: false, solo: false, gainDb: 0, pan: 0, devices: [], clips } as unknown as Project["tracks"][number]) });
  return {
    ...p,
    audioAssets: [
      { id: "a1", name: "one", durationBeats: 4, ruta: "generado/one.wav" },
      { id: "a2", name: "two", durationBeats: 4, ruta: "generado/two.wav" },
      { id: "a3", name: "one again", durationBeats: 4, ruta: "generado/one.wav" },
      { id: "a4", name: "in memory", durationBeats: 4 },
      { id: "a5", name: "unused", durationBeats: 4, ruta: "generado/old.wav" },
    ],
    tracks: [pista("t1", "Bass", [clip("c1", "a1"), clip("c2", "a2"), clip("c3", "a3")]), pista("t2", "Bass copy", [clip("c4", "a1")]), pista("t3", "Loose", [clip("c5", "a4")])],
  };
}

test("the files a track plays, and the tracks that play a file", () => {
  const p = proyecto();
  assert.deepEqual(ficherosDePista(p, "t1"), ["generado/one.wav", "generado/two.wav"]);
  assert.deepEqual(ficherosDePista(p, "t3"), []);
  assert.deepEqual(ficherosDePista(p, "nope"), []);
  assert.deepEqual(pistasPorFichero(p), { "generado/one.wav": ["Bass", "Bass copy"], "generado/two.wav": ["Bass"] });
  assert.deepEqual(assetsDeFicheros(p, ["generado/old.wav", "generado/one.wav"]), ["a1", "a3", "a5"]);
});

test("a GPU lineage as the scripts write it gives its takes", () => {
  const tomas = tomasDeLinaje("toma.lineage.json", {
    task: "complete",
    recipe: { modulo: "ace-step", parametros: { modelo: "xl-base", prompt: "industrial rock", semilla: 7 } },
    generator: { name: "ACE-Step 1.5", dit: "acestep-v15-xl-base" },
    outputs: [{ file: "toma-1.wav", seed: 7 }, { file: "toma-2.wav", seed: 8, prompt: "its own" }],
    created_at: "2026-11-14T18:20:47",
  });
  assert.deepEqual(tomas[0], { fichero: "generado/toma-1.wav", linaje: "toma.lineage.json", modulo: "ace-step", modelo: "xl-base", tarea: "complete", texto: "industrial rock", semilla: 7, creada: "2026-11-14T18:20:47" });
  assert.equal(tomas[1]!.texto, "its own");
  assert.equal(tomas[1]!.semilla, 8);
});

test("any other module's lineage: `files` and `module`", () => {
  const tomas = tomasDeLinaje("x.other.json", { module: "other", files: ["x-1.wav", "sub/x-2.wav"], created_at: "2026-11-25T06:39:42Z" });
  assert.deepEqual(tomas.map((t) => [t.fichero, t.modulo, t.semilla]), [["generado/x-1.wav", "other", null], ["sub/x-2.wav", "other", null]]);
  // Not a lineage: measurements, or anything else kept in generado/.
  assert.deepEqual(tomasDeLinaje("medidas.json", { source: {}, takes: [{ file: "a.wav" }] }), []);
  assert.deepEqual(tomasDeLinaje("x.json", { files: ["a.wav"] }), []);
  assert.deepEqual(tomasDeLinaje("x.json", null), []);
});
