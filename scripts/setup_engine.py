#!/usr/bin/env python3
"""Install isolated audio tools. Does not modify the system Python."""
import json
import os
from pathlib import Path
import subprocess
import sys
import venv

ROOT = Path(__file__).resolve().parent.parent
ENGINE = Path(os.environ.get('ONDA_ENGINE_DIR', str(ROOT / '.engine')))


def emit(**data):
    print(json.dumps(data, ensure_ascii=False), flush=True)


def run(command):
    subprocess.run(command, check=True, env={**os.environ, 'PIP_DISABLE_PIP_VERSION_CHECK': '1'})


def main():
    # Resolve uv-managed symlinks before creating a venv; copying a shim loses its stdlib.
    executable = Path(sys.executable).resolve()
    if str(executable) != sys.executable:
        os.execv(str(executable), [str(executable), str(Path(__file__).resolve()), *sys.argv[1:]])
    if not (3, 9) <= sys.version_info[:2] <= (3, 12):
        raise RuntimeError('El motor necesita Python 3.9–3.12. Recomendado: Python 3.11.')
    mode = sys.argv[1] if len(sys.argv) > 1 else 'audio'
    if mode not in ('audio', 'stems'):
        raise ValueError('Modo de instalación desconocido.')
    emit(type='progress', stage='setup', progress=3, message='Creando un entorno de audio independiente…')
    python = ENGINE / ('Scripts/python.exe' if os.name == 'nt' else 'bin/python')
    valid = python.exists() and subprocess.run([str(python), '-c', 'import encodings, pip'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0
    if not valid:
        venv.EnvBuilder(with_pip=True, symlinks=os.name != 'nt', clear=True).create(ENGINE)
    emit(type='progress', stage='setup', progress=10, message='Preparando el instalador…')
    run([str(python), '-m', 'pip', 'install', '--upgrade', 'pip', 'wheel', 'setuptools<81', '--timeout', '20', '--retries', '1'])
    emit(type='progress', stage='setup', progress=20, message='Instalando el motor de IA…' if mode == 'stems' else 'Instalando el motor de descarga y WAV…')
    run([str(python), '-m', 'pip', 'install', '-r', str(ROOT / f'requirements-{mode}.txt'), '--timeout', '25', '--retries', '1'])
    emit(type='progress', stage='setup', progress=85, message='Comprobando las herramientas…')
    run([str(python), str(ROOT / 'scripts/engine.py'), 'check', mode])
    # Models are fetched during setup, not as a surprise during the first separation.
    if mode == 'stems':
        emit(type='progress', stage='setup', progress=90, message='Descargando los modelos de separación. Solo hace falta una vez…')
        run([str(python), str(ROOT / 'scripts/engine.py'), 'models'])
    marker = ENGINE / 'ready.json'
    previous = json.loads(marker.read_text()) if marker.exists() else {}
    previous.update(audio=True)
    if mode == 'stems':
        previous['stems'] = True
    marker.write_text(json.dumps(previous))
    emit(type='ready', audio=True, stems=bool(previous.get('stems')), progress=100, message='Todo listo.')


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        emit(type='error', error=str(error))
        sys.exit(1)
