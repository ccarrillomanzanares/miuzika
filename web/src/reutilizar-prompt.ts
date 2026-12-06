/**
 * Reuse prompt (requested 1-Dec): with one audio track selected, or from a row of Takes, open the window of the module
 * that made that take with its text already in the form. Decided the same day: only the module that made the take (a
 * text does not mean the same to two models), and the window is left open for the person to send through Review; nothing
 * runs from here.
 *
 * This file only finds the take and its lineage and hands both to the module; what a module reads from its own lineage
 * lives in its folder (`ModuloConPrompt`). A track that plays takes of several runs asks which one.
 */

import { carpetaDeProyecto } from "../../src/core/project.ts";
import { tomasReutilizables, type TomaListada, type TomaReutilizable } from "../../src/core/reutilizar.ts";
import { ficherosDePista } from "../../src/core/valoraciones.ts";
import { rutaEnProyecto } from "./audio-store.ts";
import type { Avisos } from "./avisos.ts";
import type { ModuloConPrompt } from "./modulos/anfitrion.ts";
import { esc } from "./modulos/comun.ts";
import type { Sesion } from "./sesion.ts";

const mensajeDe = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export class ReutilizarPrompt {
  private readonly sesion: Sesion;
  private readonly avisos: Avisos;
  private readonly modulo: (id: string) => Partial<ModuloConPrompt> | undefined;
  private readonly dialogo: HTMLDialogElement;
  private candidatas: TomaReutilizable[] = [];

  constructor(d: { sesion: Sesion; avisos: Avisos; modulo: (id: string) => Partial<ModuloConPrompt> | undefined }) {
    this.sesion = d.sesion;
    this.avisos = d.avisos;
    this.modulo = d.modulo;
    this.dialogo = document.createElement("dialog");
    this.dialogo.className = "dialogo reutilizar";
    document.body.append(this.dialogo);
    this.dialogo.addEventListener("click", (e) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>("[data-cerrar], [data-toma]");
      if (!el) return;
      this.dialogo.close();
      const toma = el.dataset.toma !== undefined ? this.candidatas[Number(el.dataset.toma)] : undefined;
      if (toma) void this.deToma(toma);
    });
  }

  /** Whether takes of this module can give their text back to its form. */
  puede(modulo: string): boolean {
    return typeof this.modulo(modulo)?.reutilizarPrompt === "function";
  }

  /** From the selected track: its take, or a list when it plays more than one. */
  async dePista(trackId: string): Promise<void> {
    const project = this.sesion.project;
    const track = project?.tracks.find((t) => t.id === trackId);
    if (!project || !track) return;
    const slug = carpetaDeProyecto(project);
    let tomas: TomaListada[];
    try {
      const res = await fetch(`/api/valoraciones/tomas?slug=${encodeURIComponent(slug)}`);
      const datos = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; tomas?: TomaListada[] };
      if (!res.ok || !datos.ok) throw new Error(datos.error ?? `HTTP ${res.status}`);
      tomas = datos.tomas ?? [];
    } catch (error) {
      this.avisos.error(`Reuse prompt: could not read the project's takes: ${mensajeDe(error)}`);
      return;
    }
    const { candidatas, motivo } = tomasReutilizables(ficherosDePista(project, trackId), tomas, (m) => this.puede(m));
    if (candidatas.length === 0) {
      // As an error so the Log opens: a click that shows nothing looks like a dead button.
      this.avisos.error(`Reuse prompt: “${track.name}” has no prompt to reuse: ${motivo}.`);
      return;
    }
    if (candidatas.length === 1) {
      await this.deToma(candidatas[0]!);
      return;
    }
    this.candidatas = candidatas;
    this.dialogo.innerHTML = `
      <div class="dialogo-cabeza"><strong>Reuse prompt · ${esc(track.name)}</strong><button type="button" class="icon" data-cerrar title="Close">✕</button></div>
      <p class="ace-nota">This track plays ${candidatas.length} takes with a text. Which one?</p>
      <div class="reutilizar-lista">${candidatas
        .map((t, i) => `<button type="button" data-toma="${i}" title="${esc(t.texto)}"><strong>${esc(t.fichero)}</strong> · ${esc(t.modulo)}<small>${esc(t.texto)}</small></button>`)
        .join("")}</div>`;
    this.dialogo.showModal();
  }

  /** One take: its lineage file is read whole and handed to the module that made it, which opens its own window. */
  async deToma(toma: { fichero: string; linaje: string; modulo: string }): Promise<void> {
    const project = this.sesion.project;
    const modulo = this.modulo(toma.modulo);
    if (!project || !modulo?.reutilizarPrompt) {
      this.avisos.info(`Reuse prompt: ${toma.fichero} was made with ${toma.modulo}, which takes no text.`);
      return;
    }
    let linaje: unknown;
    try {
      const res = await fetch(`/api/audio?path=${encodeURIComponent(rutaEnProyecto(`generado/${toma.linaje}`, carpetaDeProyecto(project)))}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      linaje = await res.json();
    } catch (error) {
      this.avisos.error(`Reuse prompt: could not read generado/${toma.linaje}: ${mensajeDe(error)}`);
      return;
    }
    await modulo.reutilizarPrompt({ fichero: toma.fichero, linaje });
  }
}
