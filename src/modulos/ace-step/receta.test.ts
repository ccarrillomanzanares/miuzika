import { test } from "node:test";
import assert from "node:assert/strict";

import { estimar, instruccionDe, leerResultado, letraPropuesta, MODELOS, modelosPara, motorDe, nombreDeArchivo, nombreLibre, parametrosParaEnviar, validarParametros, valoresDeModelo, type Parametros } from "./receta.ts";

const cancion = (cambios: Partial<Parametros> = {}): Parametros => ({
  tarea: "text2music",
  modelo: "acestep-v15-xl-turbo",
  instruccion: instruccionDe("text2music", null),
  prompt: "dark wave",
  letra: "[Instrumental]",
  idioma: "unknown",
  duracion: 60,
  bpm: null,
  tonalidad: "",
  compas: "",
  semilla: -1,
  variantes: 1,
  ...valoresDeModelo("text2music", "acestep-v15-xl-turbo"),
  fuerza: null,
  desde: null,
  hasta: null,
  pista: null,
  nombre: "toma",
  audio: null,
  silencio: null,
  referencia: null,
  ...cambios,
});

test("the reference travels only for the tasks that offer it", () => {
  const lego = cancion({ tarea: "lego", modelo: "acestep-v15-base", pista: "bass", silencio: 30, duracion: null, referencia: "entrada/ref.wav" });
  assert.equal(parametrosParaEnviar(lego).referencia, "entrada/ref.wav");
  assert.equal(parametrosParaEnviar(cancion({ referencia: "entrada/ref.wav" })).referencia, undefined);
  assert.equal(parametrosParaEnviar({ ...lego, tarea: "extract", modelo: "acestep-v15-base" }).referencia, undefined);
  assert.equal(parametrosParaEnviar({ ...lego, referencia: null }).referencia, undefined);
});

test("the text travels untouched: spaces, accents, quotes and line breaks", () => {
  const prompt = "  Canción \"oscura\" 'sucia' — niño $HOME `x` \\ \n fin  ";
  const letra = "\n[Verse]\n  ¿Quién?\t¡Nadie!  \n";
  const enviado = JSON.parse(JSON.stringify(parametrosParaEnviar(cancion({ prompt, letra })))) as Record<string, unknown>;
  assert.equal(enviado.prompt, prompt);
  assert.equal(enviado.letra, letra);
});

test("an empty field stays empty: no project tempo or key sneaks in", () => {
  const enviado = parametrosParaEnviar(cancion());
  assert.equal(enviado.bpm, null);
  assert.equal(enviado.tonalidad, "");
  assert.equal(enviado.compas, "");
});

test("too long a caption is refused, never cut", () => {
  assert.match(validarParametros(cancion({ prompt: "x".repeat(513) })) ?? "", /513 characters/);
  assert.equal(validarParametros(cancion({ prompt: "x".repeat(512) })), null);
});

test("a model that cannot do the task is refused and the ones that can are named", () => {
  const error = validarParametros(cancion({ tarea: "lego", pista: "drums", silencio: 30, modelo: "acestep-v15-xl-turbo" }));
  assert.match(error ?? "", /acestep-v15-xl-base or acestep-v15-base/);
});

test("the 30 model and task pairs of the README", () => {
  assert.equal(MODELOS.flatMap((m) => m.tareas).length, 30);
});

test("source tasks need a source, and silence counts only when asked for", () => {
  const lego = cancion({ tarea: "lego", modelo: "acestep-v15-xl-base", pista: "drums", duracion: null });
  assert.match(validarParametros(lego) ?? "", /needs a source/);
  assert.equal(validarParametros({ ...lego, silencio: 30 }), null);
  const enviado = parametrosParaEnviar({ ...lego, silencio: 30 });
  assert.equal(enviado.silencio, 30);
  assert.equal(enviado.audio, undefined);
  assert.equal(enviado.lm, "none");
});

