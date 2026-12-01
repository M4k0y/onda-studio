#!/usr/bin/env python3
"""JSON-lines worker: yt-dlp, uncompressed WAV, actual Demucs inference."""
import json
import math
import os
from pathlib import Path
import re
import subprocess
import sys
import zipfile


def emit(**data):
    print(json.dumps(data, ensure_ascii=False), flush=True)


def ffmpeg():
    import imageio_ffmpeg
    return imageio_ffmpeg.get_ffmpeg_exe()


def ydl_options():
    return {
        'noplaylist': True, 'quiet': True, 'no_warnings': True,
        'socket_timeout': 20, 'retries': 3,
        'js_runtimes': {'node': {'path': os.environ.get('ONDA_NODE', 'node')}},
    }


def source_info(url):
    from yt_dlp import YoutubeDL
    with YoutubeDL(ydl_options()) as ydl:
        info = ydl.extract_info(url, download=False)
    if info.get('is_live'):
        raise ValueError('Los directos en emisión no están disponibles. Usa un vídeo publicado.')
    audio = [f for f in info.get('formats', []) if f.get('acodec') != 'none' and f.get('vcodec') == 'none']
    preferred = audio[-1] if audio else {}
    return {
        'title': info.get('title', 'Audio de YouTube'), 'artist': info.get('uploader', ''),
        'duration': info.get('duration'), 'thumbnail': f"https://i.ytimg.com/vi/{info['id']}/hqdefault.jpg",
        'codec': preferred.get('acodec'), 'sampleRate': preferred.get('asr'),
        'bitrate': preferred.get('abr'), 'id': info.get('id'),
    }


def inspect_audio(file):
    import numpy as np
    import soundfile as sf
    with sf.SoundFile(str(file)) as sound:
        frames, rate, channels = len(sound), sound.samplerate, sound.channels
        step = max(1, math.ceil(frames / 180))
        peaks = []
        for _ in range(180):
            data = sound.read(step, dtype='float32', always_2d=True)
            if not len(data):
                break
            peaks.append(round(float(np.abs(data).max()), 5))
        return {'duration': frames / rate, 'sampleRate': rate, 'channels': channels, 'peaks': peaks, 'subtype': sound.subtype}


def decode(source, destination):
    # No -ar, -ac, loudness filters or normalisation: preserve source rate/channels.
    subprocess.run([ffmpeg(), '-nostdin', '-hide_banner', '-loglevel', 'error', '-y',
                    '-i', str(source), '-map', '0:a:0', '-vn', '-c:a', 'pcm_s24le',
                    '-rf64', 'auto', str(destination)], check=True)


def separate(mix, folder, quality):
    import numpy as np
    import soundfile as sf
    import torch
    from demucs.pretrained import get_model
    from demucs.apply import apply_model
    from demucs.audio import convert_audio

    presets = {'fast': ('htdemucs', 1, .25), 'studio': ('htdemucs_ft', 2, .5), 'maximum': ('htdemucs_ft', 5, .75)}
    model_name, shifts, overlap = presets[quality]
    torch.set_num_threads(min(4, os.cpu_count() or 2))
    emit(type='progress', stage='separating', progress=34, message='Cargando el modelo de separación…')
    model = get_model(model_name)
    model.eval()
    # CPU avoids unsupported MPS transformer operations and keeps memory predictable on 8 GB Macs.
    model.to('cpu')
    audio, rate = sf.read(str(mix), dtype='float32', always_2d=True)
    if len(audio) / rate > 1800:
        raise ValueError('Para separar stems, utiliza un audio de hasta 30 minutos.')
    wave = torch.from_numpy(audio.T.copy())
    del audio
    wave = convert_audio(wave, rate, model.samplerate, model.audio_channels)
    reference = wave.mean(0)
    mean, std = reference.mean(), reference.std()
    if float(std) < 1e-8:
        raise ValueError('El archivo está vacío o no contiene suficiente señal de audio.')
    normalised = (wave - mean) / std
    del wave, reference
    emit(type='progress', stage='separating', progress=38, message='Separando instrumentos. Puede tardar varios minutos…')
    with torch.no_grad():
        sources = apply_model(model, normalised[None], device='cpu', shifts=shifts,
                              split=True, overlap=overlap, progress=True, num_workers=0)[0]
        sources = sources * std + mean
    del normalised
    # A single gain for every stem retains the relative balance; never normalise stems independently.
    maximum = float(sources.abs().max())
    gain = min(1.0, .999 / maximum) if maximum > 0 else 1.0
    files = []
    emit(type='progress', stage='exporting', progress=90, message='Exportando stems alineados en WAV de 24 bits…')
    for name, tensor in zip(model.sources, sources):
        path = folder / f'{name}.wav'
        sf.write(str(path), (tensor.T * gain).numpy(), model.samplerate, subtype='PCM_24')
        files.append({'name': path.name, 'stem': name, **inspect_audio(path)})
    return files, gain, model_name


