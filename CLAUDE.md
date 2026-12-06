# miuzika — instructions for Claude Code

Browser music workstation (openDAW in WASM) with generative modules and no LLM between the interface and the models. The
user writes in Spanish; the interface, code, comments and commits are in English. Since 6-Nov-2026 this is the only
miuzika: the old agent version was retired and its folder deleted after the pieces the user wanted were brought over.

Read `ESTADO.md` first: where we are and **what has been tested by ear** (the verdicts). It keeps no list of pending items.

Then run `npm run notas`: what the user wrote in the app's Note box (F2) since the last session, each with what the app was
showing at that moment (`.miuzika/notas.log`, outside git: their words stay there). Say how many there were and what
they say, write what follows from them in `ESTADO.md` as verdicts ("heard: PASS/FAIL" and the reason, never the literal
words), and only then mark them with `npm run notas -- --leidas`. No word about notes at the start of a session means this
step was skipped.

Then run `npm run valoraciones`: the takes and songs the user rated in the app (two axes: did what was asked, liked), counted by
module, model, task and each setting, with the reasons as written (`workspace/valoraciones/`, outside git: their words stay
there). The ratings are verdicts by ear: write what follows from the new ones in `ESTADO.md` (never the literal words), and only
then mark them with `npm run valoraciones -- --leidas`. It gives counts with their N, never a "best": do not draw one from few takes.

## How to work with the user

- They think one thing at a time and say when they want to think: **do not assume a decision**. "No lo sé" means
  undecided. When they ask for an opinion ("no hagas nada, dime"), give it and touch nothing.
- Only what they ask for: propose extra features, do not build them.
- No intermediary between the interface and the music model: the same order does the same thing, every time. No LLM in
  that path. That is why this project exists.
- Bugs are listed before they are fixed (`BUGS.md`).

## House rules

1. **Their ear decides.** Never claim something sounds good without them hearing it. Numbers and hypotheses, yes;
   arguing against their ear, no. "Measured" and "heard" are different states: say which.
2. **Do not reload the app without warning.** Touching `web/` reloads their tab and cuts what they are listening to.
3. **Secrets**: keys never reach the browser, the logs or the repo. They live in `.miuzika/proveedores.json` (git-ignored: the
   GPU account and the Hugging Face token) and `~/.ssh/`; do not print or copy them.
4. **Commit or push only when asked.** Commits in English, with the measured reason. Code comments too: why, with the
   data that justified it.
5. **The repository is public** (github.com/ccarrillomanzanares/miuzika, pushed as `master` → `main`): no personal names,
   quotes or details of the user's machine in commits, code or docs. Write "requested", "heard: pass", and the reason.
6. **Spending GPU money needs their go**, and a machine left on keeps billing: check and say so.

## Commands

```
npm run dev            # localhost:5180. The user runs it from their own terminal
npm run valoraciones   # which recipe works by the ear: the archive of rated takes, counted
npm run typecheck      # tsc --noEmit
npm run test:unit      # node --test for src/, web/, server/
npm test               # + openDAW contract (check.ts)
npm run build:web
git push origin master:main
```

Needs Python with numpy (`workspace/herramientas/`: waveform peaks, MIDI reading), ffmpeg on the PATH (MP3 export,
importing anything that is not a PCM WAV) and the GeneralUser GS `.sf2` in `workspace/catalogo/gm/` (git-ignored).

## Map

- `web/src/main.ts` — only the wiring. Its header lists the pieces: `sesion` (project, undo, autosave), `transporte`
  (play/stop, openDAW + long stems), `seleccion`, `importar`, `dialogo-proyectos`, `dialogo-nuevo`, `exportar`, `avisos`
  (the Log).
- `src/core/` — pure domain with tests: types, transactional ops, project, theory, MIDI export, instruments, the Pad's
  mapping (`pad.ts`) and loop (`bucle.ts`).
- `src/host/opendaw/` — miuzika project -> openDAW project.
- `src/modulos/`, `web/src/modulos/` — what generates material: ACE-Step, Stable Audio, MuLaCover, Demucs (GPU), Strudel
  (browser). A module reads the project and hands in audio or MIDI through `anfitrion.ts`; shared window pieces in
  `comun.ts`; nothing specific to a model lives outside its folder. Text is sent byte for byte.
- `web/src/privado/`, `server/privado/` — modules kept outside git (`.git/info/exclude`, see `ModuloPrivado` in
  `anfitrion.ts`). They exist only on this machine: never add them to a commit or name what they are in the repo.
- `web/src/pad.ts`, `server/api/pad.ts`, `workspace/herramientas/touchpad/` — the Pad: touchpad (Windows Precision
  Touchpad capture) and keyboard as instruments, with loop recording.
- `web/src/panel-efectos.ts`, `src/core/efectos.ts` — the effects of a track: the chain and one slider per parameter, drawn from
  `DEVICE_PARAMS`. A slider is written on the running engine as it moves (`syncMix` in `opendaw-engine.ts`) and committed on release.
