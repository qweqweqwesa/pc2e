class ArchiveRms extends AudioWorkletProcessor {
  constructor() {
    super();
    this.enabled = false;
    this.meter = false;
    this.energy = 0;
    this.gain = 1;
    this.frames = 0;
    this.port.onmessage = (e) => {
      this.enabled = e.data.enabled === true;
      this.meter = e.data.meter === true;
      if (e.data.reset) {
        this.energy = 0;
        this.gain = 1;
      }
    };
  }
  process(inputs, outputs) {
    const input = inputs[0],
      output = outputs[0];
    if (!input.length || !output.length) return true;
    const n = input[0].length;
    if (!this.enabled && !this.meter) {
      for (let c = 0; c < output.length; c++)
        output[c].set(input[c] ?? input[0]);
      return true;
    }
    let energy = 0,
      peak = 0;
    for (const c of input)
      for (let i = 0; i < n; i++) {
        energy += c[i] * c[i];
        peak = Math.max(peak, Math.abs(c[i]));
      }
    energy /= Math.max(1, n * input.length);
    this.energy +=
      (1 - Math.exp(-n / (sampleRate * 1.5))) * (energy - this.energy);
    const target =
      this.enabled && energy > 0.00000316 && this.energy > 0.00000316
        ? Math.min(3.981, Math.max(0.126, 0.1 / Math.sqrt(this.energy)))
        : 1;
    const k = 1 - Math.exp(-1 / (sampleRate * (target < this.gain ? 0.15 : 3)));
    let outEnergy = 0;
    for (let i = 0; i < n; i++) {
      this.gain += k * (target - this.gain);
      for (let c = 0; c < output.length; c++) {
        const v = (input[c]?.[i] ?? input[0]?.[i] ?? 0) * this.gain;
        output[c][i] = v;
        outEnergy += v * v;
      }
    }
    this.frames += n;
    if (this.meter && this.frames >= sampleRate / 10) {
      this.frames = 0;
      const db = (v) => 20 * Math.log10(Math.max(1e-6, v));
      this.port.postMessage({
        inputDb: db(Math.sqrt(energy)),
        outputDb: db(Math.sqrt(outEnergy / (n * output.length))),
        peakDb: db(peak),
        gainDb: db(this.gain),
      });
    }
    return true;
  }
}
registerProcessor("archive-rms", ArchiveRms);