test("an instrument outside the model's twelve is refused, not translated", () => {
  const lego = cancion({ tarea: "lego", modelo: "acestep-v15-xl-base", pista: "batería", silencio: 30, duracion: null });
  assert.match(validarParametros(lego) ?? "", /no track "batería"/);
});

test("only what the task uses travels", () => {
  const enviado = parametrosParaEnviar(cancion({ fuerza: 0.5, desde: 1, hasta: 2, pista: "drums", audio: "entrada/x.wav" }));
  for (const clave of ["fuerza", "desde", "hasta", "pista", "audio"]) assert.equal(enviado[clave], undefined, clave);
});

test("the lyrics proposed follow what was heard on 5-Nov", () => {
  assert.equal(letraPropuesta("extract", "vocals"), "");
  assert.equal(letraPropuesta("extract", "drums"), "[Instrumental]");
  assert.equal(letraPropuesta("lego", "vocals"), "[Instrumental]");
});

// Strings as upstream's generate_instruction builds them (task_utils.py at ca1e85f).
test("the instructions name the instrument as upstream does", () => {
  assert.equal(instruccionDe("lego", "guitar"), "Generate the GUITAR track based on the audio context:");
  assert.equal(instruccionDe("extract", "backing_vocals"), "Extract the BACKING_VOCALS track from the audio:");
  assert.equal(instruccionDe("lego", null), "Generate the track based on the audio context:");
  assert.equal(instruccionDe("complete", "drums, bass"), "Complete the input track with DRUMS | BASS:");
  assert.equal(instruccionDe("complete", null), "Complete the input track:");
});

test("names for a file and free names for a repeat", () => {
  assert.equal(nombreDeArchivo("Canción  nº 1!"), "Cancion-n-1");
  assert.equal(nombreLibre("x", new Set(["x", "x-2"])), "x-3");
  // The server's rule: a run "bajo" could write bajo-1.wav, and NTFS ignores case.
  assert.equal(nombreLibre("bajo", new Set(["bajo-1"])), "bajo-2");
  assert.equal(nombreLibre("toma", new Set(["Toma"])), "toma-2");
  assert.match(validarParametros(cancion({ nombre: "con espacio" })) ?? "", /becomes a file/);
});

test("the script's result line, or null when it did not get there", () => {
  const salida = 'log\n[generar_audio] RESULT {"files": ["a-1.wav", "a-2.wav"], "task": "text2music", "generate_s": 40.5}\n';
  assert.deepEqual(leerResultado(salida), { ficheros: ["a-1.wav", "a-2.wav"], tiempos: { generate_s: 40.5 } });
  assert.equal(leerResultado("Traceback"), null);
});

test("lego runs with shift 3 and ADG by default; ADG travels only when on", () => {
  assert.deepEqual(
    (({ shift, adg }) => ({ shift, adg }))(valoresDeModelo("lego", "acestep-v15-base")),
    { shift: 3, adg: true },
  );
  assert.deepEqual(
    (({ shift, adg }) => ({ shift, adg }))(valoresDeModelo("complete", "acestep-v15-xl-base")),
    { shift: 1, adg: false },
  );
  const lego = cancion({ tarea: "lego", modelo: "acestep-v15-base", pista: "bass", audio: "entrada/x.wav", duracion: null, ...valoresDeModelo("lego", "acestep-v15-base") });
  assert.equal(validarParametros(lego), null);
  assert.equal(parametrosParaEnviar(lego).adg, true);
  assert.equal(parametrosParaEnviar(lego).shift, 3);
  assert.equal("adg" in parametrosParaEnviar({ ...lego, adg: false }), false);
});

// ---- 29-Nov: the module asks where it runs. On the own server ACE-Step is acestep.cpp, with what is installed there.

const enServidor = (cambios: Partial<Parametros> = {}): Parametros =>
  cancion({ modelo: "acestep-v15-turbo", ...valoresDeModelo("text2music", "acestep-v15-turbo", "servidor"), ...cambios });