- `web/src/a-midi.ts`, `server/api/transcribir.ts`, `workspace/herramientas/transcribir.py` — To MIDI (Basic Pitch, local).
- `web/src/gpu-barra.ts`, `server/api/gpu.ts`, `server/lambda.ts`, `server/gpu/`, `workspace/gpu/` — where a module runs: the rented GPU
  (`server/gpu/lambda.ts`) or a server of the user's own reached by ssh (`server/gpu/servidor.ts`: no boot, no cost, only the scripts
  that need no GPU). A window's "Run on" row sends `proveedor` with the run. ACE-Step there is `generar_acestep_cpp.py` (acestep.cpp,
  another generator: `MOTORES` in `src/modulos/ace-step/receta.ts` says what each place has).
- `web/src/nota.ts`, `server/api/notas.ts`, `server/notas.ts`, `scripts/notas.ts` — the Note box: an impression of the moment with its
  context (project, bar, selected tracks, the open windows and their fields, the chain of the open effects panel). Password
  fields are never read. `MIUZIKA_NOTAS=<file>` points a test server elsewhere, so a test never writes among the real notes.
- `web/src/valoraciones.ts`, `server/api/valoraciones.ts`, `server/valoraciones.ts`, `src/core/valoraciones.ts` — ratings of takes: two
  axes (did what was asked, liked) per audio file, in `proyectos/<p>/valoraciones.jsonl` beside the lineage, never in it. The mark on
  an audio track's head, and the Takes window (every audio file with its rating and lineage; delete with a question).
  `server/valoraciones-archivo.ts` — the archive outside the projects, `workspace/valoraciones/` (git-ignored): one record per rated
  take by the hash of its audio, with its lineage and licence, and a copy of the audio when it is liked PASS or So-so.
  `MIUZIKA_ARCHIVO=<folder>` points a test server elsewhere, so a test never writes among the real records.
- `web/src/reutilizar-prompt.ts`, `src/core/reutilizar.ts` — Reuse prompt: a take's text back in the form of the module that made
  it (the selection bar and Takes). Each module reads its own lineage (`promptDeLinaje` in its `receta.ts`); nothing runs from there.
- `web/src/modulos/analisis/`, `server/api/analisis.ts`, `src/modulos/analisis/`, `workspace/herramientas/analisis/` — Analyze: Essentia
  and Audiobox Aesthetics on a server reached by ssh (host kept in `.miuzika/proveedores.json`, never in the repo), results in the
  project's `analisis.json` and the archive record. Describes and flags; decides nothing.
- `web/src/ajustes.ts`, `server/api/ajustes.ts`, `server/config-proveedores.ts`, `src/core/proveedores-gpu.ts` — Settings: provider accounts, keys never
  back to the browser. `MIUZIKA_PROVEEDORES=<file>` points a test server elsewhere, so a test never touches the real keys.
- `server/` — the API as a Vite plugin: projects, audio, peaks, MIDI, GM SoundFont, GPU, Pad. It carries requests and decides nothing.
- `site/` — the landing at ccmai.org/miuzika (static; uploaded to the VPS by hand, see memory).
- `workspace/proyectos/` — projects, outside git. **Those are the user's.**
- Logs: `tmp/api.log`, one line per /api request; `tmp/gpu.log`, one per GPU step.

## Testing without their browser

Python Playwright + the installed Chrome, headless, with a temp profile: it does not touch their Chrome.
`p.chromium.launch_persistent_context(tempfile.mkdtemp(), channel="chrome", headless=True)`. Run a second server with
`npx vite --config vite.pruebas.config.ts` (port 5181 and its own dependency cache: a second server on the shared cache breaks the engine load of the app in use, bug 49), with `MIUZIKA_GPU=simulado` to run a module's path for free (real script, stand-ins for torch and
the model: it proves the path, not the music), never on 5180 while they use it, and close it afterwards: stopping the task leaves the
`node` child alive, so check the port. Test projects land in `workspace/proyectos/` and have to be removed by exact name,
never with a wildcard. To measure sound, tap what connects to the AudioContext destination with an AnalyserNode
(`add_init_script` patching `AudioNode.prototype.connect`). This measures; it does not listen.

## Traps

- `npm install` needs the lockfile: without it, duplicate `@opendaw` packages break the types.
- Do not link `node_modules` with a junction into a git worktree: `git worktree remove` deletes through it.
- `<button>.click()` from a script does not start openDAW (not a user gesture): use real clicks.
- A GET to a route that does not exist answers **200 with the app's page** (Vite's fallback): to check that a route
  is up, read its content type or body, never only the status (bug 53).
- Windows: a long inline shell command can fail with ENAMETOOLONG; write files with the Write tool.
- `node --test` runs TypeScript in strip-only mode: no parameter properties (`constructor(private x)`) in code a test imports.
