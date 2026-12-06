/**
 * The ACE-Step module, pure part: which models and tasks exist, what the form proposes, and
 * what the Review screen checks before spending GPU.
 *
 * The rule (the user, 6-Nov): no LLM touches what is sent, and nothing retouches it. `Parametros`
 * is the literal content sent to `workspace/gpu/generar_audio.py`: text is never trimmed,
 * truncated or filled in behind the person's back. A value the model needs is proposed here, in
 * sight on the Review screen, where it can be changed. An invalid value is refused with a
 * reason, never corrected.
 *
 * The tables come from `acestep/constants.py` and the README (read 4-Nov), not from a run: by
 * 6-Nov only 8 of these 30 model-task pairs had been heard (docs/PRUEBAS-ACESTEP-2026-11-04.md
 * in miuzika).
 */

export const TAREAS = ["text2music", "cover", "cover-nofsq", "repaint", "extract", "lego", "complete"] as const;
export type Tarea = (typeof TAREAS)[number];

const TAREAS_TURBO: readonly Tarea[] = ["text2music", "cover", "cover-nofsq", "repaint"];

export const PISTAS_MODELO = [
  "vocals", "backing_vocals", "drums", "percussion", "bass", "guitar",
  "keyboard", "synth", "strings", "brass", "woodwinds", "fx",
] as const;

/**
 * 0.6B left out on the user's word (8-Nov: "no usar 0.6B"): upstream offers it for low VRAM and the A10 has room.
 * `none` stays: text2music without the LM gave a good song by his ear (7-Nov, p08).
 */
export const LMS = ["acestep-5Hz-lm-4B", "acestep-5Hz-lm-1.7B", "none"] as const;

type Familia = "base" | "sft" | "turbo";

export interface Checkpoint {
  nombre: string;
  familia: Familia;
  tareas: readonly Tarea[];
}

export const MODELOS: readonly Checkpoint[] = [
  { nombre: "acestep-v15-xl-turbo", familia: "turbo", tareas: TAREAS_TURBO },
  { nombre: "acestep-v15-xl-sft", familia: "sft", tareas: TAREAS_TURBO },
  { nombre: "acestep-v15-xl-base", familia: "base", tareas: TAREAS },
  { nombre: "acestep-v15-turbo", familia: "turbo", tareas: TAREAS_TURBO },
  { nombre: "acestep-v15-sft", familia: "sft", tareas: TAREAS_TURBO },
  { nombre: "acestep-v15-base", familia: "base", tareas: TAREAS },
];

/**
 * What ACE-Step is in each place a run can go (requested 29-Nov: the module asks where it runs). On the rented GPU
 * it is upstream's Python, with every model. On a server of the user's own it is acestep.cpp, a C++ implementation
 * reading quantised GGUF files: another generator, so the same recipe does not give the same audio, and it has only
 * what is installed there. `modelos` and `lms` are the files of the first such server (turbo, sft and the 4B LM);
 * a model missing on another machine is refused by the script with the list of what it has.
 * Its docs give text2music, cover and repaint to turbo and sft; lego, extract and complete ask for a base model.
 */
export interface Motor {
  /** The script of workspace/gpu/ that runs it. */
  script: string;
  nombre: string;
  modelos: readonly string[];
  lms: readonly string[];
  tareas: readonly Tarea[];
  /** Fields of the recipe this generator has no place for: not shown on Review and not sent. */
  sinCampos: readonly (keyof Parametros)[];
}

export const MOTORES: Record<"lambda" | "servidor", Motor> = {
  lambda: {
    script: "generar_audio.py",
    nombre: "ACE-Step 1.5 (Python)",
    modelos: ["acestep-v15-xl-turbo", "acestep-v15-xl-sft", "acestep-v15-xl-base", "acestep-v15-turbo", "acestep-v15-sft", "acestep-v15-base"],
    lms: ["acestep-5Hz-lm-4B", "acestep-5Hz-lm-1.7B", "none"],
    tareas: TAREAS,
    sinCampos: [],
  },
  servidor: {
    script: "generar_acestep_cpp.py",
    nombre: "acestep.cpp (GGUF, on CPU)",
    modelos: ["acestep-v15-turbo", "acestep-v15-sft"],
    lms: ["acestep-5Hz-lm-4B", "none"],
    tareas: TAREAS_TURBO,
    sinCampos: ["instruccion", "normalizar", "adg", "referencia", "silencio"],
  },
};

