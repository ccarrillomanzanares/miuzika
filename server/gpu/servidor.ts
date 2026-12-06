/**
 * A server of the user's own, reached by ssh, as a ProveedorGpu (requested 29-Nov: a module asks where it runs).
 *
 * The same path as a rented instance (server/lambda.ts: upload, run, bring the new files back) without the boot:
 * nothing is started, stopped or billed. It needs no GPU, so it only takes the scripts written to run without one
 * (`SCRIPTS`): ACE-Step through acestep.cpp, already installed on the machine, and Stable Audio on CPU.
 *
 * The machine is named by an ssh name; its key stays in ~/.ssh and is never read here. The name lives in
 * `.miuzika/proveedores.json` (outside git: the repository names no machine). Everything the app writes there goes
 * under `REMOTO`, one folder, because the machine is shared with other things.
 */

import { comprobarSsh, ejecutarEnMaquina, sshControl, type DestinoSsh } from "../lambda.ts";
import type { EstadoGpu, ProveedorGpu } from "./proveedor.ts";

export interface ConfigServidor {
  /** As `ssh` takes it: an alias of ~/.ssh/config, or user@host. */
  host: string;
  /** Where acestep.cpp is on that machine, relative to its home. */
  acestep: string;
  /**
   * CPU threads a run may use; null = each program's own. Requested 2-Dec: acestep.cpp at ed53caf takes half of what
   * the machine shows (`backend_cpu_n_threads`, src/backend.h), 8 on a 16-vCPU server with one thread per core.
   */
  hilos?: number | null;
}

/** Under the remote home: the replicated workspace (`trabajo/`) and what the scripts install (`generadores/`). */
const REMOTO = "miuzika-gpu";

/**
 * A run may last this long. Measured 29-Nov on 16 CPU threads: 30 s of ACE-Step turbo took 2 min 25 s, and the
 * 50 steps of sft are six times the 8 of turbo, so a 4-minute song does not fit Lambda's 30 minutes.
 */
const SEGUNDOS_MAXIMOS = 3 * 3600;

const SCRIPTS = new Set(["generar_acestep_cpp.py", "generar_stableaudio.py"]);

/** The same rule as the Analyze module's host (src/modulos/analisis/analisis.ts): it cannot be read as an ssh option. */
const hostValido = (host: string): boolean => /^[A-Za-z0-9_][A-Za-z0-9._@-]{0,99}$/.test(host);
const carpetaValida = (carpeta: string): boolean => /^[A-Za-z0-9_][A-Za-z0-9._/-]{0,199}$/.test(carpeta) && !carpeta.split("/").includes("..");

/** Empty = each program's own; else a whole number, since it goes into the command line of every run. */
function hilosDe(texto: string): number | null | undefined {
  if (texto === "") return null;
  if (!/^\d{1,3}$/.test(texto)) return undefined;
  const n = Number(texto);
  return n >= 1 && n <= 256 ? n : undefined;
}

export function configServidorDesdeEnv(env: Record<string, string>): { cfg: ConfigServidor | null; faltan: string[] } {
  const host = (env.SERVIDOR_SSH_HOST ?? "").trim();
  const acestep = (env.SERVIDOR_ACESTEP ?? "ace-step/acestep.cpp").trim().replace(/^~\//, "").replace(/\/+$/, "");
  const hilos = hilosDe((env.SERVIDOR_HILOS ?? "").trim());
  const faltan: string[] = [];
  if (!host) faltan.push("SERVIDOR_SSH_HOST");
  else if (!hostValido(host)) faltan.push("SERVIDOR_SSH_HOST (an ssh name: an alias of ~/.ssh/config, or user@host)");
  if (!carpetaValida(acestep)) faltan.push("SERVIDOR_ACESTEP (a plain folder path under the home folder)");
  if (hilos === undefined) faltan.push("SERVIDOR_HILOS (a whole number from 1 to 256, or empty)");
  return faltan.length > 0 ? { cfg: null, faltan } : { cfg: { host, acestep, hilos: hilos ?? null }, faltan: [] };
}

/**
 * What every run there gets in its environment. ACE_THREADS is read by acestep.cpp's `backend_cpu_n_threads` once
 * patched to (an upstream build ignores it and keeps half the CPUs); MIUZIKA_HILOS by our Python scripts.
 */
export function entornoServidor(cfg: ConfigServidor): Record<string, string> {
  const entorno: Record<string, string> = { MIUZIKA_ACESTEP_CPP: `~/${cfg.acestep}`, MIUZIKA_GENERADORES: `~/${REMOTO}/generadores` };
  if (cfg.hilos) Object.assign(entorno, { ACE_THREADS: String(cfg.hilos), MIUZIKA_HILOS: String(cfg.hilos) });
  return entorno;
}

export function proveedorServidor(cfg: ConfigServidor): ProveedorGpu {
  const destino: DestinoSsh = { sshKey: "", usuario: "", remoto: `${REMOTO}/trabajo` };
  const estado = async (): Promise<EstadoGpu> => ({
    configurado: true,
    instancias: [],
    ssh: await comprobarSsh(),
    precioHora: 0,
    tipo: "CPU",
    // Never "on": the header's counter and its Off button are for machines that bill.
    fase: "apagada",
    activo: false,
    desde: null,
    arranque: null,
    gastado: 0,
    moneda: "USD",
    proveedor: "servidor",
  });
  return {
    id: "servidor",
    nombre: "Own server",
    region: cfg.host,
    etiqueta: cfg.host,
    sinCoste: true,
    segundosMaximos: SEGUNDOS_MAXIMOS,
    admite: (script) => SCRIPTS.has(script),
    estado,
    comprobar: async () => {
      const programa = await comprobarSsh();
      const salida = [{ que: "ssh program", ok: programa.ok, detalle: programa.detalle }];
      if (!programa.ok) return salida;
      const r = await sshControl(
        destino,
        cfg.host,
        `nproc; cd ~/${cfg.acestep} 2>/dev/null && test -x build/ace-lm && test -x build/ace-synth && ls models | grep -c '\\.gguf$'`,
      );
      const lineas = r.salida.trim().split("\n");
      const alcanzado = /^\d+$/.test(lineas[0] ?? "");
      salida.push({
        que: "Server",
        ok: alcanzado,
        detalle: alcanzado ? `reached, ${lineas[0]} CPU threads` : `not reached: ${r.errores.trim().split("\n").slice(-2).join(" ") || `exit ${r.codigo}`}`,
      });
      if (alcanzado) {
        const modelos = r.codigo === 0 ? Number(lineas[1] ?? 0) : 0;
        salida.push({
          que: "acestep.cpp",
          ok: modelos > 0,
          detalle: modelos > 0 ? `built, ${modelos} model file(s) in ~/${cfg.acestep}/models` : `no built acestep.cpp with models in ~/${cfg.acestep}: ACE-Step cannot run there (Stable Audio installs itself on its first run)`,
        });
      }
      return salida;
    },
    encender: async () => ({ id: cfg.host, ip: cfg.host, reutilizada: true }),
    apagables: async () => [],
    apagar: async () => ({ apagada: false, segundos: 0 }),
    ejecutar: (p) =>
      ejecutarEnMaquina(
        destino,
        { id: cfg.host, ip: cfg.host, nota: "own server" },
        { ...p, entorno: { ...p.entorno, ...entornoServidor(cfg) } },
      ),
  };
}
