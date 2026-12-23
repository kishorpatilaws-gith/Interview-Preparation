// Downmixes to mono, decimates to the target rate (box filter) and posts 16-bit PCM chunks with their RMS level.
class PcmTap extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const { targetRate, chunkSamples } = options.processorOptions;
    this.step = sampleRate / targetRate;
    this.chunk = new Int16Array(chunkSamples);
    this.filled = 0;
    this.sumSquares = 0;
    this.acc = 0;
    this.accCount = 0;
    this.phase = 0;
  }

  process(inputs) {
    const channels = inputs[0];
    if (!channels || channels.length === 0) return true;

    for (let i = 0; i < channels[0].length; i++) {
      let mono = 0;
      for (let c = 0; c < channels.length; c++) mono += channels[c][i];
      this.acc += mono / channels.length;
      this.accCount++;
      this.phase += 1;
      if (this.phase < this.step) continue;

      this.phase -= this.step;
      const v = Math.max(-1, Math.min(1, this.acc / this.accCount));
      this.acc = 0;
      this.accCount = 0;
      this.sumSquares += v * v;
      this.chunk[this.filled++] = v < 0 ? v * 0x8000 : v * 0x7fff;

      if (this.filled === this.chunk.length) {
        const pcm = this.chunk.buffer;
        this.port.postMessage({ pcm, rms: Math.sqrt(this.sumSquares / this.filled) }, [pcm]);
        this.chunk = new Int16Array(this.filled);
        this.filled = 0;
        this.sumSquares = 0;
      }
    }
    return true;
  }
}

registerProcessor("pcm-tap", PcmTap);