test("the own server offers the models and tasks acestep.cpp has there, the rented GPU all of them", () => {
  assert.deepEqual(modelosPara("text2music", "servidor").map((m) => m.nombre), ["acestep-v15-turbo", "acestep-v15-sft"]);
  assert.deepEqual(modelosPara("lego", "servidor"), []);
  assert.equal(modelosPara("text2music").length, MODELOS.length);
  assert.equal(modelosPara("text2music", "lambda").length, MODELOS.length);
  assert.equal(motorDe("servidor").script, "generar_acestep_cpp.py");
  assert.equal(motorDe(undefined).script, "generar_audio.py");
});

test("the own server refuses, with the reason, what it does not have", () => {
  assert.equal(validarParametros(enServidor(), "servidor"), null);
  assert.match(validarParametros(enServidor({ modelo: "acestep-v15-xl-turbo" }), "servidor") ?? "", /not among the models/);
  assert.match(validarParametros(enServidor({ lm: "acestep-5Hz-lm-1.7B" }), "servidor") ?? "", /not among the LMs/);
  const lego = enServidor({ tarea: "lego", modelo: "acestep-v15-base", pista: "bass", audio: "entrada/x.wav", duracion: null });
  assert.match(validarParametros(lego, "servidor") ?? "", /not set up for lego/);
  // The same recipes pass where they always did.
  assert.equal(validarParametros(lego), null);
  assert.equal(validarParametros(cancion()), null);
});

test("what acestep.cpp has no field for does not travel; on the rented GPU nothing changes", () => {
  const enviado = parametrosParaEnviar(enServidor({ adg: true }), "servidor");
  for (const clave of ["instruccion", "normalizar", "adg", "referencia", "silencio"]) assert.equal(clave in enviado, false, clave);
  assert.equal(enviado.prompt, "dark wave");
  assert.equal(enviado.lm, "acestep-5Hz-lm-4B");
  const antes = parametrosParaEnviar(cancion());
  assert.deepEqual(parametrosParaEnviar(cancion(), "lambda"), antes);
  assert.equal(antes.instruccion, instruccionDe("text2music", null));
  assert.equal(antes.normalizar, true);
});

test("the own server's estimate bills nothing and grows with length, steps and guidance", () => {
  const gpu = { encendida: false, precioHora: 1.29 };
  const corta = estimar(enServidor({ duracion: 30 }), gpu, 0, "servidor");
  assert.equal(corta.coste, null);
  // 20 s of sync + the 86 + 32 + 27 s measured for 30 s of turbo with the LM.
  assert.equal(Math.round(corta.segundos), 165);
  const sft = estimar(enServidor({ duracion: 30, modelo: "acestep-v15-sft", pasos: 50, guia: 7 }), gpu, 0, "servidor");
  assert.equal(Math.round(sft.segundos), 20 + 86 + 400 + 27);
  assert.notEqual(estimar(cancion(), gpu, 0).coste, null);
});

test("the caption and lyrics of a take go back as its lineage keeps them", async () => {
  const { promptDeLinaje } = await import("./receta.ts");
  const letra = "[Verse]\n  two  spaces\n";
  assert.deepEqual(promptDeLinaje({ recipe: { parametros: { prompt: " dark, raw ", letra } }, inputs: { prompt: "other", lyrics: "other" } }), { prompt: " dark, raw ", letra });
  // A lineage from before the recipe was kept.
  assert.deepEqual(promptDeLinaje({ inputs: { prompt: "old one", lyrics: "la la" } }), { prompt: "old one", letra: "la la" });
  assert.deepEqual(promptDeLinaje({ recipe: { parametros: { prompt: "no lyrics" } } }), { prompt: "no lyrics", letra: "" });
  assert.equal(promptDeLinaje({ recipe: { parametros: { modelo: "htdemucs_ft" } } }), null);
  assert.equal(promptDeLinaje(null), null);
});
