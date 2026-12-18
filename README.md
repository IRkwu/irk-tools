# irk-tools

irk-tools reúne en una sola interfaz varias utilidades para trabajar con imágenes, audio, video y transcripciones. Funciona por completo en este equipo: por defecto el servidor escucha solo en `127.0.0.1:8765` y los archivos no se envían a servicios externos.

## Funcionalidades

### Convertir imágenes

Convierte imágenes entre PNG, JPG y WebP, de una en una o por lotes. La galería muestra la miniatura, las dimensiones y el peso de cada archivo antes de procesarlo.

- **Calidad:** en JPG y WebP se ajusta entre 10 % y 100 %.
- **Tamaño:** conserva el original o escala entre 10 % y 200 % manteniendo la proporción.
- **Transparencia:** se conserva en PNG y WebP. Al pasar a JPG, las zonas transparentes quedan con fondo blanco.
- **Orientación:** se aplica la rotación guardada en los metadatos de la foto.
- **Descarga:** una imagen se descarga directamente y varias se entregan en un ZIP.
- **Límites:** hasta 50 imágenes, 25 MiB por imagen, 250 MiB por lote, 8192 px por lado y 32 megapíxeles. No admite imágenes animadas.

### Convertir audios

Convierte audios MP3, M4A, WAV, FLAC, OGG, OPUS o AAC a MP3, M4A, OPUS, FLAC o WAV, de uno en uno o por lotes. Varios audios se entregan en un ZIP.

- **Calidad:** MP3 en VBR alta, 320 o 192 kbps; M4A en 256, 192 o 128 kbps; OPUS en 128, 96 o 48 kbps. FLAC y WAV no tienen calidad que elegir. Un AAC que pasa a M4A se copia sin recodificar.
- **Canales:** conserva los originales o pasa a mono o estéreo.
- **Mismo formato:** solo quita los metadatos, sin recodificar ni perder calidad.
- **Límites:** hasta 20 audios, 1 GiB por archivo y 2 GiB por lote.

### Convertir videos

Convierte un video MP4, M4V, MOV, MKV, WebM o AVI a MP4, WebM, MOV o MKV.

- **Calidad:** «Sin recodificar» copia las pistas cuando el formato de destino las admite, y es lo más rápido; si no las admite, recodifica en calidad alta. «Alta» y «Media» recodifican con H.264 y AAC (MP4, MOV y MKV) o con VP9 y Opus (WebM).
- **Mismo formato:** solo quita los metadatos, sin recodificar.
- **Límite:** hasta 75 GiB por archivo.

### Extraer audio

Extrae la primera pista de audio de un video MP4, M4V, MOV, MKV, WebM o AVI y la guarda como MP3, M4A, OPUS, FLAC o WAV. MP3 ofrece calidad alta variable (VBR), 320 kbps o 192 kbps; M4A, 256, 192 o 128 kbps; OPUS, 128, 96 o 48 kbps. FLAC y WAV no tienen calidad que elegir. Acepta archivos de hasta 75 GiB.

### Recortar video

Guarda un fragmento de un video MP4, M4V, MOV, MKV, WebM o AVI a partir de un inicio y un fin, escritos en segundos o como `HH:MM:SS.mmm`. Antes de procesarlo se puede reproducir la selección.

El resultado se recodifica en el mismo formato que el original: H.264 y AAC en MP4, M4V, MOV y MKV; VP9 y Opus en WebM; H.264 y MP3 en AVI. Esto hace que el corte sea preciso y compatible, aunque tarda más que copiar el video sin recodificar. Acepta archivos de hasta 75 GiB.

### Comprimir video

Reduce el peso de un video MP4, M4V, MOV, MKV, WebM o AVI y lo guarda en el mismo formato que el original, con los mismos códecs que Recortar video.

- **Por calidad:** alta, media (recomendada) o baja. El peso final depende del contenido del video.
- **Por tamaño:** se indica el tamaño objetivo y el video se codifica en dos pasadas para no superarlo.
- **Resolución y fotogramas:** conserva los originales o baja a 1080p, 720p, 480p o 360p, y a 30 o 24 fps.
- **Audio:** se puede quitar.

Acepta archivos de hasta 75 GiB.

### Cambiar velocidad

Acelera o ralentiza un video o un audio entre 0,25× y 4× y lo guarda en el mismo formato que el original. Antes de procesarlo se puede escuchar o ver el resultado a la nueva velocidad.