/** An unknown or absent provider is the rented GPU: every recipe from before there were two. */
export function motorDe(proveedor: string | undefined): Motor {
  return proveedor === "servidor" ? MOTORES.servidor : MOTORES.lambda;
}

export function modelosPara(tarea: Tarea, proveedor?: string): Checkpoint[] {
  const motor = motorDe(proveedor);
  return MODELOS.filter((m) => m.tareas.includes(tarea) && motor.tareas.includes(tarea) && motor.modelos.includes(m.nombre));
}

/** What the script receives, name by name. `null` = not sent as a value. */
export interface Parametros {
  tarea: Tarea;
  modelo: string;
  instruccion: string;
  prompt: string;
  letra: string;
  idioma: string;
  /** Seconds; only text2music, the other tasks last what their source lasts. */
  duracion: number | null;
  bpm: number | null;
  tonalidad: string;
  compas: string;
  /** -1 = random. */
  semilla: number;
  variantes: number;
  pasos: number;
  guia: number;
  shift: number;
  lm: string;
  normalizar: boolean;
  fuerza: number | null;
  desde: number | null;
  hasta: number | null;
  pista: string | null;
  nombre: string;
  /** Source: a WAV in the project folder... */
  audio: string | null;
  /** ...or this many seconds of silence, created on the instance. */
  silencio: number | null;
  /**
   * A WAV in the project folder whose sound to aim for: ACE-Step's `reference_audio`. The window no
   * longer offers it (removed 7-Nov evening, see ventana.ts); kept so the script and old recipes agree.
   */
  referencia: string | null;
  /**
   * Adaptive Dual Guidance (`use_adg`, base models only). Sent only when true. On by default for lego since 15-Nov:
   * the only lego takes heard to fit their source were made with it and shift 3.
   */
  adg?: boolean;
}

/**
 * The instruction ACE-Step builds for each task: TASK_INSTRUCTIONS in `acestep/constants.py`
 * filled the way `generate_instruction` in `acestep/core/generation/handler/task_utils.py` fills
 * it (both read at `ca1e85f`, 7-Nov): track names upper-cased, and `complete` joins them with
 * " | ". Until 7-Nov this sent lowercase and ", "; measured 7-Nov, the capitals change the audio
 * (correlation 0.79-0.89 against 0.97-0.99 for a plain repeat) but did not improve the guitar by
 * ear. Matching upstream is about sending what the model was trained on, not a sound promise.
 */
export function instruccionDe(tarea: Tarea, pista: string | null): string {
  const pistas = (pista ?? "").split(",").map((p) => p.trim().toUpperCase()).filter(Boolean);
  switch (tarea) {
    case "text2music":
      return "Fill the audio semantic mask based on the given conditions:";
    case "repaint":
      return "Repaint the mask area based on the given conditions:";
    case "cover":
    case "cover-nofsq":
      return "Generate audio semantic tokens based on the given conditions:";
    case "extract":
      return pistas[0] ? `Extract the ${pistas[0]} track from the audio:` : "Extract the track from the audio:";
    case "lego":
      return pistas[0] ? `Generate the ${pistas[0]} track based on the audio context:` : "Generate the track based on the audio context:";
    case "complete":
      return pistas.length > 0 ? `Complete the input track with ${pistas.join(" | ")}:` : "Complete the input track:";
  }
}

/**
 * Lyrics proposed when the field is left empty. Measured and heard 5-Nov: a vocal extract with
 * "[Instrumental]" rebuilt the source and with "" came out voice-only; other stems keep
 * "[Instrumental]", which describes their target.
 */
export function letraPropuesta(tarea: Tarea, pista: string | null): string {
  const vocal = pista === "vocals" || pista === "backing_vocals";
  return tarea === "extract" && vocal ? "" : "[Instrumental]";
}

