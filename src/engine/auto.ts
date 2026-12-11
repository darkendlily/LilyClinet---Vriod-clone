/** Automatic behaviours: blinking and idle sway when no tracker drives the face. */
export class AutoBehaviour {
  private t = 0;
  private nextBlink = 2;
  private blinkStart = -1;
  private double = false;
  interval = 4;

  update(dt: number, sway: boolean): Record<string, number> {
    this.t += dt;
    let open = 1;
    if (this.blinkStart < 0 && this.t >= this.nextBlink) {
      this.blinkStart = this.t;
      this.double = Math.random() < 0.12;
    }
    if (this.blinkStart >= 0) {
      const p = (this.t - this.blinkStart) / 0.16;
      if (p >= 1) {
        if (this.double) {
          this.double = false;
          this.blinkStart = this.t + 0.08;
        } else {
          this.blinkStart = -1;
          this.nextBlink = this.t + this.interval * (0.5 + Math.random());
        }
      } else if (p >= 0) open = Math.abs(1 - p * 2) ** 1.4;
    }
    const out: Record<string, number> = { AutoBlink: open, EyeOpenLeft: open, EyeOpenRight: open, Time: 0.5 + 0.5 * Math.sin(this.t * 0.6) };
    if (sway) {
      out.FaceAngleX = Math.sin(this.t * 0.37) * 6 + Math.sin(this.t * 0.11) * 3;
      out.FaceAngleY = Math.sin(this.t * 0.29 + 1) * 3;
      out.FaceAngleZ = Math.sin(this.t * 0.23 + 2) * 3;
      out.EyeLeftX = out.EyeRightX = Math.sin(this.t * 0.31) * 0.25;
    }
    return out;
  }
}

/** Records resolved tracking inputs and replays them (Tracking lab). */
export interface Recording {
  format: 'vriod-tracking';
  version: 1;
  fps: number;
  inputs: string[];
  frames: number[][]; // [t, ...values]
}

export class Recorder {
  private frames: number[][] = [];
  private inputs: string[] = [];
  private start = 0;
  recording = false;
  private replay: Recording | null = null;
  private replayStart = 0;
  private replayIndex = 0;
  loop = true;

  begin(inputs: string[]) {
    this.inputs = inputs;
    this.frames = [];
    this.start = performance.now();
    this.recording = true;
  }
  capture(get: (id: string) => number) {
    if (!this.recording) return;
    const t = (performance.now() - this.start) / 1000;
    const row = [Math.round(t * 1000) / 1000];
    for (const id of this.inputs) row.push(Math.round(get(id) * 10000) / 10000);
    this.frames.push(row);
    if (this.frames.length > 60 * 60 * 30) this.recording = false; // 30 min safety cap
  }
  end(): Recording {
    this.recording = false;
    return { format: 'vriod-tracking', version: 1, fps: 60, inputs: this.inputs, frames: this.frames };
  }
  get frameCount() {
    return this.frames.length;
  }

  play(r: Recording) {
    if (r.format !== 'vriod-tracking' || !Array.isArray(r.frames)) throw new Error('This file is not a Vriod tracking recording.');
    this.replay = r;
    this.replayStart = performance.now();
    this.replayIndex = 0;
  }
  stopReplay() {
    this.replay = null;
  }
  get replaying() {
    return !!this.replay;
  }
  /** values for the current replay time, or null when finished */
  sample(): Record<string, number> | null {
    const r = this.replay;
    if (!r || !r.frames.length) return null;
    let t = (performance.now() - this.replayStart) / 1000;
    const dur = r.frames[r.frames.length - 1][0];
    if (t > dur) {
      if (!this.loop) {
        this.replay = null;
        return null;
      }
      this.replayStart = performance.now();
      this.replayIndex = 0;
      t = 0;
    }
    while (this.replayIndex < r.frames.length - 1 && r.frames[this.replayIndex + 1][0] <= t) this.replayIndex++;
    const row = r.frames[this.replayIndex];
    const out: Record<string, number> = {};
    r.inputs.forEach((id, i) => (out[id] = row[i + 1]));
    return out;
  }
}
