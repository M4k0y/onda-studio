"""Bundle the real UI for visual QA; API actions are explicitly unavailable here."""
import base64
from pathlib import Path

root = Path(__file__).resolve().parent.parent
public = root / 'public'
html = (public / 'index.html').read_text()
icon = 'data:image/svg+xml;base64,' + base64.b64encode((public / 'icon.svg').read_bytes()).decode()
html = html.replace('/icon.svg', icon)
html = html.replace('<link rel="stylesheet" href="/styles.css">', '<style>' + (public / 'styles.css').read_text() + '</style>')
html = html.replace('<script type="module" src="/app.js"></script>', '')
html = html.replace('<span></span>En tu Mac', '<span></span>Vista previa')
mixer = (public / 'mixer.js').read_text().replace('export class ', 'class ').replace('export function ', 'function ')
app = (public / 'app.js').read_text().replace("import { StemMixer, drawWave } from './mixer.js';", '')
preview = """
window.fetch = async (url) => ({ ok: url === '/api/status', json: async () => url === '/api/status' ? {
 name: 'Onda', token: 'preview', engine: {audio:false,stems:false}, setup: {status:'idle',progress:0}, pythonAvailable:true, jobs: []
} : {error:'Vista previa de la interfaz. Abre Abrir_Onda.command para usar los motores de audio.'} });
"""
html = html.replace('</body>', '<script>' + preview + mixer + '\n' + app + '</script></body>')
destination = root / 'outputs' / 'Onda_vista_previa.html'
destination.parent.mkdir(exist_ok=True)
destination.write_text(html)
print(destination)
