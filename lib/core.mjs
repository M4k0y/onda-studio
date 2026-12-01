import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { basename, extname } from 'node:path';

export class UserError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

export function youtubeUrl(value) {
  if (typeof value !== 'string' || value.length > 2048) throw new UserError('Pega un enlace válido de YouTube.');
  let url;
  try { url = new URL(/^https?:\/\//i.test(value.trim()) ? value.trim() : `https://${value.trim()}`); }
  catch { throw new UserError('Ese enlace no es válido.'); }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port) throw new UserError('Pega un enlace público de YouTube.');
  const host = url.hostname.toLowerCase();
  let id;
  if (host === 'youtu.be') id = url.pathname.slice(1).split('/')[0];
  else if (['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com'].includes(host)) {
    if (url.pathname === '/watch') id = url.searchParams.get('v');
    else if (/^\/(shorts|live|embed)\//.test(url.pathname)) id = url.pathname.split('/')[2];
  }
  if (!/^[a-zA-Z0-9_-]{11}$/.test(id || '')) throw new UserError('Usa el enlace de un vídeo de YouTube; las listas no se descargan completas.');
  return `https://www.youtube.com/watch?v=${id}`;
}

export function jobOptions(body) {
  const mode = body.mode ?? 'stems';
  const quality = body.quality ?? 'studio';
  if (!['wav', 'stems'].includes(mode)) throw new UserError('Selecciona WAV o separación en stems.');
  if (!['fast', 'studio', 'maximum'].includes(quality)) throw new UserError('Selecciona una calidad válida.');
  return { mode, quality };
}

export const audioExtensions = new Set(['.wav', '.flac', '.aiff', '.aif', '.mp3', '.m4a', '.aac', '.ogg', '.opus', '.mp4', '.webm']);
export function uploadExtension(name) {
  const ext = extname(basename(String(name))).toLowerCase();
  if (!audioExtensions.has(ext)) throw new UserError('Sube WAV, FLAC, AIFF, MP3, M4A, AAC, OGG, OPUS, MP4 o WEBM.');
  return ext;
}

export function readableError(error) {
  const message = String(error?.message || error);
  if (/ENOTFOUND|EAI_AGAIN|name resolution|could not resolve|network is unreachable|temporary failure|connectionerror/i.test(message)) return 'No se pudo conectar. Comprueba internet y vuelve a intentarlo.';
  if (/sign in|bot|403|429|confirm you|po token/i.test(message)) return 'YouTube ha bloqueado esta solicitud. Prueba más tarde o carga un archivo de audio local.';
  if (/private video|unavailable|not available|removed|members.only/i.test(message)) return 'Ese vídeo no está disponible públicamente. Prueba otro enlace o un archivo local.';
  if (/ENOSPC|no space left/i.test(message)) return 'No queda espacio en disco. Libera espacio y vuelve a intentarlo.';
  return message.replace(/\u001b\[[0-9;]*m/g, '').slice(-900);
}

export function runProcess(command, args, { cwd, env, onEvent, onLine, onChild, signal, timeout = 0 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, env, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
    onChild?.(child);
    let last = null;
    let tail = '';
    const read = createInterface({ input: child.stdout });
    const errors = createInterface({ input: child.stderr });
    read.on('line', line => {
      try { const event = JSON.parse(line); last = event; onEvent?.(event); }
      catch { tail = `${tail}\n${line}`.slice(-5000); onLine?.(line); }
    });
    errors.on('line', line => { tail = `${tail}\n${line}`.slice(-5000); onLine?.(line); });
    const kill = () => terminate(child);
    signal?.addEventListener('abort', kill, { once: true });
    if (signal?.aborted) kill();
    const timer = timeout ? setTimeout(kill, timeout) : null;
    child.on('error', reject);
    child.on('close', code => {
      clearTimeout(timer); signal?.removeEventListener('abort', kill);
      if (code === 0 && !signal?.aborted) resolve(last);
      else reject(new Error(signal?.aborted ? 'Operación cancelada.' : (last?.error || tail.trim() || 'El motor de audio se ha detenido.')));
    });
  });
}

export function terminate(child) {
  if (!child || child.exitCode !== null) return;
  try { process.platform === 'win32' ? child.kill('SIGTERM') : process.kill(-child.pid, 'SIGTERM'); } catch {}
  const timer = setTimeout(() => {
    try { process.platform === 'win32' ? child.kill('SIGKILL') : process.kill(-child.pid, 'SIGKILL'); } catch {}
  }, 2500);
  timer.unref();
}
