import { StemMixer, drawWave } from './mixer.js';

const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const paths = {
  settings: '<path d="m12 8 0 0a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z"/><path d="m9 3-.7 2.1-2 .8-2-.9-1.5 2.6 1.6 1.5-.3 2.2L2.5 13l1.5 2.6 2.1-.6 1.7 1.4.4 2.2h3l.8-2 2.2-.6 1.8 1.1 2-2.3-1.3-1.8.5-2.2 2-1V6.9l-2.2-.5L17.7 4l-2.9-.7L13.5 5l-2.2-.1L9 3Z" transform="translate(1 1) scale(.95)"/>',
  link: '<path d="m10 13 4-4M9 15l-1 1a3 3 0 0 1-4-4l4-4a3 3 0 0 1 4 0M15 9l1-1a3 3 0 0 1 4 4l-4 4a3 3 0 0 1-4 0"/>',
  upload: '<path d="M12 16V3m-4 4 4-4 4 4M4 15v5h16v-5"/>',
  download: '<path d="M12 3v12m-4-4 4 4 4-4M4 16v5h16v-5"/>',
  youtube: '<rect x="2.5" y="5.5" width="19" height="13" rx="4"/><path d="m10 9 5 3-5 3Z"/>',
  clipboard: '<rect x="8" y="5" width="13" height="16" rx="2"/><path d="M16 5V3H3v13h5"/>',
  arrow: '<path d="M4 12h15m-5-5 5 5-5 5"/>',
  audio: '<path d="M5 9v6m4-10v14m4-17v20m4-16v12m4-9v6"/>',
  wave: '<path d="M2 12h4l2-6 4 13 4-16 3 11 1-2h2"/>',
  layers: '<path d="m12 3 10 5-10 5L2 8l10-5ZM2 12l10 5 10-5M2 16l10 5 10-5"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="3"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v3"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  chevron: '<path d="m7 10 5 5 5-5"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  sparkles: '<path d="m14 2 2.5 7.5L24 12l-7.5 2.5L14 22l-2.5-7.5L4 12l7.5-2.5L14 2ZM4 2v5M1.5 4.5h5" transform="translate(0 1) scale(.9)"/>',
  folder: '<path d="M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v10H3V6Z"/>',
  play: '<path d="m8 5 11 7-11 7Z" fill="currentColor" stroke="none"/>',
  pause: '<path d="M7 5h4v14H7zM14 5h4v14h-4z" fill="currentColor" stroke="none"/>',
  loop: '<path d="m17 2 4 4-4 4M3 10V8a2 2 0 0 1 2-2h16M7 22l-4-4 4-4m14 0v2a2 2 0 0 1-2 2H3"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10v1"/>',
  plus: '<path d="M12 4v16M4 12h16"/>',
  external: '<path d="M14 3h7v7m0-7L10 14M10 3H3v18h18v-7"/>',
  mic: '<rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2m-7 9v3m-4 0h8"/>',
  drums: '<ellipse cx="12" cy="9" rx="9" ry="4"/><path d="M3 9v9c0 5 18 5 18 0V9M7 12l2 8m8-8-2 8M4 2l8 4m8-5-7 5"/>',
  bass: '<path d="M10 4v13a3 3 0 1 1-3-3h3M10 7l9-3v10a3 3 0 1 1-3-3h3"/>',
  keys: '<rect x="3" y="5" width="18" height="15" rx="2"/><path d="M8 5v15m8-15v15M7 5v8h3V5m4 0v8h3V5"/>',
};
function icon(name) { return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || paths.audio}</svg>`; }
function hydrate(root = document) { root.querySelectorAll('[data-icon]').forEach(node => { node.innerHTML = icon(node.dataset.icon); }); }
function escape(value) { return String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char])); }
function time(seconds) { const value = Math.max(0, Math.floor(seconds || 0)); return `${Math.floor(value / 60)}:${String(value % 60).padStart(2, '0')}`; }
function setHidden(selector, hidden) { $(selector).hidden = hidden; }
function savedJob() { try { return localStorage.getItem('onda-job'); } catch { return null; } }
let token = '', state = null, currentPage = 'studio', sourceType = 'url', selectedFile = null;
let selectedJob = savedJob(), displayedResult = null, pendingCreate = false, creating = false, pollingTimer, toastTimer;
let playbackFraction = 0, lastLibrary = '';
const stemMeta = { vocals: ['Voz', 'mic', '#aa8cde'], drums: ['Batería', 'drums', '#dca07e'], bass: ['Bajo', 'bass', '#7d9edc'], other: ['Otros', 'keys', '#70b79f'], mix: ['Mix original', 'audio', '#7d9edc'] };

hydrate();
const mixer = new StemMixer({
  onTime(current, duration) {
    $('#current-time').textContent = time(current); $('#total-time').textContent = time(duration);
    $('#seek').value = duration ? Math.round(current / duration * 1000) : 0;
    playbackFraction = duration ? current / duration : 0; drawWaves();
  },
  onState(status) {
    const button = $('#play-button'); button.innerHTML = icon(status === 'playing' ? 'pause' : 'play');
    button.disabled = status === 'loading'; button.setAttribute('aria-label', status === 'playing' ? 'Pausar stems' : 'Reproducir stems');
    $('#transport-subtitle').textContent = status === 'loading' ? 'Preparando la escucha…' : status === 'playing' ? 'Encuentra tu próxima idea.' : 'Escucha, aísla y exporta';
  },
  onError: message => toast(message),
});

function toast(message) { $('#toast').textContent = message; setHidden('#toast', false); clearTimeout(toastTimer); toastTimer = setTimeout(() => setHidden('#toast', true), 4500); }
function formError(message = '') { $('#form-error').textContent = message; setHidden('#form-error', !message); }
async function api(url, data, options = {}) {
  const response = await fetch(url, { ...(data === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Onda-Token': token }, body: JSON.stringify(data) }), ...options });
  const result = await response.json(); if (!response.ok) throw new Error(result.error || 'No se pudo completar la operación.'); return result;
}
function navigate(page) {
  currentPage = page;
  setHidden('#studio-page', page !== 'studio'); setHidden('#library-page', page !== 'library');
  $$('.navigation [data-page]').forEach(button => { button.classList.toggle('active', button.dataset.page === page); button.toggleAttribute('aria-current', button.dataset.page === page); if (button.dataset.page === page) button.setAttribute('aria-current', 'page'); });
  if (page === 'library') renderLibrary();
  else requestAnimationFrame(drawWaves);
}
$$('[data-page]').forEach(button => button.addEventListener('click', () => navigate(button.dataset.page)));
$('#new-project').addEventListener('click', () => { navigate('studio'); $('#youtube-url').focus(); window.scrollTo({ top: 0, behavior: 'smooth' }); });
$('#settings-button').addEventListener('click', () => { renderSettings(); $('#settings-dialog').showModal(); });
$('#close-settings').addEventListener('click', () => $('#settings-dialog').close());
$('#settings-dialog').addEventListener('click', event => { if (event.target === $('#settings-dialog')) { const box = event.target.getBoundingClientRect(); if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) event.target.close(); } });

function setSource(type) {
  sourceType = type; formError(); setHidden('#url-source', type !== 'url'); setHidden('#file-source', type !== 'file'); setHidden('#source-preview', true);
  $$('.source-tab').forEach(button => { const active = button.dataset.source === type; button.classList.toggle('selected', active); button.setAttribute('aria-selected', active); button.tabIndex = active ? 0 : -1; });
}
$$('.source-tab').forEach((button, index) => {
  button.addEventListener('click', () => setSource(button.dataset.source));
  button.addEventListener('keydown', event => { if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) { event.preventDefault(); const next = ['Home', 'End'].includes(event.key) ? (event.key === 'Home' ? 0 : 1) : 1 - index; const target = $$('.source-tab')[next]; setSource(target.dataset.source); target.focus(); } });
});
$('#paste-button').addEventListener('click', async () => {
  try { $('#youtube-url').value = await navigator.clipboard.readText(); setHidden('#source-preview', true); $('#youtube-url').focus(); formError(); }
  catch { toast('Pega el enlace con ⌘V dentro del campo.'); $('#youtube-url').focus(); }
});
$('#youtube-url').addEventListener('input', () => { setHidden('#source-preview', true); formError(); });
$('#clear-preview').addEventListener('click', () => setHidden('#source-preview', true));
$('#inspect-button').addEventListener('click', async () => {
  formError(); const button = $('#inspect-button'); button.disabled = true;
  try {
    if (!state?.engine.audio) { renderSettings(); $('#settings-dialog').showModal(); return; }
    const info = await api('/api/info', { url: $('#youtube-url').value });
    $('#source-title').textContent = info.title; $('#source-detail').textContent = `${info.artist} · ${time(info.duration)}${info.sampleRate ? ` · ${(info.sampleRate / 1000).toLocaleString('es')} kHz` : ''}`;
    $('#source-thumbnail').src = info.thumbnail; setHidden('#source-preview', false);
  } catch (error) { formError(error.message); } finally { button.disabled = false; }
});
function chooseFile(file) {
  if (!file) return;
  if (file.size > 1024 ** 3) return formError('El archivo supera el límite de 1 GB.');
  if (!/\.(wav|flac|aiff?|mp3|m4a|aac|ogg|opus|mp4|webm)$/i.test(file.name)) return formError('Elige un archivo de audio compatible.');
  selectedFile = file; $('#file-label').textContent = file.name;
  $('#file-detail').textContent = `${(file.size / 1024 ** 2).toFixed(1)} MB · Listo para procesar`; formError();
}
$('#drop-zone').addEventListener('click', () => $('#audio-file').click());
$('#audio-file').addEventListener('change', event => chooseFile(event.target.files[0]));
for (const event of ['dragover', 'dragenter']) $('#drop-zone').addEventListener(event, e => { e.preventDefault(); $('#drop-zone').classList.add('drag-over'); });
for (const event of ['dragleave', 'drop']) $('#drop-zone').addEventListener(event, e => { e.preventDefault(); $('#drop-zone').classList.remove('drag-over'); if (event === 'drop') chooseFile(e.dataTransfer.files[0]); });
$$('input[name="mode"]').forEach(input => input.addEventListener('change', () => {
  $$('.mode-option').forEach(label => label.classList.toggle('selected', label.querySelector('input').checked));
  const stems = $('input[name="mode"]:checked').value === 'stems';
  setHidden('#quality-row', !stems); setHidden('#quality-description', !stems);
}));
$('#quality').addEventListener('change', () => { $('#quality-description').textContent = { fast: 'Modelo estándar · 1 pasada · Menor tiempo de espera', studio: 'Modelo afinado · 2 pasadas · Más detalle, más tiempo', maximum: 'Modelo afinado · 5 pasadas · Mayor solapamiento y tiempo' }[$('#quality').value]; });

async function createProject() {
  if (creating) return;
  formError();
  const mode = $('input[name="mode"]:checked').value;
  if (sourceType === 'url' && !$('#youtube-url').value.trim()) return formError('Pega el enlace de un vídeo de YouTube.');
  if (sourceType === 'file' && !selectedFile) return formError('Elige un archivo de audio para empezar.');
  if (!state) return formError('Espera un momento mientras conectamos con la app.');
  if (!state.engine.audio || (mode === 'stems' && !state.engine.stems)) {
    pendingCreate = true; renderSettings(); $('#settings-dialog').showModal(); return;
  }
  creating = true; $('#create-button').disabled = true;
  const label = $('#create-button>span:nth-child(2)');
  try {
    let uploadId;
    if (sourceType === 'file') {
      label.textContent = 'Cargando archivo…';
      const result = await api(`/api/upload?name=${encodeURIComponent(selectedFile.name)}`, undefined, { method: 'POST', headers: { 'X-Onda-Token': token, 'Content-Type': 'application/octet-stream' }, body: selectedFile });
      uploadId = result.id;
    }
    const job = await api('/api/jobs', { url: sourceType === 'url' ? $('#youtube-url').value : undefined, uploadId, mode, quality: $('#quality').value });
    state.jobs.unshift(job); selectJob(job.id, true); toast('Proyecto en marcha. Vamos a darle forma.');
  } catch (error) { formError(error.message); } finally { creating = false; $('#create-button').disabled = false; label.textContent = 'Crear proyecto'; }
}
$('#create-button').addEventListener('click', createProject);
document.addEventListener('keydown', event => {
  const typing = event.target.matches('input,select,textarea,button,a');
  if (event.key === 'Enter' && event.target === $('#youtube-url') && !$('#settings-dialog').open) { event.preventDefault(); void createProject(); }
  if (event.code === 'Space' && !typing && !$('#settings-dialog').open && !$('#results').hidden && currentPage === 'studio') { event.preventDefault(); togglePlay(); }
});

function renderSettings() {
  if (!state) return;
  const running = state.setup.status === 'running';
  $('#audio-engine-status').textContent = state.engine.audio ? 'Preparado · WAV de 24 bits' : 'Por preparar · Requiere internet';
  $('#stems-engine-status').textContent = state.engine.stems ? 'Preparado · Modelos listos para usar sin conexión' : 'Por preparar · Descarga grande, aprox. 2–3 GB';
  for (const name of ['audio', 'stems']) {
    const button = $(`#install-${name}`); button.disabled = running || !state.pythonAvailable;
    button.textContent = running && state.setup.mode === name ? 'Preparando…' : state.engine[name] ? 'Reparar' : 'Preparar';
  }
  setHidden('#setup-progress', !running); $('#setup-fill').style.width = `${state.setup.progress}%`;
  $('#setup-message').textContent = state.setup.message;
  setHidden('#setup-error', state.setup.status !== 'error'); $('#setup-error').textContent = state.setup.error || '';
  setHidden('#python-help', state.pythonAvailable);
}
async function install(mode) {
  try {
    await api('/api/setup', { mode });
    state.setup = { status: 'running', progress: 1, message: 'Preparando el entorno de audio…', mode }; renderSettings();
  } catch (error) { $('#setup-error').textContent = error.message; setHidden('#setup-error', false); }
}
$('#install-audio').addEventListener('click', () => install('audio'));
$('#install-stems').addEventListener('click', () => install('stems'));

