/**
 * The Analyze module's window (requested 25-Nov): what fixed code says of the audio files of the project. See
 * src/modulos/analisis/analisis.ts for what the two tools are and how far they were seen to agree with the ear.
 *
 * It names a server once (an ssh host and a folder), lists the project's audio (takes and exported songs) with what
 * is already known of each, and analyses the ticked ones. The window stays open while it runs: its result is a table,
 * not a track. Nothing is rated, deleted or changed because of an analysis.
 */

import { carpetaDeProyecto } from "../../../../src/core/project.ts";
import { CARPETA_POR_DEFECTO, etiquetasLegibles, extensionValida, type Analisis } from "../../../../src/modulos/analisis/analisis.ts";
import type { BarraGpu } from "../../gpu-barra.ts";
import type { Anfitrion } from "../anfitrion.ts";
import { esc, fila } from "../comun.ts";

const NOTA =
  "Describes and scores audio with fixed code on a server of yours, reached by ssh: Essentia (tempo, key, genre, mood, instruments, voice) " +
  "and Meta's Audiobox Aesthetics (four scores from 1 to 10). The same file gives the same result. It informs and decides nothing: " +
  "your rating is yours. The scores flag what is likely very bad; they were not seen to follow the ear inside songs.";
const LICENCIAS = "Essentia's models are for non-commercial use (Creative Commons; a commercial use needs a licence from their authors); Audiobox Aesthetics is CC BY 4.0. The audio is uploaded for the run and removed from the server after it.";

const mensajeDe = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const nota = (n: number | undefined): string => (n === undefined ? "—" : n.toFixed(1));

interface Fichero {
  fichero: string;
  clase: "song" | "take";
  bytes: number;
}

export class VentanaAnalisis {
  private readonly dialogo: HTMLDialogElement;
  private readonly a: Anfitrion;
  private readonly gpu: BarraGpu;
  private host = "";
  private carpeta = CARPETA_POR_DEFECTO;
  private estado = "";
  private listo = false;
  private ficheros: Fichero[] = [];
  private analisis: Record<string, Analisis> = {};
  private readonly elegidos = new Set<string>();
  private mensaje = "";
  private paso = "";
  private enMarcha = false;

  constructor(anfitrion: Anfitrion, gpu: BarraGpu) {
    this.a = anfitrion;
    this.gpu = gpu;
    this.dialogo = document.createElement("dialog");
    this.dialogo.className = "dialogo dialogo-ancho acestep analisis";
    document.body.append(this.dialogo);
    this.dialogo.addEventListener("input", (e) => this.alEscribir(e));
    this.dialogo.addEventListener("change", (e) => this.alCambiar(e));
    this.dialogo.addEventListener("click", (e) => void this.alPulsar(e));
  }

  async abrir(): Promise<void> {
    this.mensaje = "";
    this.pintar();
    this.dialogo.showModal();
    await Promise.all([this.leerServidor(), this.leerProyecto()]);
    this.pintar();
  }

  private slug(): string | null {
    const p = this.a.proyecto();
    return p ? carpetaDeProyecto(p) : null;
  }

  private async leerServidor(): Promise<void> {
    this.estado = "checking the server…";
    try {
      const res = await fetch("/api/analisis/config");
      const d = (await res.json()) as { host?: string; carpeta?: string; listo?: boolean; estado?: string };
      this.host = d.host ?? "";
      this.carpeta = d.carpeta || CARPETA_POR_DEFECTO;
      this.listo = d.listo === true;
      this.estado = d.estado ?? "";
    } catch (error) {
      this.listo = false;
      this.estado = `could not ask: ${mensajeDe(error)}`;
    }
  }

  private async leerProyecto(): Promise<void> {
    const slug = this.slug();
    this.ficheros = [];
    this.analisis = {};
    if (!slug) return;
    try {
      const [tomas, hechos] = await Promise.all([
        fetch(`/api/valoraciones/tomas?slug=${encodeURIComponent(slug)}`).then((r) => r.json() as Promise<{ tomas?: Fichero[] }>),
        fetch(`/api/analisis?slug=${encodeURIComponent(slug)}`).then((r) => r.json() as Promise<{ analisis?: Record<string, Analisis> }>),
      ]);
      this.ficheros = tomas.tomas ?? [];
      this.analisis = hechos.analisis ?? {};
      for (const f of [...this.elegidos]) if (!this.ficheros.some((x) => x.fichero === f)) this.elegidos.delete(f);
    } catch (error) {
      this.mensaje = `Could not read the project's files: ${mensajeDe(error)}`;
    }
  }

