/**
 * Microphone lipsync: level metering in an AudioWorklet (off the main thread), adaptive noise floor,
 * noise gate with hold, voice-activity detection and an approximate vowel (A/I/U/E/O) estimate from
 * spectral band energies. Audio is analysed in memory only; nothing is recorded or sent anywhere.
 */
import { clamp, smoothstep } from '../lib/math';
import { logger } from '../lib/log';

const log = logger('audio');

export interface AudioSettings {
  enabled: boolean;
  deviceId: string;
  /** dBFS below which the mouth stays closed */
  gateDb: number;
  /** dB above the gate that counts as fully open */
  rangeDb: number;
  /** additional margin above the measured noise floor */
  floorMarginDb: number;
  attack: number; // seconds
  release: number; // seconds
  holdMs: number;
  gain: number; // 0.25..4
  noiseSuppression: boolean;
  echoCancellation: boolean;
  autoGain: boolean;
  vowels: boolean;
}

export const defaultAudioSettings = (): AudioSettings => ({
  enabled: false,
  deviceId: '',
  gateDb: -50,
  rangeDb: 28,
  floorMarginDb: 6,
  attack: 0.03,
  release: 0.12,
  holdMs: 120,
  gain: 1,
  noiseSuppression: true,
  echoCancellation: false,
  autoGain: false,
  vowels: true,
});

const WORKLET = `
class Level extends AudioWorkletProcessor {
  constructor(){ super(); this.sum=0; this.n=0; this.peak=0; }
  process(inputs){
    const ch = inputs[0] && inputs[0][0];
    if (ch) { for (let i=0;i<ch.length;i++){ const s=ch[i]; this.sum+=s*s; const a=s<0?-s:s; if(a>this.peak)this.peak=a; } this.n+=ch.length; }
    if (this.n >= 480) { this.port.postMessage([Math.sqrt(this.sum/this.n), this.peak]); this.sum=0; this.n=0; this.peak=0; }
    return true;
  }
}
registerProcessor('vriod-level', Level);`;

export interface AudioStats {
  state: 'off' | 'starting' | 'running' | 'error';
  error: string;
  device: string;
  levelDb: number;
  floorDb: number;
  active: boolean;
  volume: number;
  vowels: { A: number; I: number; U: number; E: number; O: number };
}

export class Lipsync {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private node: AudioWorkletNode | null = null;
  private analyser: AnalyserNode | null = null;
  private gainNode: GainNode | null = null;
  private spectrum = new Float32Array(1024);
  private rmsDb = -100;
  private floorDb = -60;
  private lastVoice = 0;
  private volume = 0;
  private vowelsSmoothed = { A: 0, I: 0, U: 0, E: 0, O: 0 };
  settings: AudioSettings = defaultAudioSettings();
  stats: AudioStats = { state: 'off', error: '', device: '', levelDb: -100, floorDb: -60, active: false, volume: 0, vowels: { A: 0, I: 0, U: 0, E: 0, O: 0 } };

