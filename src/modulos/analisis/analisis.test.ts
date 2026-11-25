import { strict as assert } from "node:assert";
import { test } from "node:test";
import { analisisDe, carpetaValida, etiquetasLegibles, extensionValida, hostValido, lineasPorFichero } from "./analisis.ts";

test("the server's address goes into a command line: plain names only", () => {
  for (const bueno of ["myserver", "user@host.example.org", "10.0.0.5"]) assert.ok(hostValido(bueno), bueno);
  for (const malo of ["", "-oProxyCommand=x", "a b", "a;b", "a$(b)", "a`b`", 3, null]) assert.ok(!hostValido(malo), String(malo));
  for (const buena of ["miuzika-essentia", "~/tools/analisis", "/srv/analisis", "a/b_c.d"]) assert.ok(carpetaValida(buena), buena);
  for (const mala of ["", "..", "a/../b", "a b", "a;rm -rf x", "$HOME/x", "~other/x", "-x", "a'b"]) assert.ok(!carpetaValida(mala), String(mala));
});

test("WAV and FLAC only", () => {
  assert.ok(extensionValida("generado/a.WAV"));
  assert.ok(extensionValida("x.flac"));
  assert.ok(!extensionValida("salida/a.mp3"));
});

// A line as the server's description tool printed it for one of the 23 takes (25-Nov), shortened.
const DESCRIPCION =
  '{"fichero": "abc.wav", "segundos": 120.0, "bpm": 120.0, "bpm_confianza": 3.1, "tonalidad": "E minor", "tonalidad_fuerza": 0.8, ' +
  '"genero": [["Rock---Goth Rock", 0.35], ["Rock---Deathrock", 0.18]], "caracter": [["dark", 0.09]], "instrumentos": [["synthesizer", 0.36]], "voz": [["instrumental", 0.9], ["voice", 0.1]]}';

test("the tools' lines by file, whatever a library prints around them", () => {
  const salida = `WARNING: something from a library\n${DESCRIPCION}\n{"fichero": "def.wav", "error": "could not read"}\n{ not json\n`;
  const lineas = lineasPorFichero(salida);
  assert.deepEqual(Object.keys(lineas), ["abc.wav", "def.wav"]);
  assert.equal(lineas["abc.wav"]!.bpm, 120);
});

test("one file's result from the two tools; one missing does not lose the other", () => {
  const d = lineasPorFichero(DESCRIPCION)["abc.wav"];
  const todo = analisisDe("h", "t", d, { fichero: "abc.wav", PQ: 7.38, CE: 6.97, CU: 7.32, PC: 5.75 });
  assert.equal(todo.tonalidad, "E minor");
  assert.deepEqual(todo.genero[0], ["Rock---Goth Rock", 0.35]);
  assert.deepEqual(todo.calidad, { PQ: 7.38, CE: 6.97, CU: 7.32, PC: 5.75 });
  assert.deepEqual(todo.errores, []);

  const sinNotas = analisisDe("h", "t", d, { fichero: "abc.wav", error: "TorchCodec is required" });
  assert.equal(sinNotas.calidad, null);
  assert.equal(sinNotas.bpm, 120);
  assert.deepEqual(sinNotas.errores, ["scores: TorchCodec is required"]);

  const nada = analisisDe("h", "t", undefined, undefined);
  assert.equal(nada.bpm, null);
  assert.deepEqual(nada.genero, []);
  assert.equal(nada.errores.length, 2);
});

test("labels as a person reads them", () => {
  assert.equal(etiquetasLegibles([["Rock---Goth Rock", 0.35], ["Rock---Deathrock", 0.18], ["a", 0.1], ["b", 0.05]]), "Goth Rock 35% · Deathrock 18% · a 10%");
  assert.equal(etiquetasLegibles([]), "");
});
