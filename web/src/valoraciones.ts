/**
 * Ratings of takes (requested 25-Nov): the mark on the head of an audio track, the small panel it opens, and the
 * "Takes" window, where every audio file of the project (takes, and the songs exported to salida/) is seen with its
 * rating and what made it, and the ones no track plays can be deleted from disk after a question.
 *
 * A rating names one audio file and has two axes: whether it did what was asked, and whether it is liked (see
 * src/core/valoraciones.ts). A click on a level saves it at once: rating a take has to cost two clicks, or it is not
 * done while listening. The panel is not a dialog, so Space keeps playing and pausing while it is open.
 *
 * Nothing here changes what a module sends or any default, and nothing is deleted without the question.
 */

import type { Project, Track } from "../../src/core/types.ts";
import { carpetaDeProyecto } from "../../src/core/project.ts";
import { sinAssets } from "../../src/core/ficheros-pista.ts";
import { assetsDeFicheros, ETIQUETA_NIVEL, ficherosDePista, NIVELES, peorNivel, pistasPorFichero, type Nivel, type Valoracion } from "../../src/core/valoraciones.ts";
import { ficherosDeProyecto } from "./proyecto-disco.ts";
import type { Avisos } from "./avisos.ts";
import type { Sesion } from "./sesion.ts";

