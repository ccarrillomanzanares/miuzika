/**
 * `npm run valoraciones`             prints which recipe works by the ear: the archive of rated takes, counted
 * `npm run valoraciones -- --leidas` marks as read the ratings the last report showed
 *
 * Two steps on purpose, as with the notes: ratings are marked read only after what they say has been taken to
 * ESTADO.md as verdicts. Counts with their N, never a "best" (src/core/informe-valoraciones.ts).
 *
 * Bug 62: `--leidas` used to read the archive again and mark its newest rating, so a take rated between the report
 * and `--leidas` (minutes apart: ESTADO.md is written in between) was marked read without ever being shown. Now the
 * report writes down the newest rating it showed (`visto.txt`), and `--leidas` marks that one.
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { informe, ultimaValoracion, type FichaInforme } from "../src/core/informe-valoraciones.ts";
import { carpetaArchivo } from "../server/valoraciones-archivo.ts";

const archivo = carpetaArchivo(resolve(process.cwd(), "workspace"));
const marca = resolve(archivo, "leido.txt");
const visto = resolve(archivo, "visto.txt");
const leer = (fichero: string): string => (existsSync(fichero) ? readFileSync(fichero, "utf8").trim() : "");

if (process.argv.includes("--leidas")) {
  if (!existsSync(visto)) {
    console.log("No report was printed yet: run `npm run valoraciones` first, so that what is marked as read is what was shown.");
  } else {
    const ultima = leer(visto);
    writeFileSync(marca, `${ultima}\n`, "utf8");
    console.log(`Ratings up to ${ultima || "(none)"} marked as read (${marca}).`);
  }
} else {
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
  console.log(informe(fichas, leer(marca)));
  console.log(`\n(${archivo})`);
  // Never older than what is already marked: a report over a smaller archive does not un-read anything.
  const ultima = [ultimaValoracion(fichas), leer(marca)].sort().pop() ?? "";
  mkdirSync(archivo, { recursive: true });
  writeFileSync(visto, `${ultima}\n`, "utf8");
}
