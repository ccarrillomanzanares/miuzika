/** Lambda Cloud as a ProveedorGpu: a thin wrapper over server/lambda.ts, no behaviour of its own. */

import { apagablesDe, apagar, comprobarConfig, ejecutarEnLambda, encender, estado, instancias, type ConfigLambda } from "../lambda.ts";
import type { ProveedorGpu } from "./proveedor.ts";

export function proveedorLambda(cfg: ConfigLambda): ProveedorGpu {
  return {
    id: "lambda",
    nombre: "Lambda Cloud",
    region: cfg.region,
    etiqueta: cfg.nombre,
    sinCoste: false,
    // 30 minutes, as before there was a second provider: a run that hangs must not bill for hours.
    segundosMaximos: 1800,
    // acestep.cpp is not installed on a rented instance: that script is the own server's.
    admite: (script) => script !== "generar_acestep_cpp.py",
    estado: () => estado(cfg),
    comprobar: () => comprobarConfig(cfg),
    encender: (aviso, senal) => encender(cfg, aviso, senal),
    apagables: async () => apagablesDe(await instancias(cfg), cfg.nombre),
    apagar: (id) => apagar(cfg, id),
    ejecutar: (p) => ejecutarEnLambda(cfg, p),
  };
}
