import { strict as assert } from "node:assert";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { duplicarProyecto } from "./proyectos-disco.ts";
import { anotarValoracion, leerValoraciones, mismoAudio, segundosDeWav, tomasEnDisco } from "./valoraciones.ts";

/** A PCM WAV, 16-bit mono at 8 kHz, with an optional chunk before its data (as a take with a LIST chunk has). */
function wav(segundos: number, antes?: { id: string; bytes: number }): Buffer {
  const datos = Buffer.alloc(Math.round(segundos * 16000));
  const extra = antes ? Buffer.concat([Buffer.from(antes.id, "latin1"), u32(antes.bytes), Buffer.alloc(antes.bytes + (antes.bytes % 2))]) : Buffer.alloc(0);
  const fmt = Buffer.alloc(16);
  fmt.writeUInt16LE(1, 0);
  fmt.writeUInt16LE(1, 2);
  fmt.writeUInt32LE(8000, 4);
  fmt.writeUInt32LE(16000, 8);
  fmt.writeUInt16LE(2, 12);
  fmt.writeUInt16LE(16, 14);
  const cuerpo = Buffer.concat([Buffer.from("WAVEfmt ", "latin1"), u32(16), fmt, extra, Buffer.from("data", "latin1"), u32(datos.length), datos]);
  return Buffer.concat([Buffer.from("RIFF", "latin1"), u32(cuerpo.length), cuerpo]);
}
function u32(n: number): Buffer {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n, 0);
  return b;
}

function proyecto(): { raiz: string; carpeta: string } {
  const raiz = mkdtempSync(join(tmpdir(), "miuzika-val-"));
  const escribir = (rel: string, contenido: string | Buffer): void => {
    const destino = join(raiz, "proyectos/hard", rel);
    mkdirSync(dirname(destino), { recursive: true });
    writeFileSync(destino, contenido);
  };
  escribir("proyecto.json", JSON.stringify({ formato: "x", proyecto: { name: "Hard", id: "prj_1" } }));
  escribir("generado/toma-1.wav", wav(2));
  escribir("generado/toma-2.wav", wav(3, { id: "LIST", bytes: 27 }));
  escribir("generado/toma.lineage.json", JSON.stringify({ task: "lego", recipe: { modulo: "ace-step", parametros: { prompt: "bass" } }, outputs: [{ file: "toma-1.wav", seed: 1 }, { file: "toma-2.wav", seed: 2 }, { file: "toma-3.wav", seed: 3 }] }));
  escribir("generado/medidas.json", "{ not a lineage");
  escribir("entrada/voz.mp3", "ID3");
  escribir("salida/mezcla.wav", wav(1));
  return { raiz, carpeta: join(raiz, "proyectos/hard") };
}

const V = (fichero: string, pidio: "pass" | "fail" | null, gusta: "pass" | "fail" | null) => ({ t: "2026-11-25T10:00:00.000Z", fichero, pidio, gusta, porque: "" });

test("the length of a WAV from its headers, with a chunk before the data or not", () => {
  const { raiz, carpeta } = proyecto();
  try {
    assert.equal(segundosDeWav(join(carpeta, "generado/toma-1.wav")), 2);
    assert.equal(segundosDeWav(join(carpeta, "generado/toma-2.wav")), 3);
    assert.equal(segundosDeWav(join(carpeta, "entrada/voz.mp3")), null);
    assert.equal(segundosDeWav(join(carpeta, "nope.wav")), null);
  } finally {
    rmSync(raiz, { recursive: true, force: true });
  }
});

test("a rating is appended, the last one rules, and a file that is not there is refused", () => {
  const { raiz, carpeta } = proyecto();
  try {
    assert.deepEqual(leerValoraciones(carpeta), {});
    const primera = anotarValoracion(carpeta, V("generado/toma-1.wav", "pass", null));
    assert.ok("ok" in primera && /^[0-9a-f]{64}$/.test(primera.valoracion.hash ?? ""), "the line carries the hash of its audio");
    assert.ok("ok" in anotarValoracion(carpeta, V("generado/toma-1.wav", "pass", "fail")));
    assert.ok("error" in anotarValoracion(carpeta, V("generado/nope.wav", "pass", null)));
    assert.ok("error" in anotarValoracion(carpeta, V("generado", "pass", null)));
    assert.equal(readFileSync(join(carpeta, "valoraciones.jsonl"), "utf8").trim().split("\n").length, 2);
    assert.equal(leerValoraciones(carpeta)["generado/toma-1.wav"]!.gusta, "fail");
  } finally {
    rmSync(raiz, { recursive: true, force: true });
  }
});

