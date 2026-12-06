import { test } from "node:test";
import assert from "node:assert/strict";
import { tomasReutilizables, type TomaListada } from "./reutilizar.ts";

const tomas: TomaListada[] = [
  { fichero: "generado/a-1.wav", linaje: { linaje: "a.lineage.json", modulo: "ace-step", texto: "dark song" } },
  { fichero: "generado/b-1.wav", linaje: { linaje: "b.lineage.json", modulo: "stableaudio", texto: "drums" } },
  { fichero: "generado/c-drums.wav", linaje: { linaje: "c.lineage.json", modulo: "demucs", texto: "" } },
  { fichero: "entrada/riff.wav", linaje: null },
];
const conPrompt = (m: string): boolean => m === "ace-step" || m === "stableaudio";

test("the takes of a track whose module takes its text back, in the track's order", () => {
  const r = tomasReutilizables(["generado/b-1.wav", "entrada/riff.wav", "generado/a-1.wav"], tomas, conPrompt);
  assert.deepEqual(r.candidatas.map((t) => [t.fichero, t.modulo, t.linaje]), [
    ["generado/b-1.wav", "stableaudio", "b.lineage.json"],
    ["generado/a-1.wav", "ace-step", "a.lineage.json"],
  ]);
  assert.equal(r.motivo, "");
});

test("with none, the reason: no audio, no recipe, or a module without a text", () => {
  assert.match(tomasReutilizables([], tomas, conPrompt).motivo, /no audio file/);
  assert.match(tomasReutilizables(["entrada/riff.wav", "entrada/otro.wav"], tomas, conPrompt).motivo, /no recipe/);
  const r = tomasReutilizables(["generado/c-drums.wav"], tomas, conPrompt);
  assert.deepEqual(r.candidatas, []);
  assert.match(r.motivo, /demucs, which takes no text/);
});
