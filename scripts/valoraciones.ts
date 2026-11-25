/**
 * `npm run valoraciones`             prints which recipe works by the ear: the archive of rated takes, counted
 * `npm run valoraciones -- --leidas` marks the ratings given so far as read
 *
 * Two steps on purpose, as with the notes: ratings are marked read only after what they say has been taken to
 * ESTADO.md as verdicts. Counts with their N, never a "best" (src/core/informe-valoraciones.ts).
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { informe, ultimaValoracion, type FichaInforme } from "../src/core/informe-valoraciones.ts";
import { carpetaArchivo } from "../server/valoraciones-archivo.ts";

const archivo = carpetaArchivo(resolve(process.cwd(), "workspace"));
const marca = resolve(archivo, "leido.txt");

const fichas: FichaInforme[] = [];
const carpeta = resolve(archivo, "fichas");
if (existsSync(carpeta)) {
  for (const nombre of readdirSync(carpeta).filter((n) => n.endsWith(".json")).sort()) {
    try {
      fichas.push(JSON.parse(readFileSync(resolve(carpeta, nombre), "utf8")) as FichaInforme);
    } catch {
      console.error(`unreadable record, left out: ${nombre}`);
    }
  }
}

if (process.argv.includes("--leidas")) {
  const ultima = ultimaValoracion(fichas);
  mkdirSync(archivo, { recursive: true });
  writeFileSync(marca, `${ultima}\n`, "utf8");
  console.log(`Ratings up to ${ultima || "(none)"} marked as read (${marca}).`);
} else {
  const desde = existsSync(marca) ? readFileSync(marca, "utf8").trim() : "";
  console.log(informe(fichas, desde));
  console.log(`\n(${archivo})`);
}
