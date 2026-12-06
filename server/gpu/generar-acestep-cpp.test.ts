/** Bug 69 (2-Dec): what generar_acestep_cpp.py records as the threads a run used. Runs the script's function in Python. */

import { spawnSync } from "node:child_process";
import { test } from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";

const carpeta = resolve(import.meta.dirname, "../../workspace/gpu");
const python = ["python3", "python"].find((p) => spawnSync(p, ["--version"]).status === 0);

test("the threads used are read from acestep.cpp's own log lines, not from the machine", { skip: python ? false : "no Python here" }, () => {
  // As acestep.cpp at ed53caf prints them (src/backend.h), one line per model loaded.
  const registro = [
    "[Load] LM backend: CPU (CPU threads: 14)",
    "[Load] DiT backend: CPU (CPU threads: 14)",
    "[Load] VAE backend: CPU (CPU threads: 14)",
  ].join("\n");
  const codigo =
    "import json, sys; sys.path.insert(0, sys.argv[1]); import generar_acestep_cpp as g; " +
    "print(json.dumps([g.hilos_del_registro(sys.argv[2]), g.hilos_del_registro('nothing here'), g.hilos_del_registro('CPU threads: 8\\nCPU threads: 16')]))";
  const r = spawnSync(python!, ["-c", codigo, carpeta, registro], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), [[14], [], [8, 16]]);
});