test("bug 54: a song exported again does not keep the rating of the render before it; a deleted take keeps its own", () => {
  const { raiz, carpeta } = proyecto();
  try {
    const hace = (ms: number): string => new Date(Date.now() - ms).toISOString();
    // Rated a minute ago, so the files below were written before their ratings, as in use.
    const antes = new Date(Date.now() - 120_000);
    for (const f of ["salida/mezcla.wav", "generado/toma-1.wav"]) utimesSync(join(carpeta, f), antes, antes);
    anotarValoracion(carpeta, { ...V("salida/mezcla.wav", "pass", "pass"), t: hace(60_000) });
    anotarValoracion(carpeta, { ...V("generado/toma-1.wav", "fail", "fail"), t: hace(60_000) });
    assert.equal(leerValoraciones(carpeta)["salida/mezcla.wav"]!.gusta, "pass");
    // The export writes over the same name with other audio.
    writeFileSync(join(carpeta, "salida/mezcla.wav"), wav(4));
    rmSync(join(carpeta, "generado/toma-1.wav"));
    const ahora = leerValoraciones(carpeta);
    assert.equal(ahora["salida/mezcla.wav"], undefined, "the new render is not rated");
    assert.equal(ahora["generado/toma-1.wav"]!.gusta, "fail", "a take deleted from disk still counts");
    assert.equal(mismoAudio(carpeta, "salida/mezcla.wav", undefined, hace(60_000)), true, "a line with no hash is kept as it was");
  } finally {
    rmSync(raiz, { recursive: true, force: true });
  }
});

test("bug 68: a ratings file without its last line break loses no rating", () => {
  const { raiz, carpeta } = proyecto();
  try {
    anotarValoracion(carpeta, V("generado/toma-1.wav", "pass", null));
    const fichero = join(carpeta, "valoraciones.jsonl");
    writeFileSync(fichero, readFileSync(fichero, "utf8").trimEnd());
    anotarValoracion(carpeta, V("generado/toma-2.wav", null, "fail"));
    assert.deepEqual(Object.keys(leerValoraciones(carpeta)).sort(), ["generado/toma-1.wav", "generado/toma-2.wav"]);
  } finally {
    rmSync(raiz, { recursive: true, force: true });
  }
});

test("the audio of a project: takes and exported songs, each with its lineage", () => {
  const { raiz, carpeta } = proyecto();
  try {
    const tomas = tomasEnDisco(carpeta);
    assert.deepEqual(tomas.map((t) => t.fichero).sort(), ["entrada/voz.mp3", "generado/toma-1.wav", "generado/toma-2.wav", "salida/mezcla.wav"]);
    assert.deepEqual(tomas.filter((t) => t.clase === "song").map((t) => t.fichero), ["salida/mezcla.wav"]);
    const dos = tomas.find((t) => t.fichero === "generado/toma-2.wav")!;
    assert.equal(dos.segundos, 3);
    assert.equal(dos.clase, "take");
    assert.deepEqual(dos.linaje, { linaje: "toma.lineage.json", modulo: "ace-step", modelo: "", tarea: "lego", texto: "bass", semilla: 2, creada: "" });
    assert.equal(tomas.find((t) => t.fichero === "entrada/voz.mp3")!.linaje, null);
  } finally {
    rmSync(raiz, { recursive: true, force: true });
  }
});

test("Duplicate carries the ratings", () => {
  const { raiz, carpeta } = proyecto();
  try {
    anotarValoracion(carpeta, V("generado/toma-1.wav", "pass", "pass"));
    const copia = duplicarProyecto(raiz, "hard");
    assert.equal(leerValoraciones(join(raiz, "proyectos", copia.slug))["generado/toma-1.wav"]!.pidio, "pass");
  } finally {
    rmSync(raiz, { recursive: true, force: true });
  }
});
