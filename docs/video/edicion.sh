#!/bin/bash
# Edición del teaser de Isocero, con el mismo esquema que Digging Dipper (_cut5.sh):
# cortes en los silencios y en las tomas repetidas, todo a 1,08×, micro-fundidos de audio
# en cada corte, 30 fps, x264 crf 20, AAC 160k 48 kHz estéreo, y una placa final.
set -e
SRC="${SRC:?ruta de la grabación original (no está en el repo, pesa 180 MB)}"
FIN="${FIN:?ruta de la placa final (fin.png)}"
O="${O:?carpeta de trabajo}"
OUT="$(dirname "$0")/isocero-teaser.mp4"
mkdir -p "$O"; : > "$O/list.txt"
V="setpts=PTS/1.08,fps=30"
ENC="-c:v libx264 -preset veryfast -crf 20 -pix_fmt yuv420p -c:a aac -b:a 160k -ar 48000 -ac 2"

# inicio fin (segundos del original) · qué queda
SEGS="
0.90 15.95    Hola, soy Tomás… para trabajarlos directamente como shaders
17.65 30.95   La idea del sistema…
35.90 97.95   ¿Cómo funciona el sistema? (2.ª toma) … importar, rotar, escalar, deformar, código
103.30 107.65 Todo cambio que hagamos en el código… (2.ª toma)
109.52 139.60 Ahora, esto funciona… red neuronal, calidades, entrenar
155.60 178.85 Y una vez cargado… exportar, GLSL completo, se guarda como archivo
196.10 204.60 Y luego yo puedo copiar este código… (2.ª toma) Lo compilo
207.40 215.05 el gorro aparece en Shadertoy · Y ya tengo mi OBJ como un GLSL puro
223.15 236.60 Y de esta forma… (2.ª toma) patrones infinitos · Todo exportable a GLSL 1.0 y 3.0
"
i=0
while read -r a b _; do
  [ -z "$a" ] && continue
  d=$(awk "BEGIN{print $b-$a}"); fo=$(awk "BEGIN{printf \"%.3f\", $d/1.08-0.04}")
  f=$(printf "%s/q%03d.mp4" "$O" $i)
  ffmpeg -nostdin -v error -ss $a -t $d -i "$SRC" -vf "$V" -af "atempo=1.08,afade=t=in:d=0.02,afade=t=out:st=$fo:d=0.04" $ENC -y "$f"
  echo "file '$f'" >> "$O/list.txt"; i=$((i+1))
done <<< "$SEGS"

# Placa final: 4 s, entra con un fundido corto desde negro, audio en silencio
ffmpeg -nostdin -v error -loop 1 -t 4 -i "$FIN" -f lavfi -t 4 -i anullsrc=r=48000:cl=stereo \
  -vf "scale=1280:720,fps=30,fade=t=in:d=0.4" $ENC -shortest -y "$O/fin.mp4"
echo "file '$O/fin.mp4'" >> "$O/list.txt"

ffmpeg -nostdin -v error -f concat -safe 0 -i "$O/list.txt" -c copy -movflags +faststart -y "$OUT"
echo "LISTO: $OUT"