/** The values each family was run with on 5-Nov, shown and editable on the Review screen. */
export function valoresDeModelo(tarea: Tarea, modelo: string, proveedor?: string): Pick<Parametros, "pasos" | "guia" | "shift" | "lm" | "normalizar" | "adg"> {
  const familia = MODELOS.find((m) => m.nombre === modelo)?.familia ?? "turbo";
  const sin = motorDe(proveedor).sinCampos;
  // The same proposals wherever it runs, so a take can be compared across the two; what a generator has no field
  // for is left off.
  if (sin.includes("normalizar")) {
    return {
      pasos: familia === "turbo" ? 8 : 50,
      guia: familia === "turbo" ? 1 : 7,
      shift: familia === "turbo" ? 3 : 1,
      adg: false,
      lm: tarea === "text2music" ? "acestep-5Hz-lm-4B" : "none",
      normalizar: false,
    };
  }
  return {
    pasos: familia === "turbo" ? 8 : 50,
    guia: familia === "turbo" ? 1 : 7,
    // Lego: shift 3 and ADG, as upstream's own interface runs it (its default shift is 3, its guide recommends ADG on
    // base models). Heard 15-Nov over one clean guitar at 122 BPM: bass and drums that fit it in 2 of 3 takes each.
    // With shift 1 and no ADG (7-Nov) lego's takes were uneven; the two were not compared on the same source.
    shift: familia === "turbo" || tarea === "lego" ? 3 : 1,
    adg: tarea === "lego",
    // 4B by default since 8-Nov. Heard, same recipe and seed: xl-sft + 4B (q01) "muy buena", the best take so far,
    // against xl-sft + 1.7B (p10) "de baile, de rave"; 2 of 4 xl-sft + 4B takes passed. It fit the A10 (11.3 GB peak).
    lm: tarea === "text2music" ? "acestep-5Hz-lm-4B" : "none",
    // Measured 5-Nov: normalised stems and covers all peaked at -1 dBFS whatever their source.
    normalizar: tarea === "text2music",
  };
}

/** Which Review fields apply to a task: the others are not shown and not sent. */
export function camposDe(tarea: Tarea): { duracion: boolean; fuerza: boolean; rango: boolean; pista: boolean; fuente: boolean; lm: boolean; referencia: boolean } {
  return {
    // Upstream takes it for every task; offered where a style to aim for makes sense (the user, 7-Nov:
    // the punk bass). Extract pulls out what is already there: a style has nothing to do.
    referencia: tarea !== "text2music" && tarea !== "extract",
    duracion: tarea === "text2music",
    fuerza: tarea === "cover" || tarea === "cover-nofsq",
    rango: tarea === "repaint" || tarea === "lego",
    pista: tarea === "extract" || tarea === "lego" || tarea === "complete",
    fuente: tarea !== "text2music",
    lm: tarea === "text2music",
  };
}

/** Refuses with a reason; never corrects. Null = it can run. */
export function validarParametros(p: Parametros, proveedor?: string): string | null {
  if (!TAREAS.includes(p.tarea)) return `Unknown task "${String(p.tarea)}".`;
  const motor = motorDe(proveedor);
  if (!motor.tareas.includes(p.tarea)) return `${motor.nombre} is not set up for ${p.tarea}: it does ${motor.tareas.join(", ")}. Run it on the rented GPU.`;
  const modelo = MODELOS.find((m) => m.nombre === p.modelo);
  if (!modelo) return `Unknown model "${p.modelo}".`;
  if (!motor.modelos.includes(p.modelo)) return `${p.modelo} is not among the models of ${motor.nombre}: ${motor.modelos.join(", ")}.`;
  if (!modelo.tareas.includes(p.tarea)) {
    return `${p.modelo} cannot do ${p.tarea}: use ${modelosPara(p.tarea, proveedor).map((m) => m.nombre).join(" or ")}.`;
  }
  if (p.nombre.trim() === "") return "The take needs a name.";
  if (!/^[A-Za-z0-9._-]+$/.test(p.nombre)) return `The name "${p.nombre}" becomes a file: use only letters, digits, dot, dash and underscore.`;
  if (p.prompt.length > 512) return `The caption has ${p.prompt.length} characters; the model takes 512 at most.`;
  if (p.tarea !== "extract" && p.prompt.trim() === "") return `${p.tarea} needs a caption.`;
  const campos = camposDe(p.tarea);
  if (campos.duracion && !(p.duracion !== null && p.duracion >= 10 && p.duracion <= 600)) return "The duration has to be between 10 and 600 s.";
  if (campos.fuente && !p.audio && !p.silencio) return `${p.tarea} needs a source.`;
  if (p.silencio !== null && !(p.silencio > 0 && p.silencio <= 600)) return "The silence has to be between 0 and 600 s.";
  if (campos.fuerza && !(p.fuerza !== null && p.fuerza >= 0 && p.fuerza <= 1)) return "The cover strength has to be between 0 and 1.";
  if (p.tarea === "repaint" && !(p.desde !== null && p.hasta !== null && p.hasta > p.desde && p.desde >= 0)) return "Repaint needs a range: from and to, in seconds.";
  if (campos.pista) {
    const pistas = (p.pista ?? "").split(",").map((x) => x.trim()).filter(Boolean);
    if (p.tarea !== "complete" && pistas.length !== 1) return `${p.tarea} needs one instrument.`;
    const malas = pistas.filter((x) => !(PISTAS_MODELO as readonly string[]).includes(x));
    if (malas.length > 0) return `The model has no track "${malas.join('", "')}": ${PISTAS_MODELO.join(", ")}.`;
  }
  if (p.bpm !== null && !(p.bpm >= 30 && p.bpm <= 300)) return "The BPM has to be between 30 and 300.";
  if (!(Number.isInteger(p.variantes) && p.variantes >= 1 && p.variantes <= 8)) return "Takes: an integer from 1 to 8.";
  if (!(Number.isInteger(p.semilla) && p.semilla >= -1)) return "Seed: a whole number, or -1 for random.";
  if (!(Number.isInteger(p.pasos) && p.pasos >= 1 && p.pasos <= 200)) return "Steps: an integer from 1 to 200.";
  if (!(Number.isFinite(p.guia) && p.guia >= 0 && p.guia <= 30)) return "Guidance: a number from 0 to 30.";
  if (!(Number.isFinite(p.shift) && p.shift >= 0 && p.shift <= 10)) return "Shift: a number from 0 to 10.";
  if (!(LMS as readonly string[]).includes(p.lm)) return `Unknown LM "${p.lm}".`;
  if (camposDe(p.tarea).lm && !motor.lms.includes(p.lm)) return `${p.lm} is not among the LMs of ${motor.nombre}: ${motor.lms.join(", ")}.`;
  return null;
}