  private pintar(): void {
    const p = this.a.proyecto();
    const filas = this.ficheros
      .map((f) => {
        const an = this.analisis[f.fichero];
        const vale = extensionValida(f.fichero);
        const detalle = an
          ? `<td class="num">${an.bpm ?? "—"}</td><td>${esc(an.tonalidad ?? "—")}</td>` +
            `<td title="${esc(etiquetasLegibles(an.genero, 5))}">${esc(etiquetasLegibles(an.genero, 2))}</td>` +
            `<td title="${esc(etiquetasLegibles(an.caracter, 5))}">${esc(etiquetasLegibles(an.instrumentos, 3))}</td>` +
            `<td>${esc(an.voz[0]?.[0] ?? "—")}</td>` +
            `<td class="num">${nota(an.calidad?.PQ)}</td><td class="num">${nota(an.calidad?.CE)}</td><td class="num">${nota(an.calidad?.CU)}</td><td class="num">${nota(an.calidad?.PC)}</td>` +
            `<td class="analisis-fallo" title="${esc(an.errores.join(" · "))}">${an.errores.length > 0 ? "⚠" : ""}</td>`
          : `<td colspan="10" class="analisis-sin">${vale ? "not analysed" : "only WAV and FLAC are analysed"}</td>`;
        return (
          `<tr><td><input type="checkbox" data-elegir="${esc(f.fichero)}"${this.elegidos.has(f.fichero) ? " checked" : ""}${vale ? "" : " disabled"}></td>` +
          `<td class="tomas-fichero">${f.clase === "song" ? "♪ " : ""}${esc(f.fichero)}</td>${detalle}</tr>`
        );
      })
      .join("");
    const tabla =
      this.ficheros.length === 0
        ? `<p class="vacio">${p ? "This project has no audio files on disk yet." : "Open a project first."}</p>`
        : `<div class="tomas-lista"><table><thead><tr><th><input type="checkbox" data-todos title="Tick every file not analysed yet"></th><th>File (♪ = exported song)</th>` +
          `<th>BPM</th><th>Key</th><th>Genre</th><th title="Hover a row's cell for the mood labels">Instruments</th><th>Voice</th>` +
          `<th title="Production quality, 1-10">PQ</th><th title="Enjoyment, 1-10">CE</th><th title="Usefulness, 1-10">CU</th><th title="Complexity, 1-10">PC</th><th></th></tr></thead><tbody>${filas}</tbody></table></div>`;
    this.dialogo.innerHTML = `
      <div class="dialogo-cabeza"><strong>Analyze</strong><button type="button" class="icon" data-accion="cerrar" title="Close">✕</button></div>
      <p class="ace-nota">${esc(NOTA)}</p>
      <div class="ace-cuerpo">
        ${fila("Server", `<input type="text" name="host" value="${esc(this.host)}" placeholder="ssh name: an alias of ~/.ssh/config, or user@host"> <input type="text" name="carpeta" value="${esc(this.carpeta)}" placeholder="folder on it"> <button type="button" data-accion="guardar">Save and check</button>`, `${esc(this.estado)}${this.listo ? "" : " · To set a server up: workspace/herramientas/analisis/instalar.sh"}`)}
      </div>
      ${tabla}
      <p class="ace-aviso-coste">${esc(LICENCIAS)}</p>
      <p class="ace-error">${esc(this.mensaje)}</p>
      <div class="dialogo-acciones">
        <span class="analisis-paso">${esc(this.paso)}</span>
        ${this.enMarcha ? `<button type="button" data-accion="cancelar">Cancel</button>` : ""}
        <button type="button" class="primario" data-accion="lanzar"${this.enMarcha || !this.listo || this.elegidos.size === 0 ? " disabled" : ""}>Analyze ${this.elegidos.size || ""} file(s)</button>
      </div>`;
  }

  private alEscribir(evento: Event): void {
    const el = evento.target as HTMLInputElement;
    if (el.name === "host") this.host = el.value.trim();
    else if (el.name === "carpeta") this.carpeta = el.value.trim();
  }

