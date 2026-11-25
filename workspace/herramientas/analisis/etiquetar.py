"""What the Analyze module runs on its server to describe audio (requested 25-Nov): Essentia's tempo and key, and the
top labels of four of its classifiers (Discogs genre, mood, instruments, voice). One JSON line per file.

  venv/bin/python etiquetar.py modelos/ file.wav [file.wav ...]

Fixed code and fixed models: the same file gives the same line. It describes; it does not say how well a take sounds.
Tried on 23 rated takes: tempo right on all, genre right in broad strokes, "synthesizer" first on every one, mood weak.
Essentia's Python build has no Windows package, which is why this runs on a Linux server (see instalar.sh).
"""
import json, os, sys
os.environ["TF_CPP_MIN_LOG_LEVEL"] = "3"
import numpy as np
import essentia
essentia.log.infoActive = False
essentia.log.warningActive = False
import essentia.standard as es

MODELOS = sys.argv[1]
CABEZAS = {"genero": "genre_discogs400", "caracter": "mtg_jamendo_moodtheme", "instrumentos": "mtg_jamendo_instrument", "voz": "voice_instrumental"}


def meta(nombre):
    return json.load(open(os.path.join(MODELOS, f"{nombre}-discogs-effnet-1.json")))


def nodo(m, lado, proposito=None):
    for n in m["schema"][lado]:
        if proposito is None or n.get("output_purpose") == proposito:
            return n["name"]
    return m["schema"][lado][0]["name"]


incrustar = es.TensorflowPredictEffnetDiscogs(graphFilename=os.path.join(MODELOS, "discogs-effnet-bs64-1.pb"), output="PartitionedCall:1")
cabezas = {}
for clave, nombre in CABEZAS.items():
    m = meta(nombre)
    cabezas[clave] = (m["classes"], es.TensorflowPredict2D(graphFilename=os.path.join(MODELOS, f"{nombre}-discogs-effnet-1.pb"), input=nodo(m, "inputs"), output=nodo(m, "outputs", "predictions")))

for ruta in sys.argv[2:]:
    fila = {"fichero": os.path.basename(ruta)}
    try:
        audio44 = es.MonoLoader(filename=ruta, sampleRate=44100)()
        bpm, _, confianza, _, _ = es.RhythmExtractor2013(method="multifeature")(audio44)
        tono, escala, fuerza = es.KeyExtractor()(audio44)
        fila.update(segundos=round(len(audio44) / 44100, 1), bpm=round(float(bpm), 1), bpm_confianza=round(float(confianza), 2), tonalidad=f"{tono} {escala}", tonalidad_fuerza=round(float(fuerza), 2))
        emb = incrustar(es.MonoLoader(filename=ruta, sampleRate=16000, resampleQuality=4)())
        for clave, (clases, modelo) in cabezas.items():
            p = np.mean(modelo(emb), axis=0)
            orden = np.argsort(p)[::-1][:5]
            fila[clave] = [[clases[i], round(float(p[i]), 3)] for i in orden]
    except Exception as e:  # one bad file does not stop the rest
        fila["error"] = str(e)
    print(json.dumps(fila, ensure_ascii=False), flush=True)
