// Standalone AudioWorkletProcessor executing YIN (CMNDF + parabolic interpolation)
// off the main thread for smooth 60fps UI rendering (SPEC v1.1.0 §5E).

class PitchWorkletProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.bufferSize = 4096;
    this.hopSize = 512;
    this.ring = new Float32Array(this.bufferSize);
    this.frame = new Float32Array(this.bufferSize);
    this.cmndf = new Float32Array(2049);
    this.writeIndex = 0;
    this.samplesSinceAnalysis = 0;
    this.filled = false;

    this.minHz = 55;
    this.maxHz = 4200;
    this.yinThreshold = 0.15;

    this.port.onmessage = (event) => {
      const msg = event.data;
      if (msg && msg.type === 'config') {
        if (typeof msg.minHz === 'number' && msg.minHz > 15) this.minHz = msg.minHz;
        if (typeof msg.maxHz === 'number' && msg.maxHz > this.minHz) this.maxHz = msg.maxHz;
        if (typeof msg.yinThreshold === 'number') this.yinThreshold = msg.yinThreshold;
      }
    };
  }

  analyzeFrame() {
    const n = this.bufferSize;
    const frame = this.frame;

    // Linearize ring buffer
    const firstPart = n - this.writeIndex;
    frame.set(this.ring.subarray(this.writeIndex), 0);
    frame.set(this.ring.subarray(0, this.writeIndex), firstPart);

    // Compute RMS dBFS
    let sumSq = 0;
    for (let i = 0; i < n; i++) {
      const s = frame[i];
      sumSq += s * s;
    }
    const rms = Math.sqrt(sumSq / n);
    const rmsDb = rms <= 1e-10 ? -100 : 20 * Math.log10(rms);

    if (rmsDb <= -72) {
      this.port.postMessage({ frequencyHz: 0, clarity: 0, rmsDb });
      return;
    }

    const halfN = n >> 1;
    const integrationWindow = 1024;
    const minTau = Math.max(2, Math.floor(sampleRate / this.maxHz));
    const maxTau = Math.min(halfN - 1, Math.ceil(sampleRate / this.minHz));

    if (minTau >= maxTau) {
      this.port.postMessage({ frequencyHz: 0, clarity: 0, rmsDb });
      return;
    }

    const cmndf = this.cmndf;
    cmndf[0] = 1;
    let runningSum = 0;

    for (let tau = 1; tau <= maxTau; tau++) {
      let diff = 0;
      for (let i = 0; i < integrationWindow; i++) {
        const delta = frame[i] - frame[i + tau];
        diff += delta * delta;
      }
      runningSum += diff;
      cmndf[tau] = runningSum > 0 ? (diff * tau) / runningSum : 1;
    }

    let tauEstimate = -1;
    for (let tau = minTau; tau <= maxTau; tau++) {
      if (cmndf[tau] < this.yinThreshold) {
        while (tau + 1 <= maxTau && cmndf[tau + 1] < cmndf[tau]) {
          tau++;
        }
        tauEstimate = tau;
        break;
      }
    }

    if (tauEstimate === -1) {
      let minVal = Infinity;
      for (let tau = minTau; tau <= maxTau; tau++) {
        if (cmndf[tau] < minVal) {
          minVal = cmndf[tau];
          tauEstimate = tau;
        }
      }
    }

    if (tauEstimate <= 0) {
      this.port.postMessage({ frequencyHz: 0, clarity: 0, rmsDb });
      return;
    }

    let betterTau = tauEstimate;
    if (tauEstimate > 1 && tauEstimate < maxTau) {
      const s0 = cmndf[tauEstimate - 1];
      const s1 = cmndf[tauEstimate];
      const s2 = cmndf[tauEstimate + 1];
      const denom = 2 * (2 * s1 - s2 - s0);
      if (Math.abs(denom) > 1e-12) {
        const shift = (s2 - s0) / denom;
        if (Math.abs(shift) <= 1) {
          betterTau = tauEstimate + shift;
        }
      }
    }

    const frequencyHz = sampleRate / betterTau;
    const clarity = Math.max(0, Math.min(1, 1 - cmndf[tauEstimate]));

    if (frequencyHz < this.minHz || frequencyHz > this.maxHz || !Number.isFinite(frequencyHz)) {
      this.port.postMessage({ frequencyHz: 0, clarity: 0, rmsDb });
      return;
    }

    this.port.postMessage({ frequencyHz, clarity, rmsDb });
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0) return true;
    const channel = input[0];
    if (!channel || channel.length === 0) return true;

    const n = this.bufferSize;
    for (let i = 0; i < channel.length; i++) {
      this.ring[this.writeIndex] = channel[i];
      this.writeIndex++;
      if (this.writeIndex >= n) {
        this.writeIndex = 0;
        this.filled = true;
      }
    }

    this.samplesSinceAnalysis += channel.length;
    if (this.filled && this.samplesSinceAnalysis >= this.hopSize) {
      this.samplesSinceAnalysis = 0;
      this.analyzeFrame();
    }

    return true;
  }
}

registerProcessor('pitch-worklet-processor', PitchWorkletProcessor);