const esc = (t: string): string => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const tamano = (bytes: number): string => (bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);
const duracion = (s: number | null): string => (s === null ? "—" : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`);
const mensajeDe = (error: unknown): string => (error instanceof Error ? error.message : String(error));

type Eje = "pidio" | "gusta";
const EJES: readonly [Eje, string, string][] = [
  ["pidio", "Did what I asked", "✓"],
  ["gusta", "I like it", "♥"],
];
const dicho = (n: Nivel | null): string => (n ? ETIQUETA_NIVEL[n] : "not said");

/** The two signs of a rating, each coloured by its level: ✓ did what was asked, ♥ liked. */
function signos(pidio: Nivel | null, gusta: Nivel | null): string {
  return `<i class="v-${pidio ?? "nada"}">✓</i><i class="v-${gusta ?? "nada"}">♥</i>`;
}

interface Toma {
  fichero: string;
  clase: "song" | "take";
  bytes: number;
  modificado: string;
  segundos: number | null;
  linaje: { linaje: string; modulo: string; modelo: string; tarea: string; texto: string; semilla: number | null; creada: string } | null;
}

type Filtro = "todas" | "sin" | Nivel;

/** Reuse prompt (1-Dec): a take's text back in its module's form. Which modules can, and the opening, belong to the caller. */
interface Reutilizar {
  puede(modulo: string): boolean;
  deToma(toma: { fichero: string; linaje: string; modulo: string }): Promise<void>;
}

export class Valoraciones {
  private readonly sesion: Sesion;
  private readonly avisos: Avisos;
  private readonly repintarCabeceras: () => void;
  private readonly reutilizar: Reutilizar | null;
  /** The folder the ratings in memory belong to. */
  private slug: string | null = null;
  private mapa: Record<string, Valoracion> = {};
  private panel: HTMLElement | null = null;

  private readonly ventana: HTMLDialogElement;
  private tomas: Toma[] = [];
  private filtro: Filtro = "todas";
  private readonly elegidas = new Set<string>();
  /** Reading, deleting, or the delete question on screen. */
  private ocupada = false;

  constructor(d: { sesion: Sesion; avisos: Avisos; repintarCabeceras: () => void; reutilizar?: Reutilizar }) {
    this.reutilizar = d.reutilizar ?? null;
    this.sesion = d.sesion;
    this.avisos = d.avisos;
    this.repintarCabeceras = d.repintarCabeceras;
    this.ventana = this.crearVentana();
    // A click anywhere else closes the panel; one inside it, or on the mark that opened it, does not.
    document.addEventListener("mousedown", (e) => {
      const el = e.target as HTMLElement;
      if (this.panel && !this.panel.contains(el) && !el.closest("[data-valorar]")) this.cerrarPanel();
    });
    // Esc from anywhere: a click on a level repaints the panel, and the focus is no longer inside it (seen headless).
    document.addEventListener(
      "keydown",
      (e) => {
        if (e.key !== "Escape" || !this.panel || this.ventana.open) return;
        e.preventDefault();
        e.stopPropagation();
        this.cerrarPanel();
      },
      true,
    );
  }

  /** Told on every change of the project: the ratings are read again only when the folder is another one. */
  proyectoCambiado(project: Project | null): void {
    const slug = project ? carpetaDeProyecto(project) : null;
    if (slug === this.slug) return;
    this.slug = slug;
    this.mapa = {};
    this.cerrarPanel();
    if (slug) void this.leer(slug);
  }

  private async leer(slug: string): Promise<void> {
    try {
      const res = await fetch(`/api/valoraciones?slug=${encodeURIComponent(slug)}`);
      const datos = (await res.json()) as { ok?: boolean; valoraciones?: Record<string, Valoracion> };
      // A project not yet written to disk has no folder: no ratings, and nothing to say about it.
      if (!res.ok || !datos.ok || this.slug !== slug) return;
      this.mapa = datos.valoraciones ?? {};
      this.repintarCabeceras();
    } catch {
      /* the marks stay empty; saving a rating will say what is wrong */
    }
  }

  /** The mark for a track's head: empty for a track that plays no file of the project (MIDI, or audio still in memory). */
  marca(project: Project, track: Track): string {
    if (track.kind !== "audio") return "";
    const ficheros = ficherosDePista(project, track.id);
    if (ficheros.length === 0) return "";
    const dadas = ficheros.map((f) => this.mapa[f]).filter((v): v is Valoracion => Boolean(v));
    // Several files on one track: the lower level of each axis shows.
    const peor = (eje: Eje): Nivel | null => [...NIVELES].reverse().find((n) => dadas.some((v) => v[eje] === n)) ?? null;
    const pidio = peor("pidio");
    const gusta = peor("gusta");
    const porque = dadas.map((v) => v.porque).filter(Boolean).join(" · ");
    const titulo = `Rate this take — did what I asked: ${dicho(pidio)} · I like it: ${dicho(gusta)}${porque ? ` · ${porque}` : ""}${ficheros.length > 1 ? ` (${ficheros.length} files)` : ""}`;
    return `<span class="val${dadas.length > 0 ? " con" : ""}" data-valorar title="${esc(titulo)}">${signos(pidio, gusta)}</span>`;
  }

  /** The mark of a track's head was clicked. */
  abrirDePista(trackId: string, ancla: HTMLElement): void {
    const project = this.sesion.project;
    const track = project?.tracks.find((t) => t.id === trackId);
    if (!project || !track) return;
    const ficheros = ficherosDePista(project, trackId);
    if (ficheros.length === 0) return;
    this.abrirPanel({ titulo: `Rate “${track.name}”`, ficheros, ancla, casa: document.body });
  }

  private cerrarPanel(): void {
    this.panel?.remove();
    this.panel = null;
  }

  private abrirPanel(o: { titulo: string; ficheros: string[]; ancla: HTMLElement; casa: HTMLElement }): void {
    this.cerrarPanel();
    const panel = document.createElement("div");
    panel.className = "valorar";
    const pintar = (): void => {
      const foco = (document.activeElement as HTMLElement | null)?.dataset.porque;
      const escrito = new Map([...panel.querySelectorAll<HTMLInputElement>("[data-porque]")].map((i) => [i.dataset.porque!, i.value]));
      panel.innerHTML =
        `<div class="dialogo-cabeza"><strong>${esc(o.titulo)}</strong><button type="button" class="icon" data-cerrar title="Close (Esc)">✕</button></div>` +
        o.ficheros
          .map((fichero) => {
            const v = this.mapa[fichero];
            return (
              `<div class="valorar-fichero"><small>${esc(fichero)}</small>` +
              EJES.map(
                ([eje, etiqueta, signo]) =>
                  `<div class="valorar-eje"><span>${signo} ${etiqueta}</span>` +
                  NIVELES.map((n) => `<button type="button" class="v-${n}${v?.[eje] === n ? " active" : ""}" data-fichero="${esc(fichero)}" data-eje="${eje}" data-nivel="${n}">${ETIQUETA_NIVEL[n]}</button>`).join("") +
                  `</div>`,
              ).join("") +
              `<input type="text" maxlength="500" data-porque="${esc(fichero)}" value="${esc(escrito.get(fichero) ?? v?.porque ?? "")}" placeholder="Why? Enter saves it"></div>`
            );
          })
          .join("");
      if (foco) panel.querySelector<HTMLInputElement>(`[data-porque="${CSS.escape(foco)}"]`)?.focus();
    };
    const porqueDe = (fichero: string): string => panel.querySelector<HTMLInputElement>(`[data-porque="${CSS.escape(fichero)}"]`)?.value.trim() ?? "";
    panel.addEventListener("click", (e) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>("button");
      if (!el) return;
      if (el.dataset.cerrar !== undefined) return this.cerrarPanel();
      const { fichero, eje, nivel } = el.dataset as { fichero?: string; eje?: Eje; nivel?: Nivel };
      if (!fichero || !eje || !nivel) return;
      // Only the axis clicked is sent; the server keeps the other as it is (bug 57: the whole rating was sent from
      // what the page knew, and a second click made before the first save came back erased the first axis).
      // The level already set, clicked again, takes it back.
      void this.guardar({ fichero, porque: porqueDe(fichero), [eje]: this.mapa[fichero]?.[eje] === nivel ? null : nivel }).then(pintar);
    });
    panel.addEventListener("keydown", (e) => {
      const campo = e.target as HTMLInputElement;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        this.cerrarPanel();
      } else if (e.key === "Enter" && campo.dataset.porque) {
        e.preventDefault();
        const fichero = campo.dataset.porque;
        void this.guardar({ fichero, porque: campo.value.trim() }).then((ok) => {
          if (ok) this.cerrarPanel();
        });
      }
    });
    pintar();
    o.casa.append(panel);
    // Beside what was clicked, kept inside the window.
    const r = o.ancla.getBoundingClientRect();
    const ancho = panel.offsetWidth;
    const alto = panel.offsetHeight;
    panel.style.left = `${Math.max(8, Math.min(r.right + 8, window.innerWidth - ancho - 8))}px`;
    panel.style.top = `${Math.max(8, Math.min(r.top, window.innerHeight - alto - 8))}px`;
    this.panel = panel;
  }

  /**
   * Writes what changed of one rating: an axis left out stays as the server has it. True when it was saved; a
   * failure is said in the Log and the marks do not change.
   */
  private async guardar(cambio: { fichero: string; pidio?: Nivel | null; gusta?: Nivel | null; porque: string }): Promise<boolean> {
    const slug = this.slug;
    if (!slug) return false;
    try {
      const res = await fetch("/api/valoraciones", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ slug, ...cambio }) });
      const datos = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; valoracion?: Valoracion; archivo?: { error?: string; fuera?: string } };
      if (!res.ok || !datos.ok || !datos.valoracion) throw new Error(datos.error ?? `HTTP ${res.status}`);
      // The rating as the server wrote it, with the axis this click did not send.
      const v = datos.valoracion;
      if (datos.archivo?.error) this.avisos.error(`The rating of ${v.fichero} is saved in the project, but NOT in the archive outside it: ${datos.archivo.error}`);
      // A refusal is said too (bug 66: it looked like any other rating).
      else if (datos.archivo?.fuera) this.avisos.info(`The rating of ${v.fichero} stays in this project only, not in the archive outside it: ${datos.archivo.fuera}.`);
      if (this.slug !== slug) return true;
      const vacia = v.pidio === null && v.gusta === null && v.porque === "";
      if (vacia) delete this.mapa[v.fichero];
      else this.mapa[v.fichero] = v;
      this.avisos.info(vacia ? `Rating of ${v.fichero} taken back.` : `Rated ${v.fichero} — did what I asked: ${dicho(v.pidio)} · I like it: ${dicho(v.gusta)}${v.porque ? ` · ${v.porque}` : ""}`);
      this.repintarCabeceras();
      if (this.ventana.open && !this.ocupada) this.pintarTomas();
      return true;
    } catch (error) {
      this.avisos.error(`The rating of ${cambio.fichero} was NOT saved: ${mensajeDe(error)}`);
      return false;
    }
  }

  // --- The "Takes" window -----------------------------------------------------

  private crearVentana(): HTMLDialogElement {
    const dialogo = document.createElement("dialog");
    dialogo.className = "dialogo tomas";
    dialogo.innerHTML = `
      <div class="dialogo-cabeza"><strong data-titulo>Takes</strong><button type="button" class="icon" data-cerrar title="Close">✕</button></div>
      <div class="tomas-acciones">
        <label>Show <select name="filtro">
          <option value="todas">all</option>
          <option value="sin">not rated</option>
          <option value="fail">FAIL on either</option>
          <option value="so-so">So-so at worst</option>
          <option value="pass">PASS</option>
        </select></label>
        <span data-cuenta></span>
        <span class="spacer"></span>
        <button type="button" data-borrar title="Delete the ticked files from disk: asks first. A file a track still plays cannot be ticked" disabled>Delete from disk…</button>
      </div>
      <div class="tomas-lista" data-lista></div>`;
    document.body.append(dialogo);
    dialogo.querySelector("[data-cerrar]")!.addEventListener("click", () => dialogo.close());
    dialogo.querySelector<HTMLSelectElement>("select")!.addEventListener("change", (e) => {
      this.filtro = (e.target as HTMLSelectElement).value as Filtro;
      if (!this.ocupada) this.pintarTomas();
    });
    dialogo.querySelector("[data-borrar]")!.addEventListener("click", () => void this.preguntarBorrar());
    // Esc with the rating panel open closes the panel, not the window under it (seen headless: both went).
    dialogo.addEventListener("cancel", (e) => {
      if (!this.panel) return;
      e.preventDefault();
      this.cerrarPanel();
    });
    dialogo.addEventListener("close", () => {
      this.cerrarPanel();
      this.ocupada = false;
    });
    const lista = dialogo.querySelector<HTMLElement>("[data-lista]")!;
    lista.addEventListener("change", (e) => {
      const casilla = e.target as HTMLInputElement;
      if (casilla.dataset.todas !== undefined) {
        for (const c of lista.querySelectorAll<HTMLInputElement>("[data-elegir]:not(:disabled)")) {
          if (casilla.checked) this.elegidas.add(c.dataset.elegir!);
          else this.elegidas.delete(c.dataset.elegir!);
          c.checked = casilla.checked;
        }
      } else if (casilla.dataset.elegir) {
        if (casilla.checked) this.elegidas.add(casilla.dataset.elegir);
        else this.elegidas.delete(casilla.dataset.elegir);
      } else return;
      this.pintarAcciones();
    });
    lista.addEventListener("click", (e) => {
      const el = e.target as HTMLElement;
      if (el.closest("[data-borrar-no]")) {
        this.ocupada = false;
        this.pintarTomas();
      } else if (el.closest("[data-borrar-si]")) {
        void this.borrar();
      } else if (el.closest("[data-reusar]")) {
        const toma = this.tomas.find((t) => t.fichero === el.closest<HTMLElement>("[data-reusar]")!.dataset.reusar);
        if (toma?.linaje) void this.reutilizar?.deToma({ fichero: toma.fichero, linaje: toma.linaje.linaje, modulo: toma.linaje.modulo });
      } else {
        const marca = el.closest<HTMLElement>("[data-valorar]");
        if (marca?.dataset.valorar) this.abrirPanel({ titulo: "Rate this take", ficheros: [marca.dataset.valorar], ancla: marca, casa: dialogo });
      }
    });
    return dialogo;
  }

  async abrirTomas(): Promise<void> {
    const project = this.sesion.project;
    if (!project) {
      this.avisos.info("Takes: open a project first.");
      return;
    }
    this.ventana.querySelector("[data-titulo]")!.textContent = `Takes of “${project.name}”`;
    this.elegidas.clear();
    if (!this.ventana.open) this.ventana.showModal();
    await this.leerTomas();
  }

  private async leerTomas(): Promise<void> {
    const lista = this.ventana.querySelector<HTMLElement>("[data-lista]")!;
    const slug = this.slug;
    this.ocupada = true;
    this.pintarAcciones();
    lista.innerHTML = `<p class="vacio">Reading the project folder…</p>`;
    try {
      if (!slug) throw new Error("no project open");
      const res = await fetch(`/api/valoraciones/tomas?slug=${encodeURIComponent(slug)}`);
      const datos = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; tomas?: Toma[]; valoraciones?: Record<string, Valoracion> };
      if (!res.ok || !datos.ok) throw new Error(datos.error ?? `HTTP ${res.status}`);
      if (this.slug !== slug) return;
      this.tomas = datos.tomas ?? [];
      this.mapa = datos.valoraciones ?? {};
      for (const f of [...this.elegidas]) if (!this.tomas.some((t) => t.fichero === f)) this.elegidas.delete(f);
      this.ocupada = false;
      this.repintarCabeceras();
      this.pintarTomas();
    } catch (error) {
      this.tomas = [];
      this.ocupada = false;
      lista.innerHTML = `<p class="vacio">Could not read the takes: ${esc(mensajeDe(error))}</p>`;
      this.pintarAcciones();
    }
  }

  private pintarAcciones(): void {
    const n = this.elegidas.size;
    this.ventana.querySelector<HTMLButtonElement>("[data-borrar]")!.disabled = this.ocupada || n === 0;
  }

  private pintarTomas(): void {
    const lista = this.ventana.querySelector<HTMLElement>("[data-lista]")!;
    const project = this.sesion.project;
    const usos = project ? pistasPorFichero(project) : {};
    // A file that came into use since it was ticked is not deleted.
    for (const f of [...this.elegidas]) if (usos[f]) this.elegidas.delete(f);
    const visibles = this.tomas.filter((t) => {
      const peor = peorNivel(this.mapa[t.fichero]);
      return this.filtro === "todas" || (this.filtro === "sin" ? peor === null : peor === this.filtro);
    });
    const bytes = visibles.reduce((n, t) => n + t.bytes, 0);
    this.ventana.querySelector("[data-cuenta]")!.textContent = `${visibles.length} of ${this.tomas.length} file(s) · ${tamano(bytes)}`;
    this.pintarAcciones();
    if (this.tomas.length === 0) {
      lista.innerHTML = `<p class="vacio">This project has no audio files on disk yet.</p>`;
      return;
    }
    if (visibles.length === 0) {
      lista.innerHTML = `<p class="vacio">No take matches that filter.</p>`;
      return;
    }
    const filas = visibles
      .map((t) => {
        const v = this.mapa[t.fichero];
        const enUso = usos[t.fichero];
        const l = t.linaje;
        const hecha = l ? [l.modulo, l.modelo, l.tarea, l.semilla !== null ? `seed ${l.semilla}` : ""].filter(Boolean).join(" · ") : "—";
        const reusar = l && this.reutilizar?.puede(l.modulo)
          ? ` <button type="button" class="tomas-reusar" data-reusar="${esc(t.fichero)}" title="Open ${esc(l.modulo)} with this take's text already in the form. Nothing runs until you send it">Reuse prompt</button>`
          : "";
        const titulo = `Did what I asked: ${dicho(v?.pidio ?? null)} · I like it: ${dicho(v?.gusta ?? null)}. Click to rate`;
        return (
          `<tr>` +
          `<td><input type="checkbox" data-elegir="${esc(t.fichero)}"${this.elegidas.has(t.fichero) ? " checked" : ""}${enUso ? ` disabled title="Played by ${esc(enUso.join(", "))}: delete the track first"` : ""}></td>` +
          `<td class="tomas-fichero"${t.clase === "song" ? ' title="An exported song"' : ""}>${t.clase === "song" ? "♪ " : ""}${esc(t.fichero)}</td>` +
          `<td><span class="val${v ? " con" : ""}" data-valorar="${esc(t.fichero)}" title="${esc(titulo)}">${signos(v?.pidio ?? null, v?.gusta ?? null)}</span></td>` +
          `<td class="tomas-porque" title="${esc(v?.porque ?? "")}">${esc(v?.porque ?? "")}</td>` +
          `<td>${esc(hecha)}</td>` +
          `<td class="tomas-texto" title="${esc(l?.texto ?? "")}">${esc(l?.texto ?? "")}</td>` +
          `<td>${reusar}</td>` +
          `<td class="num">${duracion(t.segundos)}</td>` +
          `<td class="num">${tamano(t.bytes)}</td>` +
          `<td>${enUso ? esc(enUso.join(", ")) : "—"}</td>` +
          `</tr>`
        );
      })
      .join("");
    lista.innerHTML =
      `<table><thead><tr><th><input type="checkbox" data-todas title="Tick every file shown that no track plays"></th>` +
      `<th>File (♪ = exported song)</th><th>Rating</th><th>Why</th><th>Made with</th><th>Text</th><th></th><th>Length</th><th>Size</th><th>Tracks</th></tr></thead><tbody>${filas}</tbody></table>`;
  }

  /** The question, in the place of the list: which files go and how much they are. */
  private preguntarBorrar(): void {
    if (this.ocupada || this.elegidas.size === 0) return;
    const elegidas = this.tomas.filter((t) => this.elegidas.has(t.fichero));
    const bytes = elegidas.reduce((n, t) => n + t.bytes, 0);
    this.ocupada = true;
    this.cerrarPanel();
    this.pintarAcciones();
    const lista = this.ventana.querySelector<HTMLElement>("[data-lista]")!;
    lista.innerHTML =
      `<div class="proyectos-borrado">` +
      `<p><strong>Delete ${elegidas.length === 1 ? "this file" : `these ${elegidas.length} files`} from disk?</strong> ${tamano(bytes)}. This cannot be undone, and the undo history of the project is cleared.</p>` +
      `<ul>${elegidas.map((t) => `<li>${esc(t.fichero)} · ${tamano(t.bytes)}</li>`).join("")}</ul>` +
      `<p><small>Their ratings and the record of how they were made stay.</small></p>` +
      `<div class="dialogo-acciones"><button type="button" data-borrar-no>Cancel</button><button type="button" class="primario" data-borrar-si>Delete</button></div>` +
      `</div>`;
    lista.querySelector<HTMLButtonElement>("[data-borrar-no]")!.focus();
  }

  /**
   * As deleting a track with its files does (bug 45): the entries leave the project, the project is written, and only
   * then the files go, so a failure in between never leaves a saved project that names files already gone.
   */
  private async borrar(): Promise<void> {
    const lista = this.ventana.querySelector<HTMLElement>("[data-lista]")!;
    const project = this.sesion.project;
    const slug = this.slug;
    try {
      if (!project || !slug || carpetaDeProyecto(project) !== slug) throw new Error("the project changed");
      if (this.sesion.busy) throw new Error("the app is busy: try again in a moment");
      const usos = pistasPorFichero(project);
      const ficheros = [...this.elegidas].filter((f) => !usos[f]);
      if (ficheros.length === 0) throw new Error("every ticked file is played by a track now");
      lista.innerHTML = `<p class="vacio">Deleting…</p>`;
      const entradas = assetsDeFicheros(project, ficheros);
      if (entradas.length > 0) this.sesion.setProject(sinAssets(project, entradas));
      // An undo could bring back a track that plays one of these files.
      this.sesion.olvidarHistorial();
      await this.sesion.guardarYEsperar();
      const borrados = await ficherosDeProyecto(slug, ficheros, true);
      const hechos = borrados.filter((f) => f.borrado);
      this.avisos.info(`Takes: deleted ${hechos.length} file(s) from disk (${tamano(hechos.reduce((n, f) => n + (f.bytes ?? 0), 0))}). The undo history was cleared.`);
      const fallidos = borrados.filter((f) => !f.borrado);
      if (fallidos.length > 0) this.avisos.error(`${fallidos.length} file(s) could not be deleted and are still in the folder: ${fallidos.map((f) => `${f.ruta}${f.error ? ` (${f.error})` : ""}`).join(", ")}.`);
      this.elegidas.clear();
    } catch (error) {
      this.avisos.error(`Takes: could not delete: ${mensajeDe(error)}`);
    } finally {
      this.ocupada = false;
      await this.leerTomas();
    }
  }
}