/**
 * Reuse prompt (requested 1-Dec): the caption and lyrics a take was made with, as its lineage keeps them, to go back
 * into the form byte for byte. The recipe first (what the form sent); a lineage older than the recipe has them under
 * `inputs`. Null: this lineage has no caption.
 */
export function promptDeLinaje(linaje: unknown): { prompt: string; letra: string } | null {
  const objeto = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {});
  const l = objeto(linaje);
  const parametros = objeto(objeto(l.recipe).parametros);
  const entradas = objeto(l.inputs);
  const prompt = typeof parametros.prompt === "string" ? parametros.prompt : entradas.prompt;
  if (typeof prompt !== "string") return null;
  const letra = typeof parametros.letra === "string" ? parametros.letra : entradas.lyrics;
  return { prompt, letra: typeof letra === "string" ? letra : "" };
}

/** The file the script reads. Only what applies to the task travels, each value as it is. */
export function parametrosParaEnviar(p: Parametros, proveedor?: string): Record<string, unknown> {
  const sin = motorDe(proveedor).sinCampos;
  const todo = parametrosCompletos(p);
  for (const clave of sin) delete todo[clave];
  return todo;
}

function parametrosCompletos(p: Parametros): Record<string, unknown> {
  const campos = camposDe(p.tarea);
  const salida: Record<string, unknown> = {
    tarea: p.tarea,
    modelo: p.modelo,
    instruccion: p.instruccion,
    prompt: p.prompt,
    letra: p.letra,
    idioma: p.idioma,
    bpm: p.bpm,
    tonalidad: p.tonalidad,
    compas: p.compas,
    semilla: p.semilla,
    variantes: p.variantes,
    pasos: p.pasos,
    guia: p.guia,
    shift: p.shift,
    lm: campos.lm ? p.lm : "none",
    normalizar: p.normalizar,
    nombre: p.nombre,
  };
  if (campos.duracion) salida.duracion = p.duracion;
  if (campos.fuerza) salida.fuerza = p.fuerza;
  if (campos.rango && p.desde !== null) salida.desde = p.desde;
  if (campos.rango && p.hasta !== null) salida.hasta = p.hasta;
  if (campos.pista && p.pista) salida.pista = p.pista;
  if (campos.fuente && p.silencio) salida.silencio = p.silencio;
  else if (campos.fuente && p.audio) salida.audio = p.audio;
  if (campos.referencia && p.referencia) salida.referencia = p.referencia;
  if (p.adg) salida.adg = true;
  return salida;
}

