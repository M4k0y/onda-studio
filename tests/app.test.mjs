import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable, Writable } from 'node:stream';
import { createStudio } from '../server.mjs';
import { youtubeUrl, uploadExtension, jobOptions } from '../lib/core.mjs';

const example = 'GZVVZpwDSaE';
const canonical = `https://www.youtube.com/watch?v=${example}`;

test('Only individual YouTube videos reach the downloader', () => {
  for (const value of [`youtu.be/${example}?t=10`, `https://music.youtube.com/watch?v=${example}&list=123`, `https://www.youtube.com/shorts/${example}`, `https://m.youtube.com/live/${example}`]) assert.equal(youtubeUrl(value), canonical);
  for (const value of ['https://youtube.com.evil.test/watch?v=' + example, 'https://127.0.0.1/', 'file:///etc/passwd', 'https://youtube.com:443/watch?v=' + example.replace(/./g, 'x') + 'x', 'https://user@youtube.com/watch?v=' + example, 'https://youtube.com/playlist?list=abc', '--exec rm', null, 'https://youtu.be/short']) assert.throws(() => youtubeUrl(value));
  assert.throws(() => jobOptions({ mode: 'shell' })); assert.throws(() => jobOptions({ quality: 'no-model' }));
  assert.equal(uploadExtension('AUDIO.WAV'), '.wav'); assert.throws(() => uploadExtension('audio.sh'));
});

// Invoke the real HTTP handler through streams. No listening port is required.
function request(studio, path, { method = 'GET', body, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const bytes = body === undefined ? Buffer.alloc(0) : Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
    const input = Readable.from(bytes.length ? [bytes] : []);
    Object.assign(input, { method, url: path, headers: { host: '127.0.0.1:3099', ...headers } });
    let chunks = [];
    const response = new Writable({ write(chunk, _, done) { chunks.push(Buffer.from(chunk)); done(); } });
    response.headers = {}; response.statusCode = 200; response.headersSent = false;
    response.setHeader = (key, value) => { response.headers[key.toLowerCase()] = value; };
    response.writeHead = (status, values) => { response.statusCode = status; response.headersSent = true; for (const [key, value] of Object.entries(values || {})) response.setHeader(key, value); return response; };
    response.on('finish', () => { const buffer = Buffer.concat(chunks); let json; try { json = JSON.parse(buffer); } catch {} resolve({ status: response.statusCode, body: buffer, json, headers: response.headers }); });
    response.on('error', reject);
    studio.server.emit('request', input, response);
  });
}

function fixture(t, { runner, ready = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'onda-test-'));
  const studio = createStudio({ dataDir: join(root, 'data'), outputDir: join(root, 'output'), engineDir: join(root, 'engine'), python: '/usr/bin/python3', engineReady: ready, runner: runner || fakeWorker });
  studio.server.address = () => ({ port: 3099 });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return { studio, root };
}

async function fakeWorker(_command, args, { onEvent } = {}) {
  if (args[1] === 'info') return { type: 'info', title: 'Test source', id: example, duration: 10 };
  const spec = JSON.parse(readFileSync(args[2], 'utf8'));
  mkdirSync(spec.output, { recursive: true });
  onEvent?.({ type: 'progress', progress: 25, stage: 'converting', message: 'Convirtiendo…', metadata: { title: spec.title || 'Test source' } });
  const files = ['mix', ...(spec.mode === 'stems' ? ['vocals', 'drums', 'bass', 'other'] : [])].map(stem => {
    const name = stem === 'mix' ? 'Mix.wav' : `${stem}.wav`; writeFileSync(join(spec.output, name), Buffer.from('RIFF-fixture-audio-data'));
    return { name, stem, sampleRate: 44100, duration: 10, peaks: [.1, .5, .2], channels: 2 };
  });
  writeFileSync(join(spec.output, 'Onda-proyecto.zip'), 'zip-fixture');
  return { type: 'result', files, metadata: { title: spec.title || 'Test source' }, model: spec.mode === 'stems' ? 'htdemucs_ft' : null, stemGain: 1, archive: 'Onda-proyecto.zip' };
}

async function session(studio) { const result = await request(studio, '/api/status'); return result.json; }
async function post(studio, path, body, token) { return request(studio, path, { method: 'POST', body, headers: { 'content-type': 'application/json', 'x-onda-token': token } }); }
async function settled(studio) {
  for (let i = 0; i < 100; i++) { const state = await session(studio); if (!state.jobs.some(job => ['running', 'queued'].includes(job.status))) return state; await new Promise(resolve => setImmediate(resolve)); }
  throw new Error('Job did not settle');
}

test('The UI is served and mutation requests require same-origin session tokens', async t => {
  const { studio } = fixture(t); const { token } = await session(studio);
  const html = await request(studio, '/'); assert.equal(html.status, 200); assert.match(html.body.toString(), /Onda/);
  assert.equal((await request(studio, '/api/jobs', { method: 'POST', body: {} })).status, 403);
  assert.equal((await request(studio, '/api/status', { headers: { host: 'evil.test:3099' } })).status, 403);
  assert.equal((await request(studio, '/api/status', { headers: { origin: 'https://evil.test' } })).status, 403);
  assert.equal((await request(studio, '/api/jobs', { method: 'POST', body: {}, headers: { 'x-onda-token': token, 'content-type': 'text/plain' } })).status, 415);
  assert.equal((await post(studio, '/api/jobs', { url: 'http://127.0.0.1:22/' }, token)).status, 400);
  assert.equal((await request(studio, '/.data/jobs.json')).status, 404);
  assert.equal((await request(studio, '/scripts/engine.py')).status, 404);
});

