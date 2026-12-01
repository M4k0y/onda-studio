// All stems share one Web Audio clock so solo, mute and seeking remain aligned.
export class StemMixer {
  constructor({ onTime, onState, onError }) {
    this.onTime = onTime; this.onState = onState; this.onError = onError;
    this.context = null; this.tracks = []; this.buffers = []; this.sources = []; this.nodes = [];
    this.duration = 0; this.offset = 0; this.playing = false; this.loading = false;
    this.loop = false; this.generation = 0; this.frame = 0;
  }
  async setTracks(files) {
    this.generation++; this.stop(); this.tracks = files.map(file => ({ ...file, volume: 1, muted: false, solo: false }));
    this.buffers = []; this.duration = Math.max(...files.map(f => f.duration || 0), 0); this.offset = 0;
    this.onTime?.(0, this.duration);
  }
  currentTime() {
    return this.playing ? Math.min(this.duration, this.offset + this.context.currentTime - this.startedAt) : this.offset;
  }
  async play() {
    if (this.playing || this.loading || !this.tracks.length) return;
    const generation = this.generation;
    this.context ||= new (window.AudioContext || window.webkitAudioContext)();
    await this.context.resume();
    this.loading = true; this.onState?.('loading');
    try {
      if (!this.buffers.length) {
        const loaded = await Promise.all(this.tracks.map(async track => {
          const response = await fetch(track.url);
          if (!response.ok) throw new Error('No se pudo abrir el audio. Comprueba que el archivo siga en su carpeta.');
          return this.context.decodeAudioData(await response.arrayBuffer());
        }));
        if (generation !== this.generation) return;
        this.buffers = loaded; this.duration = Math.min(...loaded.map(buffer => buffer.duration));
      }
      if (generation !== this.generation) return;
      if (this.offset >= this.duration - .03) this.offset = 0;
      this.startedAt = this.context.currentTime + .06;
      this.sources = this.buffers.map((buffer, index) => {
        const source = this.context.createBufferSource(); source.buffer = buffer;
        const gain = this.context.createGain(); source.connect(gain); gain.connect(this.context.destination);
        this.nodes[index] = gain; source.start(this.startedAt, Math.max(0, this.offset)); return source;
      });
      this.playing = true; this.updateGains(); this.onState?.('playing'); this.tick();
    } catch (error) { this.onState?.('paused'); this.onError?.(error.message); }
    finally { this.loading = false; }
  }
  pause() {
    if (this.playing) this.offset = Math.max(0, this.currentTime());
    this.playing = false; cancelAnimationFrame(this.frame);
    for (const source of this.sources) { try { source.stop(); source.disconnect(); } catch {} }
    for (const node of this.nodes) node.disconnect();
    this.sources = []; this.nodes = []; this.onState?.('paused');
  }
  stop() { this.pause(); this.offset = 0; }
  async seek(seconds) {
    const wasPlaying = this.playing; this.pause(); this.offset = Math.max(0, Math.min(seconds, this.duration));
    this.onTime?.(this.offset, this.duration); if (wasPlaying) await this.play();
  }
  updateGains() {
    const soloing = this.tracks.some(track => track.solo);
    this.tracks.forEach((track, index) => {
      const active = !track.muted && (!soloing || track.solo);
      this.nodes[index]?.gain.setTargetAtTime(active ? track.volume : 0, this.context.currentTime, .015);
    });
  }
  setVolume(index, value) { this.tracks[index].volume = value; this.updateGains(); }
  toggleMute(index) { this.tracks[index].muted = !this.tracks[index].muted; this.updateGains(); return this.tracks[index].muted; }
  toggleSolo(index) { this.tracks[index].solo = !this.tracks[index].solo; this.updateGains(); return this.tracks[index].solo; }
  tick() {
    if (!this.playing) return;
    const current = this.currentTime(); this.onTime?.(current, this.duration);
    if (current >= this.duration) {
      this.pause(); this.offset = 0; this.onTime?.(0, this.duration);
      if (this.loop) void this.play(); return;
    }
    this.frame = requestAnimationFrame(() => this.tick());
  }
}

export function drawWave(canvas, peaks, color, fraction = 0) {
  const ratio = window.devicePixelRatio || 1;
  const width = canvas.clientWidth, height = canvas.clientHeight;
  if (!width || !height) return;
  if (canvas.width !== Math.floor(width * ratio) || canvas.height !== Math.floor(height * ratio)) {
    canvas.width = width * ratio; canvas.height = height * ratio;
  }
  const ctx = canvas.getContext('2d'); ctx.setTransform(ratio, 0, 0, ratio, 0, 0); ctx.clearRect(0, 0, width, height);
  if (!peaks?.length) { ctx.strokeStyle = '#dedee6'; ctx.beginPath(); ctx.moveTo(0, height / 2); ctx.lineTo(width, height / 2); ctx.stroke(); return; }
  const bars = Math.min(peaks.length, Math.floor(width / 3)); const step = width / bars;
  const maximum = Math.max(...peaks, .001);
  for (let index = 0; index < bars; index++) {
    const start = Math.floor(index * peaks.length / bars), end = Math.max(start + 1, Math.floor((index + 1) * peaks.length / bars));
    const peak = Math.max(...peaks.slice(start, end));
    const magnitude = Math.max(2, Math.sqrt(peak / maximum) * (height - 8));
    ctx.fillStyle = index / bars < fraction ? color : `${color}75`;
    const x = index * step, y = (height - magnitude) / 2;
    ctx.beginPath(); ctx.roundRect(x, y, Math.max(1, step - 1.2), magnitude, 1); ctx.fill();
  }
  if (fraction > 0 && fraction < 1) { ctx.fillStyle = '#666673'; ctx.fillRect(width * fraction, 2, 1, height - 4); }
}