/**
 * A free name for a take: the base if free, or with -2, -3... "Free" is the server's rule (server/nombres-toma.ts): no
 * name in use equal to it, or starting with it plus "-", without case, because a run named `x` can write `x-1.wav`,
 * `x-drums.wav`… Proposing a name the server then refuses would only move the error to Run.
 */
export function nombreLibre(base: string, ocupados: ReadonlySet<string>): string {
  const usados = [...ocupados].map((o) => o.toLowerCase());
  const ocupado = (nombre: string): boolean => {
    const n = nombre.toLowerCase();
    return usados.some((u) => u === n || u.startsWith(`${n}-`));
  };
  let nombre = base;
  for (let n = 2; ocupado(nombre); n += 1) nombre = `${base}-${n}`;
  return nombre;
}

/** A name that passes `validarParametros`, proposed from what the person wrote. */
export function nombreDeArchivo(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

export interface Estimacion {
  segundos: number;
  coste: number | null;
  detalle: string[];
}

/**
 * What a run should cost, from what was measured on an A10 on 4 and 5-Nov: a guide, not a promise.
 * Boot 231-284 s, install 19 s, ~110 kB/s up, model load 4-39 s, LM load + run 26-85 s; generation
 * per second of audio: turbo 12.5 s / 210 s, base and sft 70 s / 210 s, per batch.
 */
export function estimar(p: Parametros, gpu: { encendida: boolean; precioHora: number | null }, bytesFuente: number, proveedor?: string): Estimacion {
  // bytesFuente counts everything that goes up: source and reference.
  const detalle: string[] = [];
  let segundos = 0;
  const suma = (s: number, texto: string): void => {
    segundos += s;
    detalle.push(`${texto} ~${formatoDuracion(s)}`);
  };
  if (proveedor === "servidor") {
    // Measured 29-Nov on 16 CPU threads, 30 s of turbo with the 4B LM: LM 86 s, 8 steps 32 s, decoding 27 s.
    // Taken as proportional to the length; guidance above 1 runs the model twice per step. Nothing is billed.
    const audio = p.duracion ?? 60;
    if (bytesFuente > 0) suma(bytesFuente / 110_000, `upload ${(bytesFuente / 1048576).toFixed(0)} MB`);
    suma(20, "sync");
    if (camposDe(p.tarea).lm && p.lm !== "none") suma((86 / 30) * audio * p.variantes, "LM");
    suma((32 / 30) * audio * (p.pasos / 8) * (p.guia > 1 ? 2 : 1) * p.variantes, "steps");
    suma((27 / 30) * audio * p.variantes, "decoding");
    return { segundos, coste: null, detalle };
  }
  if (!gpu.encendida) suma(280, "boot + install");
  if (bytesFuente > 0) suma(bytesFuente / 110_000, `upload ${(bytesFuente / 1048576).toFixed(0)} MB`);
  suma(60, "sync");
  suma(30, "model load");
  if (camposDe(p.tarea).lm && p.lm !== "none") suma(70, "LM");
  const familia = MODELOS.find((m) => m.nombre === p.modelo)?.familia ?? "turbo";
  const porSegundo = (familia === "turbo" ? 12.5 / 210 : 70 / 210) * (p.pasos / (familia === "turbo" ? 8 : 50));
  const audio = p.duracion ?? p.silencio ?? 60;
  suma(porSegundo * audio * p.variantes, "generation");
  return {
    segundos,
    coste: gpu.precioHora === null ? null : (segundos / 3600) * gpu.precioHora,
    detalle,
  };
}

export function formatoDuracion(segundos: number): string {
  const s = Math.max(1, Math.round(segundos));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, "0")} s`;
}

/** Reads the `RESULT {...}` line the script prints last; null if it did not get that far. */
export function leerResultado(salida: string): { ficheros: string[]; tiempos: Record<string, number> } | null {
  const ultima = salida.split("\n").filter((l) => l.includes("RESULT {")).at(-1);
  if (!ultima) return null;
  try {
    const json = JSON.parse(ultima.slice(ultima.indexOf("{"))) as Record<string, unknown>;
    const ficheros = Array.isArray(json.files) ? json.files.map(String) : [];
    if (ficheros.length === 0) return null;
    const tiempos: Record<string, number> = {};
    for (const [clave, valor] of Object.entries(json)) if (typeof valor === "number") tiempos[clave] = valor;
    return { ficheros, tiempos };
  } catch {
    return null;
  }
}
