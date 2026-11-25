"""What the Analyze module runs on its server to score audio (requested 25-Nov): Meta's Audiobox Aesthetics, four scores
from 1 to 10: PQ production quality, PC complexity, CE enjoyment, CU usefulness. One JSON line per file.

  venv-ab/bin/python calidad.py file.wav [file.wav ...]

Tried on 23 rated takes: the lowest CE were the takes heard as very bad, but inside the songs it did not follow the ear
(a take liked FAIL scored second highest, and takes whose finish was heard as bad got PQ 7.4-8.0). A flag, not a judge.
The audio is read with soundfile and handed over as a tensor: torchaudio's own loader needs ffmpeg libraries a plain
server does not have.
"""
import json, os, sys
import soundfile as sf
import torch
from audiobox_aesthetics.infer import initialize_predictor
p = initialize_predictor()
for ruta in sys.argv[1:]:
    try:
        datos, sr = sf.read(ruta, dtype="float32", always_2d=True)
        r = p.forward([{"path": torch.from_numpy(datos.T.copy()), "sample_rate": sr}])[0]
        print(json.dumps({"fichero": os.path.basename(ruta), **{k: round(float(v), 2) for k, v in r.items()}}), flush=True)
    except Exception as e:
        print(json.dumps({"fichero": os.path.basename(ruta), "error": str(e)[:200]}), flush=True)