test('Missing engines cannot report successful downloads or separation', async t => {
  const { studio } = fixture(t, { ready: false }); const { token } = await session(studio);
  assert.equal((await post(studio, '/api/jobs', { url: canonical, mode: 'stems' }, token)).status, 409);
  assert.equal((await post(studio, '/api/info', { url: canonical }, token)).status, 409);
  assert.equal((await session(studio)).jobs.length, 0);
});

test('Job lifecycle persists results; only exported files can be streamed or downloaded', async t => {
  const { studio, root } = fixture(t); const { token } = await session(studio);
  const result = await post(studio, '/api/jobs', { url: canonical, mode: 'stems', quality: 'studio' }, token); assert.equal(result.status, 201);
  const state = await settled(studio); const job = state.jobs[0];
  assert.equal(job.status, 'completed'); assert.equal(job.files.length, 5); assert.equal(job.model, 'htdemucs_ft');
  assert.equal(JSON.parse(readFileSync(join(root, 'data/jobs.json')))[0].status, 'completed');
  assert.equal(job.files[0].exists, true); assert.equal('source' in job, false);
  const file = await request(studio, job.files[0].url, { headers: { range: 'bytes=5-11' } });
  assert.equal(file.status, 206); assert.equal(file.body.toString(), 'fixture'); assert.equal(file.headers['content-range'], 'bytes 5-11/23');
  const suffix = await request(studio, job.files[0].url, { headers: { range: 'bytes=-4' } }); assert.equal(suffix.body.toString(), 'data');
  assert.equal((await request(studio, job.files[0].url, { headers: { range: 'bytes=999-1000' } })).status, 416);
  const head = await request(studio, job.files[0].url, { method: 'HEAD' }); assert.equal(head.body.length, 0); assert.equal(head.headers['content-length'], 23);
  const download = await request(studio, job.files[0].url + '?download'); assert.match(download.headers['content-disposition'], /attachment/);
  assert.equal((await request(studio, `/api/jobs/${job.id}/files/Proyecto.json`)).status, 404);
  assert.equal((await request(studio, `/api/jobs/${job.id}/files/${job.archive}`)).status, 200);
  rmSync(join(root, 'output', job.id, 'Mix.wav')); assert.equal((await request(studio, job.files[0].url)).status, 404);
});

test('Local audio streams into isolated uploads and is removed after processing', async t => {
  const { studio, root } = fixture(t); const { token } = await session(studio);
  const uploaded = await request(studio, '/api/upload?name=original.flac', { method: 'POST', body: Buffer.from('local audio'), headers: { 'x-onda-token': token, 'content-type': 'application/octet-stream' } });
  assert.equal(uploaded.status, 201); assert.equal(uploaded.json.size, 11);
  const id = uploaded.json.id; assert.equal(existsSync(join(root, 'data/uploads', id + '.flac')), true);
  const job = await post(studio, '/api/jobs', { uploadId: id, mode: 'wav' }, token); assert.equal(job.status, 201);
  const state = await settled(studio); assert.equal(state.jobs[0].title, 'original'); assert.equal(state.jobs[0].files.length, 1);
  assert.equal(existsSync(join(root, 'data/uploads', id + '.flac')), false);
  assert.equal((await post(studio, '/api/jobs', { uploadId: '../../etc/passwd', mode: 'wav' }, token)).status, 400);
  assert.equal((await request(studio, '/api/upload?name=run.sh', { method: 'POST', body: Buffer.from('run'), headers: { 'x-onda-token': token } })).status, 400);
  assert.equal((await request(studio, '/api/upload?name=big.wav', { method: 'POST', headers: { 'x-onda-token': token, 'content-length': String(1024 ** 3 + 1) } })).status, 413);
});

test('Cancelling a queued job does not run it and a single worker handles the queue', async t => {
  let release; let calls = 0;
  const { studio } = fixture(t, { runner: async (...args) => { calls++; if (calls === 1) await new Promise(resolve => { release = resolve; }); return fakeWorker(...args); } });
  const { token } = await session(studio);
  const first = await post(studio, '/api/jobs', { url: canonical, mode: 'wav' }, token);
  const second = await post(studio, '/api/jobs', { url: canonical, mode: 'wav' }, token);
  assert.equal(calls, 1); assert.equal(second.json.status, 'queued');
  await post(studio, `/api/jobs/${second.json.id}/cancel`, {}, token); release();
  const state = await settled(studio); assert.equal(calls, 1);
  assert.equal(state.jobs.find(j => j.id === first.json.id).status, 'completed');
  assert.equal(state.jobs.find(j => j.id === second.json.id).status, 'cancelled');
});

test('Audio remains recoverable when the AI stage fails', async t => {
  const { studio } = fixture(t, { runner: async (_command, args) => {
    const spec = JSON.parse(readFileSync(args[2])); mkdirSync(spec.output, { recursive: true });
    writeFileSync(join(spec.output, 'Mix.wav'), 'recoverable WAV'); throw new Error('Model failed');
  } });
  const { token } = await session(studio); await post(studio, '/api/jobs', { url: canonical }, token);
  const job = (await settled(studio)).jobs[0]; assert.equal(job.status, 'error'); assert.equal(job.files[0].stem, 'mix');
  assert.equal((await request(studio, job.files[0].url)).body.toString(), 'recoverable WAV');
});
