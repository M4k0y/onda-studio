import http from 'node:http';
import { randomUUID, randomBytes, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { join, dirname, resolve, basename } from 'node:path';
import { homedir } from 'node:os';
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, statSync, createReadStream, createWriteStream, rmSync } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { spawn, spawnSync } from 'node:child_process';
import { UserError, youtubeUrl, jobOptions, uploadExtension, readableError, runProcess, terminate } from './lib/core.mjs';

const ROOT = dirname(fileURLToPath(import.meta.url));
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.wav': 'audio/wav', '.zip': 'application/zip', '.json': 'application/json; charset=utf-8' };
const ACTIVE = new Set(['queued', 'running']);
const ID = /^[0-9a-f-]{36}$/;
const MAX_UPLOAD = 1024 ** 3;

function findPython() {
  const candidates = [process.env.ONDA_PYTHON, join(homedir(), '.local/bin/python3.11'), '/opt/homebrew/bin/python3.11', '/usr/local/bin/python3.11', 'python3.11', 'python3.12', 'python3'];
  for (const python of candidates.filter(Boolean)) {
    const check = spawnSync(python, ['-c', 'import sys,os; print(os.path.realpath(sys.executable)); sys.exit(not ((3,9)<=sys.version_info[:2]<=(3,12)))'], { timeout: 5000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    if (check.status === 0) return check.stdout.trim();
  }
  return null;
}

function json(response, status, data) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(data));
}

async function bodyJson(request) {
  if (!request.headers['content-type']?.startsWith('application/json')) throw new UserError('La solicitud debe contener JSON.', 415);
  const chunks = []; let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 65536) throw new UserError('La solicitud es demasiado grande.', 413);
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString()); }
  catch { throw new UserError('La solicitud no es válida.'); }
}

