#!/bin/sh
# Sets up the Analyze module's server side, once, on a Linux machine reached by ssh (Python 3 with venv; no GPU and
# no root needed). Run it there, in the folder the module's window names (default ~/miuzika-essentia):
#
#   mkdir -p ~/miuzika-essentia && cd ~/miuzika-essentia && sh instalar.sh
#
# About 2 GB: Essentia with TensorFlow and its models (0.7 GB), and PyTorch on CPU with Audiobox Aesthetics (1.1 GB).
# The module uploads etiquetar.py and calidad.py itself on every run.
#
# Licences, read 25-Nov: Essentia is AGPL-3.0. Its models are non-commercial: its models page names CC BY-NC-SA 4.0,
# its licensing page and the LICENSE file beside the models name CC BY-NC-ND 4.0; all three offer a proprietary
# licence on request for commercial use. Audiobox Aesthetics is CC BY 4.0.
set -e
python3 -m venv venv
./venv/bin/pip install -q essentia-tensorflow
mkdir -p modelos entrada
B=https://essentia.upf.edu/models
for u in \
  feature-extractors/discogs-effnet/discogs-effnet-bs64-1.pb \
  classification-heads/genre_discogs400/genre_discogs400-discogs-effnet-1.pb \
  classification-heads/genre_discogs400/genre_discogs400-discogs-effnet-1.json \
  classification-heads/mtg_jamendo_moodtheme/mtg_jamendo_moodtheme-discogs-effnet-1.pb \
  classification-heads/mtg_jamendo_moodtheme/mtg_jamendo_moodtheme-discogs-effnet-1.json \
  classification-heads/mtg_jamendo_instrument/mtg_jamendo_instrument-discogs-effnet-1.pb \
  classification-heads/mtg_jamendo_instrument/mtg_jamendo_instrument-discogs-effnet-1.json \
  classification-heads/voice_instrumental/voice_instrumental-discogs-effnet-1.pb \
  classification-heads/voice_instrumental/voice_instrumental-discogs-effnet-1.json
do
  (cd modelos && curl -sfLO "$B/$u") || { echo "could not download $u"; exit 1; }
done
python3 -m venv venv-ab
./venv-ab/bin/pip install -q torch torchaudio --index-url https://download.pytorch.org/whl/cpu
./venv-ab/bin/pip install -q audiobox_aesthetics requests soundfile
echo "ready"
