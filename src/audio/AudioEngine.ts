import type { ClearKind, EngineEvent } from '../engine/types';
import type { SoundCue } from '../platform/types';

const MUSIC_STEP_MS = 270;
const BASS_PROGRESSION: readonly number[] = [73.42, 58.27, 65.41, 55.0];
const ARP_PATTERN: readonly (number | null)[] = [
  293.66,
  null,
  440.0,
  349.23,
  523.25,
  null,
  440.0,
  null,
  392.0,
  null,
  523.25,
  440.0,
  659.25,
  null,
  523.25,
  349.23,
];

function clamp01(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.min(1, value));
}

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private sfxGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private musicFilter: BiquadFilterNode | null = null;

  private musicVolume = 0.35;
  private sfxVolume = 0.65;
  private musicPlaying = false;
  private musicTimerId: number | null = null;
  private musicStep = 0;
  private disposed = false;

  unlock(): void {
    if (this.disposed) {
      return;
    }
    const ctx = this.ensureContext();
    if (ctx === null) {
      return;
    }
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => undefined);
    }
    this.syncMusicScheduler();
  }

  setVolumes(musicVolume: number, sfxVolume: number): void {
    this.musicVolume = clamp01(musicVolume);
    this.sfxVolume = clamp01(sfxVolume);

    if (this.ctx !== null && this.sfxGain !== null && this.musicGain !== null) {
      const now = this.ctx.currentTime;
      this.sfxGain.gain.setTargetAtTime(this.sfxVolume, now, 0.02);
      const effectiveMusic = this.musicPlaying ? this.musicVolume : 0;
      this.musicGain.gain.setTargetAtTime(effectiveMusic, now, 0.04);
    }

    this.syncMusicScheduler();
  }

  setMusicPlaying(playing: boolean): void {
    this.musicPlaying = playing;
    if (this.ctx !== null && this.musicGain !== null) {
      const now = this.ctx.currentTime;
      const target = playing ? this.musicVolume : 0;
      this.musicGain.gain.setTargetAtTime(target, now, 0.06);
    }
    this.syncMusicScheduler();
  }

  playCue(cue: SoundCue): void {
    if (this.disposed || this.sfxVolume <= 0) {
      return;
    }
    switch (cue) {
      case 'move':
        this.playMove();
        break;
      case 'rotate':
        this.playRotate();
        break;
      case 'softDrop':
        this.playSoftDrop();
        break;
      case 'impact':
        this.playHardDrop();
        break;
      case 'clear':
        this.playLineClear('single', 0, false);
        break;
      case 'tetris':
        this.playLineClear('tetris', 0, false);
        break;
      case 'levelUp':
        this.playLevelUp();
        break;
      case 'hold':
        this.playHold();
        break;
      case 'gameOver':
        this.playGameOver();
        break;
      case 'start':
        this.playStart();
        break;
    }
  }

  handleEvent(event: EngineEvent): void {
    if (this.disposed || this.sfxVolume <= 0) {
      return;
    }
    switch (event.kind) {
      case 'move':
        this.playMove();
        break;
      case 'rotate':
        this.playRotate();
        break;
      case 'softDrop':
        this.playSoftDrop();
        break;
      case 'hardDrop':
        this.playHardDrop();
        break;
      case 'lock':
        this.playLock();
        break;
      case 'hold':
        this.playHold();
        break;
      case 'lineClear':
        this.playLineClear(event.clearKind, event.combo, event.backToBack);
        break;
      case 'levelUp':
        this.playLevelUp();
        break;
      case 'gameOver':
        this.playGameOver();
        break;
      case 'start':
        this.playStart();
        break;
      case 'hud':
        break;
    }
  }

  dispose(): void {
    this.disposed = true;
    this.stopMusicScheduler();
    if (this.musicFilter !== null) {
      this.musicFilter.disconnect();
      this.musicFilter = null;
    }
    if (this.musicGain !== null) {
      this.musicGain.disconnect();
      this.musicGain = null;
    }
    if (this.sfxGain !== null) {
      this.sfxGain.disconnect();
      this.sfxGain = null;
    }
    if (this.ctx !== null) {
      const ctx = this.ctx;
      this.ctx = null;
      void ctx.close().catch(() => undefined);
    }
  }

  private ensureContext(): AudioContext | null {
    if (this.disposed) {
      return null;
    }
    if (this.ctx !== null) {
      return this.ctx;
    }
    if (typeof window === 'undefined' || typeof AudioContext !== 'function') {
      return null;
    }
    try {
      const ctx = new AudioContext();
      const sfxGain = ctx.createGain();
      sfxGain.gain.value = this.sfxVolume;
      sfxGain.connect(ctx.destination);

      const musicGain = ctx.createGain();
      musicGain.gain.value = this.musicPlaying ? this.musicVolume : 0;
      musicGain.connect(ctx.destination);

      const musicFilter = ctx.createBiquadFilter();
      musicFilter.type = 'lowpass';
      musicFilter.frequency.value = 780;
      musicFilter.Q.value = 0.7;
      musicFilter.connect(musicGain);

      this.ctx = ctx;
      this.sfxGain = sfxGain;
      this.musicGain = musicGain;
      this.musicFilter = musicFilter;
      return ctx;
    } catch {
      return null;
    }
  }

  private getReadySfxTarget(): { ctx: AudioContext; destination: GainNode } | null {
    const ctx = this.ensureContext();
    if (ctx === null || this.sfxGain === null || ctx.state !== 'running') {
      return null;
    }
    return { ctx, destination: this.sfxGain };
  }

  private playTone(options: {
    ctx: AudioContext;
    destination: AudioNode;
    type: OscillatorType;
    startFreq: number;
    endFreq?: number;
    startTime: number;
    duration: number;
    peakGain: number;
    attack?: number;
    filterFreq?: number;
  }): void {
    const {
      ctx,
      destination,
      type,
      startFreq,
      endFreq,
      startTime,
      duration,
      peakGain,
      attack = 0.004,
      filterFreq,
    } = options;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, startFreq), startTime);
    if (endFreq !== undefined && endFreq !== startFreq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), startTime + duration);
    }

    const safePeak = Math.max(0.0002, peakGain);
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(safePeak, startTime + Math.min(attack, duration * 0.4));
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    if (filterFreq !== undefined) {
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(filterFreq, startTime);
      osc.connect(filter);
      filter.connect(gain);
    } else {
      osc.connect(gain);
    }

    gain.connect(destination);
    osc.start(startTime);
    osc.stop(startTime + duration + 0.015);
  }

  private playMove(): void {
    const target = this.getReadySfxTarget();
    if (target === null) {
      return;
    }
    const now = target.ctx.currentTime;
    this.playTone({
      ctx: target.ctx,
      destination: target.destination,
      type: 'triangle',
      startFreq: 250,
      endFreq: 300,
      startTime: now,
      duration: 0.036,
      peakGain: 0.13,
      filterFreq: 1350,
    });
  }

  private playRotate(): void {
    const target = this.getReadySfxTarget();
    if (target === null) {
      return;
    }
    const now = target.ctx.currentTime;
    this.playTone({
      ctx: target.ctx,
      destination: target.destination,
      type: 'triangle',
      startFreq: 430,
      endFreq: 610,
      startTime: now,
      duration: 0.055,
      peakGain: 0.14,
      filterFreq: 2100,
    });
    this.playTone({
      ctx: target.ctx,
      destination: target.destination,
      type: 'sine',
      startFreq: 860,
      endFreq: 980,
      startTime: now + 0.006,
      duration: 0.04,
      peakGain: 0.05,
    });
  }

  private playSoftDrop(): void {
    const target = this.getReadySfxTarget();
    if (target === null) {
      return;
    }
    const now = target.ctx.currentTime;
    this.playTone({
      ctx: target.ctx,
      destination: target.destination,
      type: 'sine',
      startFreq: 185,
      endFreq: 145,
      startTime: now,
      duration: 0.028,
      peakGain: 0.085,
    });
  }

  private playHold(): void {
    const target = this.getReadySfxTarget();
    if (target === null) {
      return;
    }
    const now = target.ctx.currentTime;
    this.playTone({
      ctx: target.ctx,
      destination: target.destination,
      type: 'triangle',
      startFreq: 392.0,
      startTime: now,
      duration: 0.068,
      peakGain: 0.12,
      filterFreq: 1900,
    });
    this.playTone({
      ctx: target.ctx,
      destination: target.destination,
      type: 'sine',
      startFreq: 523.25,
      startTime: now + 0.042,
      duration: 0.08,
      peakGain: 0.12,
    });
  }

  private playLock(): void {
    const target = this.getReadySfxTarget();
    if (target === null) {
      return;
    }
    const now = target.ctx.currentTime;
    this.playTone({
      ctx: target.ctx,
      destination: target.destination,
      type: 'sine',
      startFreq: 140,
      endFreq: 68,
      startTime: now,
      duration: 0.075,
      peakGain: 0.21,
    });
    this.playTone({
      ctx: target.ctx,
      destination: target.destination,
      type: 'triangle',
      startFreq: 340,
      endFreq: 190,
      startTime: now,
      duration: 0.024,
      peakGain: 0.075,
      filterFreq: 1100,
    });
  }

  private playHardDrop(): void {
    const target = this.getReadySfxTarget();
    if (target === null) {
      return;
    }
    const now = target.ctx.currentTime;
    this.playTone({
      ctx: target.ctx,
      destination: target.destination,
      type: 'sine',
      startFreq: 155,
      endFreq: 48,
      startTime: now,
      duration: 0.115,
      peakGain: 0.32,
      attack: 0.002,
    });
    this.playTone({
      ctx: target.ctx,
      destination: target.destination,
      type: 'triangle',
      startFreq: 230,
      endFreq: 95,
      startTime: now,
      duration: 0.065,
      peakGain: 0.15,
      filterFreq: 950,
    });
    this.playTone({
      ctx: target.ctx,
      destination: target.destination,
      type: 'sine',
      startFreq: 940,
      endFreq: 420,
      startTime: now,
      duration: 0.022,
      peakGain: 0.1,
      attack: 0.001,
    });
  }

  private playLineClear(clearKind: ClearKind, combo: number, backToBack: boolean): void {
    const target = this.getReadySfxTarget();
    if (target === null) {
      return;
    }
    const now = target.ctx.currentTime;
    const pitchScale = Math.pow(1.055, Math.min(Math.max(combo, 0), 8));

    if (clearKind === 'tetris') {
      const notes = [261.63, 329.63, 392.0, 523.25, 659.25, 783.99, 1046.5];
      this.playTone({
        ctx: target.ctx,
        destination: target.destination,
        type: 'sine',
        startFreq: 130.81 * pitchScale,
        startTime: now,
        duration: 0.52,
        peakGain: 0.2,
        attack: 0.015,
      });
      notes.forEach((freq, idx) => {
        const start = now + idx * 0.038;
        this.playTone({
          ctx: target.ctx,
          destination: target.destination,
          type: 'triangle',
          startFreq: freq * pitchScale,
          startTime: start,
          duration: 0.28 + idx * 0.02,
          peakGain: 0.125,
          filterFreq: 3400,
        });
        this.playTone({
          ctx: target.ctx,
          destination: target.destination,
          type: 'sine',
          startFreq: freq * 2 * pitchScale,
          startTime: start + 0.008,
          duration: 0.18,
          peakGain: 0.04,
        });
      });
      if (backToBack) {
        this.playTone({
          ctx: target.ctx,
          destination: target.destination,
          type: 'sine',
          startFreq: 1318.51 * pitchScale,
          startTime: now + 0.28,
          duration: 0.3,
          peakGain: 0.08,
        });
      }
      return;
    }

    const chord =
      clearKind === 'single'
        ? [261.63, 392.0, 523.25]
        : clearKind === 'double'
          ? [293.66, 369.99, 440.0, 554.37]
          : [329.63, 415.3, 493.88, 659.25];
    const step = clearKind === 'single' ? 0.018 : 0.026;
    const duration = clearKind === 'single' ? 0.22 : clearKind === 'double' ? 0.27 : 0.33;

    chord.forEach((freq, idx) => {
      this.playTone({
        ctx: target.ctx,
        destination: target.destination,
        type: 'triangle',
        startFreq: freq * pitchScale,
        startTime: now + idx * step,
        duration,
        peakGain: 0.115,
        filterFreq: 2600,
      });
    });
  }

  private playLevelUp(): void {
    const target = this.getReadySfxTarget();
    if (target === null) {
      return;
    }
    const now = target.ctx.currentTime;
    const notes = [440.0, 554.37, 659.25, 880.0, 1108.73];
    notes.forEach((freq, idx) => {
      const start = now + idx * 0.052;
      this.playTone({
        ctx: target.ctx,
        destination: target.destination,
        type: 'triangle',
        startFreq: freq,
        startTime: start,
        duration: 0.28,
        peakGain: 0.12,
        filterFreq: 3200,
      });
      this.playTone({
        ctx: target.ctx,
        destination: target.destination,
        type: 'sine',
        startFreq: freq * 1.5,
        startTime: start + 0.01,
        duration: 0.16,
        peakGain: 0.035,
      });
    });
  }

  private playGameOver(): void {
    const target = this.getReadySfxTarget();
    if (target === null) {
      return;
    }
    const now = target.ctx.currentTime;
    const notes = [392.0, 349.23, 311.13, 261.63];
    notes.forEach((freq, idx) => {
      this.playTone({
        ctx: target.ctx,
        destination: target.destination,
        type: 'triangle',
        startFreq: freq,
        endFreq: freq * 0.985,
        startTime: now + idx * 0.115,
        duration: 0.26,
        peakGain: 0.13,
        filterFreq: 1400,
      });
    });
  }

  private playStart(): void {
    const target = this.getReadySfxTarget();
    if (target === null) {
      return;
    }
    const now = target.ctx.currentTime;
    const notes = [329.63, 493.88, 659.25];
    notes.forEach((freq, idx) => {
      this.playTone({
        ctx: target.ctx,
        destination: target.destination,
        type: 'sine',
        startFreq: freq,
        startTime: now + idx * 0.034,
        duration: 0.16,
        peakGain: 0.1,
      });
    });
  }

  private syncMusicScheduler(): void {
    const shouldRun = !this.disposed && this.musicPlaying && this.musicVolume > 0;
    if (shouldRun) {
      if (this.musicTimerId === null && typeof window !== 'undefined') {
        this.musicTimerId = window.setInterval(this.tickMusic, MUSIC_STEP_MS);
      }
    } else {
      this.stopMusicScheduler();
    }
  }

  private stopMusicScheduler(): void {
    if (this.musicTimerId !== null && typeof window !== 'undefined') {
      window.clearInterval(this.musicTimerId);
      this.musicTimerId = null;
    }
  }

  private readonly tickMusic = (): void => {
    if (this.disposed || !this.musicPlaying || this.musicVolume <= 0) {
      return;
    }
    const ctx = this.ctx;
    const filter = this.musicFilter;
    if (ctx === null || filter === null || ctx.state !== 'running') {
      return;
    }

    const now = ctx.currentTime;
    const stepInBar = this.musicStep % 16;
    const barIndex = Math.floor(this.musicStep / 16) % BASS_PROGRESSION.length;

    if (stepInBar % 4 === 0) {
      const bassFreq = BASS_PROGRESSION[barIndex] ?? 73.42;
      this.playTone({
        ctx,
        destination: filter,
        type: 'sine',
        startFreq: bassFreq,
        startTime: now,
        duration: 0.54,
        peakGain: 0.14,
        attack: 0.025,
      });
      this.playTone({
        ctx,
        destination: filter,
        type: 'triangle',
        startFreq: bassFreq * 2,
        startTime: now,
        duration: 0.36,
        peakGain: 0.045,
        attack: 0.02,
      });
    }

    const arpNote = ARP_PATTERN[stepInBar] ?? null;
    if (arpNote !== null) {
      this.playTone({
        ctx,
        destination: filter,
        type: 'triangle',
        startFreq: arpNote,
        startTime: now,
        duration: 0.22,
        peakGain: 0.055,
        attack: 0.01,
      });
    }

    this.musicStep = (this.musicStep + 1) % 64;
  };
}