- **Videos:** MP4, M4V, MOV, MKV, WebM o AVI, de hasta 75 GiB. El audio puede conservar el tono, seguir la velocidad (más agudo o más grave) o quitarse.
- **Audios:** MP3, WAV, M4A, FLAC, OGG, OPUS o AAC, de hasta 5 GiB. El audio puede conservar el tono o seguir la velocidad.

### Recortar audio

Guarda un fragmento de un archivo MP3, WAV, M4A, FLAC, OGG, OPUS o AAC, con el mismo formato de tiempos y la misma reproducción previa que el recorte de video. El resultado se recodifica en el mismo formato que el original. Acepta archivos de hasta 5 GiB.

### Transcribir audio

Convierte un audio MP3, WAV, M4A, FLAC, OGG, OPUS o AAC en texto con Whisper, de forma local. Los formatos distintos de MP3 se convierten antes a MP3, que es el formato que guarda la biblioteca. El texto aparece a medida que avanza el proceso, y la transcripción se puede cancelar en cualquier momento.

- **Modelos:** Small es el equilibrado y viene por defecto, Base es más rápido y menos preciso, y Turbo es más preciso pero usa más memoria de GPU.
- **Idioma:** español, inglés, portugués o detección automática.
- **Silencios:** los silencios largos se omiten por defecto.
- **GPU y CPU:** usa la GPU y, si falla o se queda sin memoria, ofrece continuar con CPU.
- **Revisión:** permite escuchar el audio, saltar a cualquier segmento, buscar en el texto y mostrar u ocultar los tiempos.
- **Resultado:** el texto se puede copiar, descargar como TXT o SRT, o guardar en un catálogo.

Cada transcripción puede durar hasta 6 horas. Los resultados que no se guardan en un catálogo son temporales.

### Subtitular video

Transcribe un clip de hasta 30 minutos con Whisper, permite corregir los subtítulos mirando el video y entrega un MP4 con los subtítulos quemados.

- **Editor:** texto, inicio y fin de cada subtítulo, añadir, partir, unir y eliminar. En los tiempos, ↑ y ↓ cambian el dígito del cursor. Ctrl+Z deshace y Ctrl+Y rehace cualquier cambio. Los cortes pueden ser de 1, hasta 3 o hasta 6 palabras. La coma o el punto al final de un subtítulo no se muestran.
- **Vocabulario:** al abrir un proyecto, el editor propone cambiar las palabras que suenan como las de tu lista. Puedes escuchar el momento, cambiarlas o rechazarlas; Ctrl+Z deshace el cambio.
- **Formato:** original, vertical (1080 × 1920) u horizontal (1920 × 1080). El video se mueve y se acerca dentro del cuadro, y lo que no cubre se rellena con el mismo video desenfocado.
- **Estilo:** cuatro estilos rápidos y ajustes de fuente, tamaño, colores, contorno, sombra, caja y posición, con la palabra que se dice resaltada. Cada subtítulo puede tener su propio color de resaltado; Ctrl + clic o Mayús + clic seleccionan varios para cambiarlo a la vez. Un proyecto nuevo empieza con el último estilo usado.
- **Proyectos:** cada video queda guardado para retomarlo. Si se elige con «Seleccionar archivo» se usa desde su carpeta; si se arrastra o se sube desde otro dispositivo, se guarda una copia. Si el video se movió, «Buscar video…» lo vuelve a enlazar.

Los proyectos se guardan en una carpeta `subtitulos` junto a la biblioteca (`datos/subtitulos` por defecto).

### Catálogos

Los catálogos forman una biblioteca permanente para ordenar las transcripciones por tema. Cada uno tiene un nombre y un ícono, y las transcripciones que no pertenecen a ninguno quedan en **Sin catálogo**.

