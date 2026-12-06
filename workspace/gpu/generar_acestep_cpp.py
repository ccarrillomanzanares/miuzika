"""ACE-Step 1.5 through acestep.cpp, on a machine without a GPU (requested 29-Nov-2026: a server of the user's own).

Not the same generator as generar_audio.py: acestep.cpp is a C++ implementation over ggml that reads quantised GGUF
weights. The same recipe does not give the same audio on both, so the lineage says which one made a take.

Same contract as the other scripts of this folder: cwd is the project folder on the machine, `--parametros <file>`
names a JSON recipe whose "parametros" are used as written, the outputs land in generado/ with a
`<name>.lineage.json`, and the last line printed is `RESULT {...}`.

Nothing is installed here: acestep.cpp has to be built on the machine already, with its models, in the folder
MIUZIKA_ACESTEP_CPP names (set by server/gpu/servidor.ts from Settings). This file needs only Python's own library,
so the system's python3 runs it.

What the recipe's values become (the request fields of acestep.cpp at ed53caf, read in its docs/ARCHITECTURE.md):
  prompt -> caption, letra -> lyrics, idioma -> vocal_language, duracion -> duration, bpm, tonalidad -> keyscale,
  compas -> timesignature, pasos -> inference_steps, guia -> guidance_scale, shift, semilla -> seed,
  fuerza -> audio_cover_strength, desde/hasta -> repainting_start/end, tarea -> task_type.
Not sent, because acestep.cpp has no such field: `instruccion` (it writes its own from the task) and `normalizar`.

Takes: with the LM, each take is its own LM pass (`lm_batch_size`), so each has its own plan of the song; without it,
the takes differ by seed alone (`synth_batch_size`, consecutive seeds).
"""

import glob
import hashlib
import json
import os
import random
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import wave
from pathlib import Path

REPO_URL = "https://github.com/ace-step/acestep.cpp"
# Without --src-audio: text2music. With it: the three tasks acestep.cpp's docs give to turbo and sft alike.
# lego, extract and complete need a base model there, which is not among the files this was written against.
TAREAS = ("text2music", "cover", "cover-nofsq", "repaint")
TAREAS_CON_LM = ("text2music",)

hijo = None


def log(texto):
    print(f"[generar_acestep_cpp] {texto}", flush=True)


def al_terminar(_senal, _marco):
    """Cancel in the app kills this script (pkill) or `timeout` does: the binary it started must not outlive it,
    since it would keep 8 threads of a shared machine busy for minutes."""
    if hijo is not None and hijo.poll() is None:
        hijo.terminate()
        try:
            hijo.wait(timeout=5)
        except subprocess.TimeoutExpired:
            hijo.kill()
    sys.exit(143)


def correr(cmd, registro):
    """Runs one binary with its output in a file: it prints thousands of lines, and the server keeps only the end
    of what this script prints, where RESULT has to be."""
    global hijo
    log("$ " + " ".join(str(c) for c in cmd))
    t0 = time.time()
    with open(registro, "ab") as f:
        hijo = subprocess.Popen([str(c) for c in cmd], stdout=f, stderr=subprocess.STDOUT)
        codigo = hijo.wait()
    hijo = None
    if codigo != 0:
        cola = Path(registro).read_text(encoding="utf-8", errors="replace").strip().split("\n")[-12:]
        sys.exit(f"{Path(cmd[0]).name} ended with exit {codigo}:\n" + "\n".join(cola))
    return round(time.time() - t0, 1)


def hilos_del_registro(texto):
    """The threads each binary says it used: its "[Load] ... (CPU threads: N)" lines. Bug 69, 2-Dec: the lineage kept
    the machine's CPU count (16) while acestep.cpp ran on 8, half of it, by its own rule (src/backend.h at ed53caf).
    A build patched to read ACE_THREADS says the number it took in the same line."""
    return sorted({int(n) for n in re.findall(r"CPU threads: (\d+)", texto)})


def sha256_de(ruta):
    h = hashlib.sha256()
    with open(ruta, "rb") as f:
        for trozo in iter(lambda: f.read(1 << 20), b""):
            h.update(trozo)
    return h.hexdigest()


def fichero_de_modelo(modelos, nombre):
    """`acestep-v15-turbo` -> the GGUF of that name in the models folder, whatever its quantisation. One only:
    two quantisations of the same model would make the choice silent."""
    candidatos = sorted(glob.glob(str(modelos / f"{nombre}-*.gguf")))
    if len(candidatos) == 0:
        hay = ", ".join(sorted(p.name for p in modelos.glob("*.gguf"))) or "no .gguf at all"
        sys.exit(f"no {nombre}-*.gguf in {modelos} (it has: {hay})")
    if len(candidatos) > 1:
        sys.exit(f"more than one file for {nombre} in {modelos}: {', '.join(Path(c).name for c in candidatos)}")
    return Path(candidatos[0])


