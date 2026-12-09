let sharedAudioCtx: AudioContext | null = null;
let activeHtmlAudio: HTMLAudioElement | null = null;
let activeBufferSource: AudioBufferSourceNode | null = null;

function getAudioContext(): AudioContext | null {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!sharedAudioCtx) {
      sharedAudioCtx = new AudioCtx();
    }
    if (sharedAudioCtx.state === 'suspended') {
      sharedAudioCtx.resume().catch(() => {});
    }
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

export function unlockOsceAudio(): void {
  getAudioContext();
}

export function stopOsceBell(): void {
  try {
    if (activeHtmlAudio) {
      activeHtmlAudio.pause();
      activeHtmlAudio.currentTime = 0;
      activeHtmlAudio = null;
    }
    if (activeBufferSource) {
      activeBufferSource.stop();
      activeBufferSource.disconnect();
      activeBufferSource = null;
    }
  } catch {
    // Ignore stop errors
  }
}

export interface BellPlayOptions {
  volumePercent?: number;
  customWarningAudioUrl?: string | null;
  customEndAudioUrl?: string | null;
}

function playSynthBell(type: 'warning' | 'end' | 'test', volumePercent: number): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const scale = Math.max(0.4, Math.min(2.2, volumePercent / 100));

  // Master compressor + amplified gain so OSCE bells carry clearly in exam rooms without clipping
  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.setValueAtTime(-14, ctx.currentTime);
  compressor.knee.setValueAtTime(12, ctx.currentTime);
  compressor.ratio.setValueAtTime(6, ctx.currentTime);
  compressor.attack.setValueAtTime(0.004, ctx.currentTime);
  compressor.release.setValueAtTime(0.2, ctx.currentTime);

  const masterGain = ctx.createGain();
  masterGain.gain.setValueAtTime(scale, ctx.currentTime);

  compressor.connect(masterGain);
  masterGain.connect(ctx.destination);

  const scheduleBellStrike = (
    startOffset: number,
    baseFreq: number,
    duration: number,
    peakGain: number,
    waveType: OscillatorType = 'triangle',
    includeHarmonic = true
  ) => {
    const start = ctx.currentTime + startOffset;

    const osc1 = ctx.createOscillator();
    const gain1 = ctx.createGain();
    osc1.type = waveType;
    osc1.frequency.setValueAtTime(baseFreq, start);
    gain1.gain.setValueAtTime(0.001, start);
    gain1.gain.exponentialRampToValueAtTime(peakGain, start + 0.015);
    gain1.gain.exponentialRampToValueAtTime(0.001, start + duration);
    osc1.connect(gain1);
    gain1.connect(compressor);
    osc1.start(start);
    osc1.stop(start + duration + 0.05);

    if (includeHarmonic) {
      // Bright bell overtone at 2x + 3x frequency
      const osc2 = ctx.createOscillator();
      const gain2 = ctx.createGain();
      osc2.type = 'sine';
      osc2.frequency.setValueAtTime(baseFreq * 2, start);
      gain2.gain.setValueAtTime(0.001, start);
      gain2.gain.exponentialRampToValueAtTime(peakGain * 0.45, start + 0.012);
      gain2.gain.exponentialRampToValueAtTime(0.001, start + duration * 0.7);
      osc2.connect(gain2);
      gain2.connect(compressor);
      osc2.start(start);
      osc2.stop(start + duration + 0.04);
    }
  };

  if (type === 'warning') {
    // Clear 2-tone reminder chime (warning threshold)
    scheduleBellStrike(0, 659.25, 0.45, 0.55, 'triangle', true);
    scheduleBellStrike(0.42, 880, 0.6, 0.65, 'triangle', true);
  } else if (type === 'test') {
    scheduleBellStrike(0, 783.99, 0.35, 0.52, 'triangle', true);
    scheduleBellStrike(0.32, 1046.5, 0.55, 0.65, 'triangle', true);
  } else {
    // Loud 4-strike OSCE Time-Up Station Bell (resonant + distinct)
    scheduleBellStrike(0, 880, 0.52, 0.82, 'sawtooth', true);
    scheduleBellStrike(0.48, 1108.73, 0.55, 0.85, 'triangle', true);
    scheduleBellStrike(1.02, 880, 0.52, 0.85, 'sawtooth', true);
    scheduleBellStrike(1.5, 1108.73, 0.55, 0.88, 'triangle', true);
    scheduleBellStrike(2.05, 880, 0.9, 0.92, 'sawtooth', true);
    scheduleBellStrike(2.05, 1318.51, 0.9, 0.5, 'sine', false);
  }
}

async function playCustomAudioDataUrl(
  dataUrl: string,
  volumePercent: number,
  fallbackType: 'warning' | 'end' | 'test'
): Promise<void> {
  stopOsceBell();
  const ctx = getAudioContext();
  const scale = Math.max(0.3, Math.min(2.2, volumePercent / 100));

  if (ctx) {
    try {
      const response = await fetch(dataUrl);
      const arrayBuf = await response.arrayBuffer();
      const audioBuf = await ctx.decodeAudioData(arrayBuf);
      const source = ctx.createBufferSource();
      source.buffer = audioBuf;

      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.setValueAtTime(-16, ctx.currentTime);
      compressor.ratio.setValueAtTime(5, ctx.currentTime);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(scale, ctx.currentTime);

      source.connect(compressor);
      compressor.connect(gain);
      gain.connect(ctx.destination);

      activeBufferSource = source;
      source.onended = () => {
        if (activeBufferSource === source) {
          activeBufferSource = null;
        }
      };
      source.start(0);
      return;
    } catch {
      // Fallback to HTMLAudioElement below
    }
  }

  try {
    const audio = new Audio(dataUrl);
    audio.volume = Math.min(1, Math.max(0.1, scale));
    activeHtmlAudio = audio;
    await audio.play();
  } catch {
    playSynthBell(fallbackType, volumePercent);
  }
}

export function playOsceBell(type: 'warning' | 'end' | 'test', options?: BellPlayOptions): void {
  const volumePercent = options?.volumePercent ?? 135;
  const customUrl =
    type === 'warning'
      ? options?.customWarningAudioUrl
      : type === 'end'
      ? options?.customEndAudioUrl
      : options?.customEndAudioUrl || options?.customWarningAudioUrl;

  if (customUrl && customUrl.startsWith('data:audio/')) {
    void playCustomAudioDataUrl(customUrl, volumePercent, type);
    return;
  }

  playSynthBell(type, volumePercent);
}