- **Guardar:** al terminar una transcripción se elige un catálogo existente o se crea uno nuevo. Se guardan el texto, los tiempos y una copia del audio.
- **Buscar:** encuentra transcripciones del catálogo abierto por título o contenido, sin distinguir mayúsculas ni acentos.
- **Leer y escuchar:** el lector resalta cada palabra mientras suena el audio y sigue la lectura automáticamente. Al hacer clic en una palabra o un tiempo, el audio salta a ese punto.
- **Organizar:** las transcripciones se pueden renombrar, mover de catálogo y descargar como TXT o SRT.
- **Eliminar:** al borrar un catálogo, sus transcripciones pasan a Sin catálogo. Al borrar una transcripción se eliminan definitivamente su texto y su audio.
- **Preguntar:** con Ollama activado, cada catálogo tiene conversaciones donde puedes hacer preguntas puntuales o sobre todo el catálogo («Resume el catálogo», «¿Qué temas se repiten?»). Las respuestas citan la transcripción y el minuto, y al tocar una cita el audio salta a ese punto.

La biblioteca se guarda en `datos/biblioteca`, dentro del repositorio e ignorada por git. Para usar otra ubicación, copia `.env.example` como `.env` y define `TOOLS_LIBRARY_DIR` con una ruta absoluta o con una ruta relativa dentro de `datos/` (por ejemplo, `datos/mi-biblioteca`), para que git la ignore.

La primera vez que se abre la biblioteca con esta versión se actualiza su formato y las versiones anteriores ya no podrán abrirla: conviene respaldar `datos/biblioteca` antes.

### Preguntar con Ollama

Preguntar usa [Ollama](https://ollama.com) en este equipo y viene desactivado. Para activarlo, en `.env`:

- `TOOLS_OLLAMA=1`
- `TOOLS_ASK_MODEL` (por defecto `qwen3.5:4b`) responde las preguntas.
- `TOOLS_EMBED_MODEL` (por defecto `qwen3-embedding:0.6b`) prepara la búsqueda.
- `TOOLS_OLLAMA_URL` (por defecto `http://127.0.0.1:11434`).

Ambos modelos deben estar instalados (`ollama pull qwen3.5:4b` y `ollama pull qwen3-embedding:0.6b`). Al arrancar, irk-tools prepara en segundo plano las transcripciones guardadas: primero la búsqueda y después un resumen de cada una para las preguntas generales (alrededor de 1 min por hora de audio, una sola vez); mientras haya una transcripción con Whisper en curso, la preparación y las preguntas esperan. Las conversaciones se guardan en la biblioteca.

La primera respuesta puede tardar mientras Ollama carga los modelos.

### Vocabulario

Guarda los nombres y las palabras que Whisper suele escribir mal. La lista se usa de dos formas:

- **Como pista:** se envía a Whisper en cada transcripción nueva, también en Subtitular video. Ayuda, pero no garantiza el resultado. Se envían las palabras más recientes, hasta 600 caracteres.
- **Para corregir:** busca en las transcripciones guardadas las palabras que suenan igual o parecido y muestra cada frase donde aparecen. Puedes escuchar el momento, aprobar, rechazar o dejar fuera algunas frases. Nada cambia hasta pulsar **Aplicar**.

Si el error suena muy distinto, indica también cómo aparece escrito. Al aplicar cambian el texto, la búsqueda y las descargas; el audio y los tiempos de los segmentos, no. Los cambios aplicados no se pueden deshacer. Los proyectos de Subtitular video se revisan en su propio editor.

## Usar desde otro dispositivo de la red local

`python manage_tools.py start --lan` (o `iniciar-tools-red.cmd`) escucha en todas las interfaces e imprime la dirección para abrir desde la tablet. Solo responde a IPs privadas. Para limitarlo a ciertos equipos, define en `.env` `TOOLS_LAN_CLIENTS` con IPs o redes separadas por comas, por ejemplo `192.168.1.40`. Para entrar por nombre en lugar de por IP, agrega ese nombre a `TOOLS_LAN_HOSTS`. Desde otro dispositivo, los archivos se suben al PC por la red antes de procesarse. El modo red no pide contraseña y va por HTTP sin cifrar: úsalo solo en redes de confianza. Para volver al modo solo local: `python manage_tools.py stop` y luego `start`.

## Dependencias externas

- **FFmpeg y FFprobe:** deben estar en `PATH` para las herramientas de audio, video y transcripción.
- **Whisper:** no se instala dentro de este proyecto. irk-tools usa un entorno global, compartido con otros proyectos, mediante el comando `whisper-py`, que debe estar en `PATH`. Los modelos `small`, `base` y `large-v3-turbo` deben estar descargados en ese entorno.

Si falta Whisper, solo deja de funcionar la transcripción. El resto de las herramientas y la lectura de catálogos siguen disponibles.