def commit_de(carpeta):
    r = subprocess.run(["git", "-C", str(carpeta), "rev-parse", "--short", "HEAD"], capture_output=True, text=True)
    return r.stdout.strip() if r.returncode == 0 else "unknown"


def main():
    signal.signal(signal.SIGTERM, al_terminar)
    signal.signal(signal.SIGINT, al_terminar)
    signal.signal(signal.SIGHUP, al_terminar)

    ruta_receta = Path(sys.argv[sys.argv.index("--parametros") + 1])
    receta = json.loads(ruta_receta.read_text(encoding="utf-8"))
    p = receta["parametros"]
    raiz = Path(os.path.expanduser(os.environ.get("MIUZIKA_ACESTEP_CPP", "~/ace-step/acestep.cpp")))
    lm_bin, synth_bin, modelos = raiz / "build" / "ace-lm", raiz / "build" / "ace-synth", raiz / "models"
    for binario in (lm_bin, synth_bin):
        if not binario.exists():
            sys.exit(f"{binario} does not exist: acestep.cpp has to be built on this machine (Settings names its folder)")

    tarea = p["tarea"]
    if tarea not in TAREAS:
        sys.exit(f"acestep.cpp is not set up here for {tarea}: {', '.join(TAREAS)}")
    nombre = p["nombre"]
    tomas = int(p.get("variantes", 1))
    dit = fichero_de_modelo(modelos, p["modelo"])
    con_lm = tarea in TAREAS_CON_LM and p.get("lm", "none") != "none"
    lm = fichero_de_modelo(modelos, p["lm"]) if con_lm else None
    fuente = None
    if tarea != "text2music":
        if not p.get("audio") or not Path(p["audio"]).exists():
            sys.exit(f"{tarea} needs its source audio: {p.get('audio')} does not exist in {os.getcwd()}")
        fuente = {"path": p["audio"], "sha256": sha256_de(p["audio"]), "bytes": os.path.getsize(p["audio"])}

    # Drawn here and sent fixed, so the lineage keeps the seed that was used.
    semilla = int(p["semilla"]) if int(p["semilla"]) >= 0 else random.randrange(2**31 - 8)
    peticion = {
        "task_type": tarea,
        "caption": p["prompt"],
        "lyrics": p["letra"],
        "vocal_language": p["idioma"],
        "seed": semilla,
        "inference_steps": int(p["pasos"]),
        "guidance_scale": float(p["guia"]),
        "shift": float(p["shift"]),
        "synth_model": dit.name,
        # The app's tracks are PCM WAV; the default here is MP3 at 128 kbps.
        "output_format": "wav16",
    }
    if p.get("bpm") is not None:
        peticion["bpm"] = int(p["bpm"])
    if p.get("tonalidad"):
        peticion["keyscale"] = p["tonalidad"]
    if p.get("compas"):
        peticion["timesignature"] = p["compas"]
    if tarea == "text2music":
        peticion["duration"] = float(p["duracion"])
    if p.get("fuerza") is not None:
        peticion["audio_cover_strength"] = float(p["fuerza"])
    if tarea == "repaint":
        peticion["repainting_start"] = float(p["desde"])
        peticion["repainting_end"] = float(p["hasta"])
    if con_lm:
        peticion["lm_model"] = lm.name
        peticion["lm_batch_size"] = tomas
        # Left out, the LM draws a seed of its own on every run. Measured 29-Nov: the same recipe and seed twice
        # gave lm_seed 1948023660 and 782201167, and two different songs. Sent, so a repeat is a repeat.
        peticion["lm_seed"] = semilla
    else:
        peticion["synth_batch_size"] = tomas

    # Outside the project folder: everything new inside it is copied back to the laptop.
    trabajo = Path(tempfile.mkdtemp(prefix="miuzika-acestep-"))
    registro = trabajo / "salida.log"
    tiempos = {}
    try:
        base = trabajo / "peticion.json"
        base.write_text(json.dumps(peticion, ensure_ascii=False, indent=2), encoding="utf-8")
        hilos = os.cpu_count() or 0
        pedidos = os.environ.get("ACE_THREADS", "")
        log(f"CPU: {hilos} threads" + (f", {pedidos} asked (Settings)" if pedidos else "") + f" · {tarea} with {dit.name}" + (f" and {lm.name}" if lm else ", no LM") + f" · seed {semilla} · {tomas} take(s)")
        enriquecidas = [base]
        if con_lm:
            tiempos["lm_s"] = correr([lm_bin, "--models", modelos, "--request", base], registro)
            enriquecidas = sorted(pp for pp in trabajo.glob("peticion*.json") if pp != base)
            if len(enriquecidas) != tomas:
                sys.exit(f"the LM wrote {len(enriquecidas)} request(s) for {tomas} take(s)")
            log(f"LM done in {tiempos['lm_s']} s")
        cmd = [synth_bin, "--models", modelos, "--request", *enriquecidas]
        if fuente:
            cmd += ["--src-audio", os.path.abspath(p["audio"])]
        tiempos["synth_s"] = correr(cmd, registro)
        usados = hilos_del_registro(registro.read_text(encoding="utf-8", errors="replace"))
        log(f"threads used, as acestep.cpp says: {', '.join(map(str, usados)) or 'not said'}")
        # One number for the windows that print it: what the generation took, LM included.
        tiempos["generate_s"] = round(tiempos.get("lm_s", 0) + tiempos["synth_s"], 1)

        audios = sorted(trabajo.glob("*.wav"))
        if len(audios) != tomas:
            cola = registro.read_text(encoding="utf-8", errors="replace").strip().split("\n")[-8:]
            sys.exit(f"{len(audios)} audio file(s) written for {tomas} take(s):\n" + "\n".join(cola))
        salida = Path("generado")
        salida.mkdir(exist_ok=True)
        ficheros, planes = [], []
        for i, origen in enumerate(audios):
            destino = salida / (f"{nombre}.wav" if tomas == 1 else f"{nombre}-{i + 1}.wav")
            shutil.move(str(origen), str(destino))
            # What the model was given for this take: with the LM, the request it wrote; without, ours and seed + i.
            plan = json.loads(enriquecidas[i].read_text(encoding="utf-8")) if con_lm else dict(peticion, seed=semilla + i)
            with wave.open(str(destino), "rb") as w:
                tasa, segundos = w.getframerate(), round(w.getnframes() / w.getframerate(), 2)
            ficheros.append({"file": destino.name, "seed": plan.get("seed"), "sample_rate": tasa, "seconds": segundos})
            planes.append({k: v for k, v in plan.items() if k != "audio_codes"})
        primero = planes[0]
        linaje = {
            "schema": "org.miuzika.lineage/0.1",
            "kind": "generated-audio",
            "task": tarea,
            "recipe": receta,
            "generator": {
                "name": "ACE-Step 1.5", "implementation": "acestep.cpp", "license": "MIT", "repo": REPO_URL,
                "commit": commit_de(raiz), "dit": p["modelo"], "dit_file": dit.name,
                "lm": p["lm"] if con_lm else None, "lm_file": lm.name if lm else None,
            },
            "inputs": {
                "prompt": p["prompt"], "lyrics": p["letra"],
                "duration_s": p.get("duracion") if tarea == "text2music" else None,
                "bpm": p.get("bpm"), "keyscale": p.get("tonalidad"), "timesignature": p.get("compas"),
                "inference_steps": peticion["inference_steps"], "guidance_scale": peticion["guidance_scale"], "shift": peticion["shift"],
                "source_audio": fuente,
                "cover_strength": peticion.get("audio_cover_strength") if tarea.startswith("cover") else None,
                "range_s": [peticion["repainting_start"], peticion["repainting_end"]] if tarea == "repaint" else None,
                "lora": None,
            },
            # What the LM decided, as the Python generator's lineage names it; the window reads `bpm` for a new project.
            "lm_metadata": {k: primero.get(k) for k in ("bpm", "keyscale", "duration", "caption") if con_lm and k in primero},
            # Each take's request as it reached the synthesis, without the audio codes (thousands of numbers).
            "requests": planes,
            "outputs": ficheros,
            "hardware": {
                "gpu": "cpu", "cpu_count": hilos, "cpu_threads": usados[0] if len(usados) == 1 else (usados or None),
                "threads_asked": int(pedidos) if pedidos.isdigit() else None,
            },
            "timings": tiempos,
            "created_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        }
        (salida / f"{nombre}.lineage.json").write_text(json.dumps(linaje, indent=2, ensure_ascii=False), encoding="utf-8")
        log("RESULT " + json.dumps({"files": [f["file"] for f in ficheros], "task": tarea, **tiempos}))
    finally:
        shutil.rmtree(trabajo, ignore_errors=True)


if __name__ == "__main__":
    main()