  static async listMicrophones() {
    return (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput');
  }

  async start(s: AudioSettings) {
    await this.stop();
    this.settings = s;
    this.stats.state = 'starting';
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: false,
        audio: {
          deviceId: s.deviceId ? { exact: s.deviceId } : undefined,
          noiseSuppression: s.noiseSuppression,
          echoCancellation: s.echoCancellation,
          autoGainControl: s.autoGain,
          channelCount: 1,
        },
      });
      this.ctx = new AudioContext({ latencyHint: 'interactive' });
      const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
      await this.ctx.audioWorklet.addModule(url);
      URL.revokeObjectURL(url);
      const src = this.ctx.createMediaStreamSource(this.stream);
      this.gainNode = this.ctx.createGain();
      this.gainNode.gain.value = s.gain;
      this.node = new AudioWorkletNode(this.ctx, 'vriod-level');
      this.node.port.onmessage = (e) => {
        const rms = e.data[0] as number;
        this.rmsDb = rms > 0 ? 20 * Math.log10(rms) : -100;
      };
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 2048;
      this.analyser.smoothingTimeConstant = 0.5;
      src.connect(this.gainNode);
      this.gainNode.connect(this.node);
      this.gainNode.connect(this.analyser);
      // the worklet must be pulled by the graph; route it to a muted destination
      const mute = this.ctx.createGain();
      mute.gain.value = 0;
      this.node.connect(mute).connect(this.ctx.destination);
      this.stats.device = this.stream.getAudioTracks()[0]?.label ?? '';
      this.stats.state = 'running';
      this.stats.error = '';
      this.stream.getAudioTracks()[0]?.addEventListener('ended', () => {
        this.stats.state = 'error';
        this.stats.error = 'The microphone was disconnected. Reconnect it and press Restart.';
      });
      log.info('microphone started: ' + this.stats.device);
    } catch (e) {
      const err = e as DOMException;
      this.stats.state = 'error';
      this.stats.error =
        err.name === 'NotAllowedError'
          ? 'Microphone access was blocked. Allow it in Windows Settings → Privacy & security → Microphone.'
          : err.name === 'NotFoundError' || err.name === 'OverconstrainedError'
            ? 'The selected microphone was not found. Pick another one.'
            : `The microphone could not be opened: ${err.message}`;
      log.error(this.stats.error);
      await this.stop(true);
    }
  }

  setGain(g: number) {
    this.settings.gain = g;
    if (this.gainNode) this.gainNode.gain.value = g;
  }

  /** Called once per engine frame. Returns inputs for the hub. */
  update(dt: number): Record<string, number> {
    const s = this.settings;
    if (this.stats.state !== 'running') return {};
    const db = this.rmsDb;
    // noise floor: falls quickly, rises slowly (only while not speaking)
    if (db < this.floorDb) this.floorDb = this.floorDb + (db - this.floorDb) * Math.min(1, dt * 4);
    else if (!this.stats.active) this.floorDb = this.floorDb + (db - this.floorDb) * Math.min(1, dt * 0.05);
    this.floorDb = clamp(this.floorDb, -100, -20);
    const gate = Math.max(s.gateDb, this.floorDb + s.floorMarginDb);
    const now = performance.now();
    if (db > gate) this.lastVoice = now;
    const active = now - this.lastVoice < s.holdMs;
    const target = active ? smoothstep(gate, gate + s.rangeDb, db) : 0;
    const tau = target > this.volume ? s.attack : s.release;
    this.volume += (target - this.volume) * (1 - Math.exp(-dt / Math.max(0.005, tau)));
    this.stats.levelDb = db;
    this.stats.floorDb = this.floorDb;
    this.stats.active = active;
    this.stats.volume = this.volume;
    const out: Record<string, number> = { VoiceVolume: this.volume, VoiceActive: active ? 1 : 0 };
    if (s.vowels && this.analyser && this.ctx) {
      const v = this.estimateVowels();
      const k = 1 - Math.exp(-dt / 0.06);
      for (const key of ['A', 'I', 'U', 'E', 'O'] as const) {
        this.vowelsSmoothed[key] += (v[key] * this.volume - this.vowelsSmoothed[key]) * k;
        out['Voice' + key] = this.vowelsSmoothed[key];
      }
      this.stats.vowels = { ...this.vowelsSmoothed };
    }
    return out;
  }

  /** Rough formant-band heuristic. Labelled as an estimate in the UI: it is not phoneme recognition. */
  private estimateVowels() {
    const a = this.analyser!;
    a.getFloatFrequencyData(this.spectrum);
    const hz = this.ctx!.sampleRate / a.fftSize;
    const band = (lo: number, hi: number) => {
      let e = 0;
      for (let i = Math.floor(lo / hz); i <= Math.min(this.spectrum.length - 1, Math.ceil(hi / hz)); i++) e += Math.pow(10, this.spectrum[i] / 10);
      return e;
    };
    const b1 = band(200, 600);
    const b2 = band(600, 1100);
    const b3 = band(1100, 2000);
    const b4 = band(2000, 3500);
    const total = b1 + b2 + b3 + b4 || 1;
    const [n1, n2, n3, n4] = [b1 / total, b2 / total, b3 / total, b4 / total];
    const raw = {
      A: n2 * 1.6 + n3 * 0.4,
      I: n1 * 0.6 + n4 * 1.8,
      U: n1 * 1.4 - n3 * 0.5,
      E: n3 * 1.3 + n4 * 0.6,
      O: n1 * 0.8 + n2 * 0.9 - n4 * 0.6,
    };
    const max = Math.max(...Object.values(raw), 1e-6);
    const out = { A: 0, I: 0, U: 0, E: 0, O: 0 };
    for (const k of Object.keys(raw) as (keyof typeof raw)[]) out[k] = clamp(Math.pow(Math.max(0, raw[k]) / max, 3), 0, 1);
    return out;
  }

  async stop(keepError = false) {
    this.node?.disconnect();
    this.analyser?.disconnect();
    this.gainNode?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    await this.ctx?.close().catch(() => {});
    this.ctx = null;
    this.node = null;
    this.analyser = null;
    this.stream = null;
    this.volume = 0;
    if (!keepError) this.stats.state = 'off';
  }
}