  private alCambiar(evento: Event): void {
    const el = evento.target as HTMLInputElement;
    if (el.dataset.todos !== undefined) {
      for (const f of this.ficheros) {
        if (!extensionValida(f.fichero) || this.analisis[f.fichero]) continue;
        if (el.checked) this.elegidos.add(f.fichero);
        else this.elegidos.delete(f.fichero);
      }
    } else if (el.dataset.elegir) {
      if (el.checked) this.elegidos.add(el.dataset.elegir);
      else this.elegidos.delete(el.dataset.elegir);
    } else return;
    this.pintar();
  }

  private cancelar: (() => void) | null = null;

  private async alPulsar(evento: Event): Promise<void> {
    const accion = (evento.target as HTMLElement).closest<HTMLElement>("[data-accion]")?.dataset.accion;
    if (accion === "cerrar") this.dialogo.close();
    else if (accion === "cancelar") this.cancelar?.();
    else if (accion === "guardar") await this.guardarServidor();
    else if (accion === "lanzar") await this.lanzar();
  }

  private async guardarServidor(): Promise<void> {
    this.mensaje = "";
    try {
      const res = await fetch("/api/analisis/config", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ host: this.host, carpeta: this.carpeta }) });
      const d = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !d.ok) throw new Error(d.error ?? `HTTP ${res.status}`);
      this.estado = "checking the server…";
      this.pintar();
      await this.leerServidor();
    } catch (error) {
      this.mensaje = `The server was not saved: ${mensajeDe(error)}`;
    }
    this.pintar();
  }

  private async lanzar(): Promise<void> {
    const slug = this.slug();
    if (!slug || this.enMarcha || this.elegidos.size === 0) return;
    this.enMarcha = true;
    this.mensaje = "";
    this.paso = "starting…";
    const control = new AbortController();
    this.cancelar = () => control.abort();
    const ficheros = [...this.elegidos];
    const etiqueta = `Analyze ${ficheros.length} file(s)`;
    this.gpu.fijarTarea(`${etiqueta}: starting…`, () => control.abort());
    this.pintar();
    try {
      const res = await fetch("/api/analisis/ejecutar", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ slug, ficheros }), signal: control.signal });
      if (!res.ok || !res.body) {
        const d = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(d.error ?? `HTTP ${res.status}`);
      }
      const lector = res.body.getReader();
      const decodificador = new TextDecoder();
      let resto = "";
      interface Fin {
        ficheros: number;
        conFallos: number;
        ms: number;
        fuera: number;
      }
      const fin: { r: Fin | null } = { r: null };
      for (;;) {
        const { value, done } = await lector.read();
        if (done) break;
        resto += decodificador.decode(value, { stream: true });
        const lineas = resto.split("\n");
        resto = lineas.pop() ?? "";
        for (const linea of lineas.filter(Boolean)) {
          const dato = JSON.parse(linea) as { aviso?: string; error?: string; analisis?: Analisis & { fichero: string }; resultado?: Fin };
          if (dato.error) throw new Error(dato.error);
          if (dato.aviso) {
            this.paso = dato.aviso;
            this.gpu.fijarTarea(`${etiqueta}: ${dato.aviso}`);
          }
          if (dato.analisis) {
            const { fichero, ...analisis } = dato.analisis;
            this.analisis[fichero] = analisis;
            this.elegidos.delete(fichero);
          }
          if (dato.resultado) fin.r = dato.resultado;
          this.pintar();
        }
      }
      const resultado = fin.r;
      if (!resultado) throw new Error("the server closed the connection without a result");
      this.a.avisos.info(
        `${etiqueta}: done in ${Math.round(resultado.ms / 1000)} s${resultado.conFallos > 0 ? `, ${resultado.conFallos} with a tool that gave no result (⚠ in the table)` : ""}` +
          `${resultado.fuera > 0 ? `; ${resultado.fuera} left out (not WAV or FLAC, or not on disk)` : ""}. Measured, not heard.`,
      );
    } catch (error) {
      if (control.signal.aborted) this.a.avisos.info(`${etiqueta} cancelled: nothing was stored. The uploaded files are removed from the server.`);
      else {
        this.mensaje = `${etiqueta} failed: ${mensajeDe(error)}`;
        this.a.avisos.error(this.mensaje);
      }
    } finally {
      this.enMarcha = false;
      this.cancelar = null;
      this.paso = "";
      this.gpu.fijarTarea(null);
      this.pintar();
    }
  }
}