function sendFile(request, response, path, { type, download } = {}) {
  if (!existsSync(path) || !statSync(path).isFile()) throw new UserError('Este archivo ya no está disponible en disco.', 404);
  const { size } = statSync(path);
  const headers = { 'Content-Type': type || 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
  if (download) headers['Content-Disposition'] = `attachment; filename*=UTF-8''${encodeURIComponent(download)}`;
  let start = 0, end = Math.max(0, size - 1), status = 200;
  if (request.headers.range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(request.headers.range);
    if (!match || (!match[1] && !match[2])) { response.writeHead(416, { 'Content-Range': `bytes */${size}` }); response.end(); return; }
    if (!match[1]) start = Math.max(0, size - Number(match[2]));
    else { start = Number(match[1]); if (match[2]) end = Math.min(end, Number(match[2])); }
    if (!size || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= size) {
      response.writeHead(416, { 'Content-Range': `bytes */${size}` }); response.end(); return;
    }
    status = 206; headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  }
  headers['Content-Length'] = size ? end - start + 1 : 0;
  response.writeHead(status, headers);
  if (request.method === 'HEAD' || !size) { response.end(); return; }
  const stream = createReadStream(path, { start, end });
  stream.on('error', () => response.destroy());
  response.on('close', () => stream.destroy());
  stream.pipe(response);
}

export function createStudio(options = {}) {
  const dataDir = resolve(options.dataDir || process.env.ONDA_DATA_DIR || join(ROOT, '.data'));
  const outputDir = resolve(options.outputDir || process.env.ONDA_OUTPUT_DIR || join(ROOT, 'Descargas'));
  const engineDir = resolve(options.engineDir || process.env.ONDA_ENGINE_DIR || join(ROOT, '.engine'));
  const runner = options.runner || runProcess;
  const python = options.python || findPython();
  const enginePython = join(engineDir, process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
  const env = { ...process.env, ONDA_ENGINE_DIR: engineDir, ONDA_NODE: process.execPath,
    PYTHONUNBUFFERED: '1', TORCH_HOME: join(dataDir, 'models'), XDG_CACHE_HOME: join(dataDir, 'cache'),
    PIP_CACHE_DIR: join(dataDir, 'pip-cache'), PYTORCH_ENABLE_MPS_FALLBACK: '1' };
  for (const folder of [dataDir, outputDir, join(dataDir, 'uploads'), join(dataDir, 'specs')]) mkdirSync(folder, { recursive: true });
  const historyFile = join(dataDir, 'jobs.json');
  let jobs = [];
  try { const saved = JSON.parse(readFileSync(historyFile, 'utf8')); if (Array.isArray(saved)) jobs = saved.filter(j => ID.test(j.id)).slice(0, 200); } catch {}
  for (const job of jobs) if (ACTIVE.has(job.status)) Object.assign(job, { status: 'error', message: 'El procesamiento se interrumpió al cerrar la app. Puedes volver a intentarlo.' });
  const token = randomBytes(32).toString('hex');
  const uploads = new Map();
  let activeChild = null, activeJob = null, stopping = false, metadataBusy = false;
  const setup = { status: 'idle', progress: 0, message: '', error: null, mode: null };
  let engine = { audio: false, stems: false };
  function refreshEngine() {
    try { const marker = JSON.parse(readFileSync(join(engineDir, 'ready.json'), 'utf8')); engine = { audio: Boolean(marker.audio), stems: Boolean(marker.stems) }; }
    catch { engine = { audio: false, stems: false }; }
  }
  refreshEngine();
  if (options.engineReady) engine = { audio: true, stems: true };
  function save() {
    writeFileSync(`${historyFile}.tmp`, JSON.stringify(jobs));
    renameSync(`${historyFile}.tmp`, historyFile);
  }
  save();

  function publicJob(job) {
    return { id: job.id, title: job.title, mode: job.mode, quality: job.quality, status: job.status,
      progress: job.progress, stage: job.stage, message: job.message, error: job.error,
      createdAt: job.createdAt, completedAt: job.completedAt, metadata: job.metadata,
      stemGain: job.stemGain, model: job.model, archive: job.archive,
      files: (job.files || []).map(file => ({ ...file, url: `/api/jobs/${job.id}/files/${encodeURIComponent(file.name)}`, exists: existsSync(join(outputDir, job.id, file.name)) })) };
  }

  async function drain() {
    if (activeJob || stopping) return;
    const job = jobs.findLast(j => j.status === 'queued');
    if (!job) return;
    activeJob = job;
    Object.assign(job, { status: 'running', progress: 1, stage: 'analysing', message: 'Preparando el audio…' }); save();
    try {
      const result = await runner(enginePython, [join(ROOT, 'scripts/engine.py'), 'job', join(dataDir, 'specs', `${job.id}.json`)], {
        cwd: ROOT, env, onChild: child => { activeChild = child; },
        onEvent: event => {
          if (job.status !== 'running') return;
          if (event.type === 'progress') {
            if (event.progress) job.progress = Math.max(job.progress, event.progress);
            if (event.message) job.message = event.message;
            if (event.stage) job.stage = event.stage;
            if (event.metadata) { job.metadata = event.metadata; job.title = event.metadata.title; }
            save();
          }
        },
      });
      if (job.status === 'cancelled') return;
      if (result?.type !== 'result' || !result.files?.length) throw new Error('El motor no ha generado ningún archivo de audio.');
      // Workers may only publish files from their own output directory.
      if (result.files.some(f => basename(f.name) !== f.name || !existsSync(join(outputDir, job.id, f.name)))) throw new Error('La exportación no se ha completado.');
      Object.assign(job, { status: 'completed', progress: 100, stage: 'done', message: 'Listo para tu próxima sesión.',
        files: result.files, metadata: result.metadata, title: result.metadata.title,
        stemGain: result.stemGain, model: result.model, archive: result.archive, completedAt: new Date().toISOString() });
    } catch (error) {
      if (job.status !== 'cancelled') Object.assign(job, { status: 'error', message: readableError(error), error: readableError(error) });
    } finally {
      activeJob = null; activeChild = null;
      rmSync(join(dataDir, 'specs', `${job.id}.json`), { force: true });
      if (job.uploadId) { const upload = uploads.get(job.uploadId); if (upload) { rmSync(upload.path, { force: true }); uploads.delete(job.uploadId); } }
      // Preserve Mix.wav on a separation failure so the downloaded source is recoverable.
      if (job.status === 'error' && existsSync(join(outputDir, job.id, 'Mix.wav'))) job.files = [{ name: 'Mix.wav', stem: 'mix', duration: 0 }];
      save(); void drain();
    }
  }

  async function install(mode) {
    Object.assign(setup, { status: 'running', progress: 1, message: 'Preparando el motor…', error: null, mode });
    try {
      await runner(python, [join(ROOT, 'scripts/setup_engine.py'), mode], { cwd: ROOT, env,
        onChild: child => { activeChild = child; },
        onEvent: event => {
          if (event.type === 'progress') Object.assign(setup, { progress: event.progress || setup.progress, message: event.message });
        },
      });
      refreshEngine();
      if (!engine.audio || (mode === 'stems' && !engine.stems)) throw new Error('La instalación no ha terminado. Vuelve a intentarlo.');
      Object.assign(setup, { status: 'completed', progress: 100, message: 'Tu estudio está listo.' });
    } catch (error) {
      refreshEngine();
      Object.assign(setup, { status: 'error', error: readableError(error), message: readableError(error) });
    } finally { activeChild = null; }
  }

  function authorised(request) {
    const supplied = Buffer.from(String(request.headers['x-onda-token'] || ''));
    const expected = Buffer.from(token);
    return supplied.length === expected.length && timingSafeEqual(supplied, expected);
  }

  const server = http.createServer(async (request, response) => {
    try {
      const address = server.address();
      const port = address?.port;
      const validHosts = [`127.0.0.1:${port}`, `localhost:${port}`];
      if (!validHosts.includes(request.headers.host)) throw new UserError('Host no permitido.', 403);
      const origin = request.headers.origin;
      if (origin && !validHosts.map(h => `http://${h}`).includes(origin)) throw new UserError('Origen no permitido.', 403);
      response.setHeader('X-Content-Type-Options', 'nosniff');
      response.setHeader('Referrer-Policy', 'no-referrer');
      response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
      response.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' https://i.ytimg.com data:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
      const url = new URL(request.url, `http://127.0.0.1:${port}`);
      const pathname = decodeURIComponent(url.pathname);
      const method = request.method;
      if (['POST', 'DELETE', 'PATCH', 'PUT'].includes(method) && !authorised(request)) throw new UserError('La sesión ha cambiado. Recarga la app.', 403);

      if (method === 'GET' && pathname === '/api/status') return json(response, 200, { name: 'Onda', version: '1.0.0', token, engine, setup, pythonAvailable: Boolean(python), jobs: jobs.map(publicJob) });
      if (method === 'GET' && pathname === '/api/jobs') return json(response, 200, { jobs: jobs.map(publicJob) });
      if (method === 'POST' && pathname === '/api/setup') {
        const { mode = 'audio' } = await bodyJson(request);
        if (!['audio', 'stems'].includes(mode)) throw new UserError('Selecciona un motor válido.');
        if (!python) throw new UserError('Instala Python 3.11 para preparar el motor de audio.', 409);
        if (activeJob || setup.status === 'running') throw new UserError('Espera a que termine la operación actual.', 409);
        void install(mode); return json(response, 202, { ok: true });
      }
      if (method === 'POST' && pathname === '/api/info') {
        const input = await bodyJson(request); const source = youtubeUrl(input.url);
        if (!engine.audio) throw new UserError('Prepara primero el motor de audio en Ajustes.', 409);
        if (metadataBusy) throw new UserError('Ya se está analizando otro enlace. Espera un momento.', 429);
        metadataBusy = true;
        try {
          const info = await runner(enginePython, [join(ROOT, 'scripts/engine.py'), 'info', source], { cwd: ROOT, env, timeout: 90000 });
          if (info?.type !== 'info') throw new Error('No se ha podido leer este vídeo.');
          return json(response, 200, info);
        } finally { metadataBusy = false; }
      }
      if (method === 'POST' && pathname === '/api/upload') {
        if (Number(request.headers['content-length']) > MAX_UPLOAD) throw new UserError('El archivo supera el límite de 1 GB.', 413);
        const name = basename(url.searchParams.get('name') || 'Audio.wav').slice(0, 200);
        const ext = uploadExtension(name); const id = randomUUID();
        const file = join(dataDir, 'uploads', `${id}${ext}`);
        let size = 0;
        const limiter = new Transform({ transform(chunk, _, callback) { size += chunk.length; callback(size > MAX_UPLOAD ? new UserError('El archivo supera 1 GB.', 413) : null, chunk); } });
        try { await pipeline(request, limiter, createWriteStream(file, { flags: 'wx' })); }
        catch (error) { rmSync(file, { force: true }); throw error; }
        if (!size) { rmSync(file, { force: true }); throw new UserError('El archivo está vacío.'); }
        uploads.set(id, { path: file, name, size });
        return json(response, 201, { id, name, size });
      }
      if (method === 'POST' && pathname === '/api/jobs') {
        const input = await bodyJson(request); const { mode, quality } = jobOptions(input);
        if (!engine.audio || (mode === 'stems' && !engine.stems)) throw new UserError(`Prepara primero el motor de ${mode === 'stems' ? 'stems' : 'audio'} en Ajustes.`, 409);
        if (setup.status === 'running') throw new UserError('Espera a que termine la instalación.', 409);
        if (jobs.filter(j => ACTIVE.has(j.status)).length >= 10) throw new UserError('La cola está llena. Espera a que termine algún proyecto.', 429);
        let source, upload;
        if (input.uploadId) {
          upload = uploads.get(input.uploadId);
          if (!upload || !existsSync(upload.path)) throw new UserError('Vuelve a cargar el archivo local.');
          if (jobs.some(j => j.uploadId === input.uploadId && ACTIVE.has(j.status))) throw new UserError('Este archivo ya se está procesando.', 409);
        } else source = youtubeUrl(input.url);
        const id = randomUUID(); const now = new Date().toISOString();
        const spec = { url: source, input: upload?.path, title: upload?.name.replace(/\.[^.]+$/, ''), mode, quality, output: join(outputDir, id) };
        writeFileSync(join(dataDir, 'specs', `${id}.json`), JSON.stringify(spec));
        const job = { id, title: spec.title || 'Audio de YouTube', source, uploadId: input.uploadId, mode, quality, createdAt: now,
          status: 'queued', progress: 0, message: 'En la cola', stage: 'queued', files: [] };
        jobs.unshift(job); save(); void drain();
        return json(response, 201, publicJob(job));
      }
      const actionMatch = /^\/api\/jobs\/([0-9a-f-]{36})\/(cancel|folder)$/.exec(pathname);
      if (method === 'POST' && actionMatch) {
        await bodyJson(request);
        const job = jobs.find(j => j.id === actionMatch[1]); if (!job) throw new UserError('Proyecto no encontrado.', 404);
        if (actionMatch[2] === 'cancel') {
          if (ACTIVE.has(job.status)) {
            job.status = 'cancelled'; job.message = 'Procesamiento cancelado.'; save();
            if (activeJob?.id === job.id) terminate(activeChild);
            else { rmSync(join(dataDir, 'specs', `${job.id}.json`), { force: true }); if (job.uploadId) { const u = uploads.get(job.uploadId); if (u) rmSync(u.path, { force: true }); uploads.delete(job.uploadId); } }
          }
        } else {
          const folder = join(outputDir, job.id);
          if (!existsSync(folder)) throw new UserError('El proyecto aún no tiene archivos.', 404);
          const command = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer.exe' : 'xdg-open';
          const child = spawn(command, [folder], { detached: true, stdio: 'ignore' }); child.on('error', () => {}); child.unref();
        }
        return json(response, 200, { ok: true });
      }
      const fileMatch = /^\/api\/jobs\/([0-9a-f-]{36})\/files\/([^/]+)$/.exec(pathname);
      if (['GET', 'HEAD'].includes(method) && fileMatch) {
        const job = jobs.find(j => j.id === fileMatch[1]); const name = fileMatch[2];
        if (!job || ![...(job.files || []).map(f => f.name), ...(job.archive ? [job.archive] : [])].includes(name)) throw new UserError('Archivo no encontrado.', 404);
        const type = name.endsWith('.zip') ? MIME['.zip'] : MIME['.wav'];
        return sendFile(request, response, join(outputDir, job.id, name), { type, download: url.searchParams.has('download') ? `${job.title.replace(/[^\p{L}\p{N} ._-]/gu, '').slice(0, 100)} — ${name}` : undefined });
      }
      const staticFiles = { '/': 'index.html', '/index.html': 'index.html', '/styles.css': 'styles.css', '/app.js': 'app.js', '/mixer.js': 'mixer.js', '/icon.svg': 'icon.svg' };
      if (['GET', 'HEAD'].includes(method) && staticFiles[pathname]) {
        const name = staticFiles[pathname]; return sendFile(request, response, join(ROOT, 'public', name), { type: MIME[`.${name.split('.').pop()}`] });
      }
      throw new UserError('No se ha encontrado esta página.', 404);
    } catch (error) {
      if (!response.headersSent && !response.destroyed) json(response, error.status || 500, { error: readableError(error) });
      else if (!response.destroyed) response.end();
    }
  });
  server.requestTimeout = 30 * 60 * 1000;
  server.headersTimeout = 15000;
  return {
    server,
    async listen(port = 3099) { await new Promise((res, rej) => { server.once('error', rej); server.listen(port, '127.0.0.1', res); }); return `http://127.0.0.1:${server.address().port}`; },
    async close() { stopping = true; terminate(activeChild); server.closeAllConnections(); await new Promise(res => server.close(res)); },
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const studio = createStudio();
  const port = Number(process.env.ONDA_PORT || 3099);
  try {
    const url = await studio.listen(port); console.log(`\n  Onda Studio · ${url}\n  Cierra esta terminal para detener la app.\n`);
    if (process.argv.includes('--open')) {
      const command = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer.exe' : 'xdg-open';
      const browser = spawn(command, [url], { detached: true, stdio: 'ignore' }); browser.on('error', () => {}); browser.unref();
    }
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, async () => { await studio.close(); process.exit(0); });
  } catch (error) {
    if (error.code === 'EADDRINUSE') {
      try {
        const status = await fetch(`http://127.0.0.1:${port}/api/status`).then(r => r.json());
        if (status.name === 'Onda') { const browser = spawn('open', [`http://127.0.0.1:${port}`], { stdio: 'ignore' }); browser.on('error', () => {}); }
        else throw error;
      } catch { console.error(`El puerto ${port} está ocupado. Usa ONDA_PORT=3100 node server.mjs.`); process.exitCode = 1; }
    } else { console.error(readableError(error)); process.exitCode = 1; }
  }
}