def process_job(spec):
    folder = Path(spec['output'])
    folder.mkdir(parents=True, exist_ok=True)
    mix = folder / 'Mix.wav'
    meta = {'title': spec.get('title') or 'Audio local', 'artist': 'Archivo local'}
    if spec.get('url'):
        from yt_dlp import YoutubeDL
        emit(type='progress', stage='analysing', progress=2, message='Buscando el mejor audio disponible…')
        last_percent = [-1]
        def hook(data):
            if data['status'] == 'downloading':
                total = data.get('total_bytes') or data.get('total_bytes_estimate') or 0
                ratio = data.get('downloaded_bytes', 0) / total if total else 0
                percent = min(22, 5 + int(ratio * 17))
                if percent != last_percent[0]:
                    last_percent[0] = percent
                    emit(type='progress', stage='downloading', progress=percent, message='Descargando el audio de la fuente…')
        options = {**ydl_options(), 'format': 'bestaudio/best', 'outtmpl': str(folder / 'source.%(ext)s'),
                   'progress_hooks': [hook], 'max_filesize': 1024 ** 3,
                   'match_filter': lambda info, **_: 'Usa un vídeo publicado, no un directo en emisión.' if info.get('is_live') else None}
        with YoutubeDL(options) as ydl:
            info = ydl.extract_info(spec['url'], download=True)
            if not info:
                raise ValueError('No se pudo descargar el audio.')
            source = Path(ydl.prepare_filename(info))
        meta = {'title': info.get('title', 'Audio de YouTube'), 'artist': info.get('uploader', ''),
                'codec': info.get('acodec'), 'sourceSampleRate': info.get('asr'),
                'thumbnail': f"https://i.ytimg.com/vi/{info['id']}/hqdefault.jpg"}
    else:
        source = Path(spec['input'])
    emit(type='progress', stage='converting', progress=25, message='Creando el WAV sin añadir compresión…', metadata=meta)
    decode(source, mix)
    mix_info = inspect_audio(mix)
    if mix_info['duration'] <= 0:
        raise ValueError('El archivo no contiene audio.')
    files = [{'name': 'Mix.wav', 'stem': 'mix', **mix_info}]
    gain, model_name = 1.0, None
    if spec['mode'] == 'stems':
        stems, gain, model_name = separate(mix, folder, spec['quality'])
        files.extend(stems)
    emit(type='progress', stage='exporting', progress=97, message='Preparando el proyecto para exportar…')
    manifest = {'title': meta['title'], 'source': spec.get('url', 'Archivo local'), 'model': model_name,
                'quality': spec['quality'], 'stemGain': gain, 'format': 'PCM WAV 24-bit',
                'notes': 'El WAV de YouTube conserva su frecuencia original. Los stems usan la frecuencia nativa del modelo (44.1 kHz). La separación puede generar artefactos.',
                'files': [{k: v for k, v in f.items() if k != 'peaks'} for f in files]}
    (folder / 'Proyecto.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2))
    with zipfile.ZipFile(folder / 'Onda-proyecto.zip', 'w', compression=zipfile.ZIP_STORED, allowZip64=True) as archive:
        for item in files:
            archive.write(folder / item['name'], item['name'])
        archive.write(folder / 'Proyecto.json', 'Proyecto.json')
    if spec.get('url'):
        source.unlink(missing_ok=True)
    emit(type='result', metadata=meta, files=files, stemGain=gain, model=model_name, archive='Onda-proyecto.zip', progress=100)


def main():
    command = sys.argv[1]
    if command == 'check':
        import yt_dlp
        import numpy
        import soundfile
        subprocess.run([ffmpeg(), '-version'], check=True, stdout=subprocess.DEVNULL)
        if len(sys.argv) > 2 and sys.argv[2] == 'stems':
            import demucs, torch, torchaudio
        emit(type='check', ok=True)
    elif command == 'models':
        from demucs.pretrained import get_model
        for name in ['htdemucs', 'htdemucs_ft']:
            emit(type='progress', message=f'Descargando {name}…')
            get_model(name)
        emit(type='models', ok=True)
    elif command == 'info':
        emit(type='info', **source_info(sys.argv[2]))
    elif command == 'job':
        process_job(json.loads(Path(sys.argv[2]).read_text()))
    else:
        raise ValueError('Operación desconocida.')


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        emit(type='error', error=str(error))
        sys.exit(1)