function selectJob(id, scroll = false) {
  selectedJob = id; try { localStorage.setItem('onda-job', id); } catch {}
  navigate('studio'); renderSession();
  if (scroll) requestAnimationFrame(() => $('#session-section').scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' }));
}

function renderSession() {
  const job = state?.jobs.find(item => item.id === selectedJob);
  setHidden('#session-section', !job); if (!job) return;
  $('#session-title').textContent = job.title;
  const finished = job.status === 'completed', failed = ['error', 'cancelled'].includes(job.status);
  setHidden('#progress-card', finished);
  setHidden('#cancel-job', !['running', 'queued'].includes(job.status));
  $('#progress-label').textContent = failed ? (job.status === 'cancelled' ? 'Proyecto cancelado' : 'No se ha podido completar') : job.message;
  $('#progress-detail').textContent = failed ? job.message : `${job.stage === 'separating' ? 'La separación puede tardar. La app sigue trabajando.' : 'Preparando tu audio con cuidado.'}`;
  $('#progress-fill').style.width = `${job.progress || 0}%`;
  $('#progress-bar').setAttribute('aria-valuenow', job.progress || 0);
  $('#progress-note').textContent = failed ? (job.files?.length ? 'El WAV original se ha conservado. Puedes descargarlo debajo.' : 'Puedes crear un nuevo proyecto con el enlace o con un archivo local.') : 'El progreso indica las etapas del proceso; el tiempo depende de la canción y de tu Mac.';
  const available = (job.files || []).filter(file => file.exists !== false);
  setHidden('#results', !(finished || failed) || !available.length);
  setHidden('#open-folder', !available.length); setHidden('#export-all', !finished || !job.archive);
  if (job.archive) $('#export-all').href = `/api/jobs/${job.id}/files/${encodeURIComponent(job.archive)}?download`;
  const resultKey = `${job.id}:${job.status}:${available.length}`;
  if (available.length && resultKey !== displayedResult && (finished || failed)) {
    displayedResult = resultKey; playbackFraction = 0;
    const stems = available.filter(file => file.stem !== 'mix');
    const tracks = stems.length ? stems : available.filter(file => file.stem === 'mix');
    void mixer.setTracks(tracks);
    $('#stem-list').innerHTML = tracks.map((file, index) => {
      const [name, symbol, color] = stemMeta[file.stem] || [file.stem, 'audio', '#7d9edc'];
      return `<div class="stem-row" data-track="${index}"><div class="stem-label"><span class="stem-symbol" style="color:${color};background:${color}19">${icon(symbol)}</span><span><strong>${name}</strong><small>WAV · 24 bits</small></span></div><canvas class="stem-wave" data-index="${index}" aria-label="Forma de onda de ${name}" role="img"></canvas><div class="stem-volume"><input type="range" min="0" max="1.5" step=".01" value="1" aria-label="Volumen de ${name}"><output>0 dB</output></div><div class="stem-controls"><button class="stem-control mute" aria-label="Silenciar ${name}" aria-pressed="false" title="Silenciar">M</button><button class="stem-control solo" aria-label="Escuchar solo ${name}" aria-pressed="false" title="Solo">S</button></div><a class="icon-button download-stem" href="${file.url}?download" download aria-label="Descargar ${name}" title="Descargar WAV">${icon('download')}</a></div>`;
    }).join('');
    $$('.stem-row').forEach((row, index) => {
      row.querySelector('.mute').addEventListener('click', () => { const value = mixer.toggleMute(index); row.querySelector('.mute').classList.toggle('active', value); row.querySelector('.mute').setAttribute('aria-pressed', value); updateMutedRows(); });
      row.querySelector('.solo').addEventListener('click', () => { const value = mixer.toggleSolo(index); row.querySelector('.solo').classList.toggle('active', value); row.querySelector('.solo').setAttribute('aria-pressed', value); updateMutedRows(); });
      row.querySelector('input').addEventListener('input', event => { const value = Number(event.target.value); mixer.setVolume(index, value); row.querySelector('output').textContent = value ? `${(20 * Math.log10(value)).toFixed(1)} dB` : '−∞'; });
      row.querySelector('canvas').addEventListener('click', event => { const bounds = event.currentTarget.getBoundingClientRect(); void mixer.seek((event.clientX - bounds.left) / bounds.width * mixer.duration); });
    });
    const sampleRate = tracks[0]?.sampleRate; $('#result-detail').textContent = `WAV PCM · 24 bits${sampleRate ? ` · ${(sampleRate / 1000).toLocaleString('es')} kHz` : ''}${stems.length ? ' · Stems alineados' : ''}`;
    $('#gain-detail').textContent = job.stemGain < 1 ? `Ganancia común: ${(20 * Math.log10(job.stemGain)).toFixed(1)} dB para evitar clipping` : '';
    const mix = available.find(file => file.stem === 'mix'); setHidden('#download-mix', !mix);
    if (mix) $('#download-mix').href = `${mix.url}?download`;
    $('#transport-title').textContent = stems.length ? 'Tu sesión, a tu manera' : 'Escucha el punto de partida';
    requestAnimationFrame(drawWaves);
  }
}
function updateMutedRows() { const soloing = mixer.tracks.some(track => track.solo); $$('.stem-row').forEach((row, index) => row.classList.toggle('is-muted', mixer.tracks[index].muted || (soloing && !mixer.tracks[index].solo))); }
function drawWaves() { $$('.stem-wave').forEach((canvas, index) => { const track = mixer.tracks[index]; if (!track) return; drawWave(canvas, track.peaks, (stemMeta[track.stem] || stemMeta.mix)[2], playbackFraction); }); }
window.addEventListener('resize', drawWaves);
function togglePlay() { mixer.playing ? mixer.pause() : void mixer.play(); }
$('#play-button').addEventListener('click', togglePlay);
$('#seek').addEventListener('input', event => void mixer.seek(Number(event.target.value) / 1000 * mixer.duration));
$('#loop-button').addEventListener('click', () => { mixer.loop = !mixer.loop; $('#loop-button').setAttribute('aria-pressed', mixer.loop); });
$('#cancel-job').addEventListener('click', async () => { try { await api(`/api/jobs/${selectedJob}/cancel`, {}); await poll(); } catch (error) { toast(error.message); } });
$('#open-folder').addEventListener('click', async () => { try { await api(`/api/jobs/${selectedJob}/folder`, {}); } catch (error) { toast(error.message); } });

function renderLibrary() {
  if (!state) return;
  $('#library-count').textContent = state.jobs.length;
  setHidden('#library-empty', state.jobs.length > 0);
  const signature = JSON.stringify(state.jobs.map(job => [job.id, job.title, job.status, Math.floor(job.progress || 0)]));
  if (signature === lastLibrary) return; lastLibrary = signature;
  const labels = { completed: 'Listo', error: 'Revisar', cancelled: 'Cancelado', queued: 'En la cola', running: 'Procesando' };
  $('#library-list').innerHTML = state.jobs.map(job => `<button class="library-item" data-job="${job.id}"><span class="library-icon">${icon(job.mode === 'stems' ? 'layers' : 'audio')}</span><div><strong>${escape(job.title)}</strong><small>${job.mode === 'stems' ? 'WAV + 4 stems' : 'WAV'} · ${new Date(job.createdAt).toLocaleDateString('es', { day: 'numeric', month: 'short' })}${job.model ? ' · ' + escape(job.model) : ''}</small></div><span class="job-badge ${job.status}">${labels[job.status] || job.status}</span><span data-icon="chevron"></span></button>`).join('');
  hydrate($('#library-list'));
  $$('.library-item').forEach(button => button.addEventListener('click', () => selectJob(button.dataset.job, true)));
}

let pollInFlight = false;
async function poll() {
  if (pollInFlight) return;
  pollInFlight = true; clearTimeout(pollingTimer);
  try {
    state = await api('/api/status'); token = state.token; setHidden('#connection-notice', true);
    renderSettings(); renderLibrary();
    if (!selectedJob && state.jobs.length) selectedJob = state.jobs[0].id;
    renderSession();
    if (pendingCreate && state.engine.audio && ($('input[name="mode"]:checked').value !== 'stems' || state.engine.stems) && state.setup.status !== 'running') {
      pendingCreate = false; $('#settings-dialog').close(); void createProject();
    }
  } catch { setHidden('#connection-notice', false); }
  finally { pollInFlight = false; pollingTimer = setTimeout(poll, document.hidden ? 4500 : 1400); }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) void poll(); });
void poll();
