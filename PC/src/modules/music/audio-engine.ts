import rmsSource from "../../audio/rms-worklet.js?raw";
import {
  hasMeterConsumers,
  publishMeter,
  subscribeMeterDemand,
} from "../../lib/audio-meter";
import {
  EQ_FREQUENCIES,
  processingGain,
  defaultAudioSettings,
  type AudioSettings,
  type ReplayGain,
} from "../../lib/music-audio";
export function needsAudioGraph(s: AudioSettings) {
  return (
    s.eqEnabled ||
    s.replayGain !== "off" ||
    s.leveling === true ||
    !!s.outputDevice
  );
}
export function createProcessingGraph(
  context: BaseAudioContext,
  source: AudioNode,
) {
  const preamp = context.createGain();
  const bands = EQ_FREQUENCIES.map((f) => {
    const node = context.createBiquadFilter();
    node.type = "peaking";
    node.frequency.value = Math.min(f, context.sampleRate * 0.49);
    node.Q.value = Math.SQRT2;
    return node;
  });
  const limiter = context.createDynamicsCompressor(),
    levelInput = context.createGain();
  let leveler: AudioWorkletNode | undefined,
    route = "",
    lastTrack: string | undefined;
  let settings = defaultAudioSettings(),
    tags: ReplayGain | undefined,
    track: string | undefined,
    metering = false;
  let responseKey = "",
    peakDb = 0;
  const disconnect = () => {
    source.disconnect();
    preamp.disconnect();
    bands.forEach((b) => b.disconnect());
    levelInput.disconnect();
    leveler?.disconnect();
    limiter.disconnect();
  };
  function update(
    next: AudioSettings,
    nextTags?: ReplayGain,
    trackId?: string,
    meter = false,
  ) {
    settings = next;
    tags = nextTags;
    track = trackId;
    metering = meter;
    const immediate = trackId !== lastTrack;
    lastTrack = trackId;
    const protection =
      settings.preventClipping &&
      (settings.eqEnabled ||
        settings.replayGain !== "off" ||
        settings.leveling === true);
    const processed =
      settings.eqEnabled ||
      settings.replayGain !== "off" ||
      settings.leveling === true ||
      metering;
    const useLeveler = !!leveler && (settings.leveling === true || metering);
    const nextRoute = [
      processed,
      settings.eqEnabled,
      useLeveler,
      protection,
    ].join(":");
    if (nextRoute !== route) {
      disconnect();
      route = nextRoute;
      if (!processed) source.connect(context.destination);
      else {
        source.connect(preamp);
        let previous: AudioNode = preamp;
        if (settings.eqEnabled)
          for (const band of bands) {
            previous.connect(band);
            previous = band;
          }
        previous.connect(levelInput);
        previous = levelInput;
        if (useLeveler) {
          previous.connect(leveler!);
          previous = leveler!;
        }
        if (protection) {
          previous.connect(limiter);
          previous = limiter;
        }
        previous.connect(context.destination);
      }
    }
    leveler?.port.postMessage({
      enabled: settings.leveling === true,
      meter: metering,
      reset: immediate,
    });
    const key = JSON.stringify([
      settings.eqEnabled,
      settings.preventClipping,
      settings.bands,
    ]);
    if (key !== responseKey) {
      responseKey = key;
      peakDb = 0;
      if (settings.eqEnabled && settings.preventClipping) {
        const frequencies = Float32Array.from(
          { length: 2048 },
          (_, i) =>
            20 *
            (Math.min(20000, context.sampleRate * 0.49) / 20) ** (i / 2047),
        );
        const product = new Float64Array(2048).fill(1),
          magnitude = new Float32Array(2048),
          phase = new Float32Array(2048);
        bands.forEach((band, i) => {
          const probe = context.createBiquadFilter();
          probe.type = band.type;
          probe.frequency.value = band.frequency.value;
          probe.Q.value = band.Q.value;
          probe.gain.value = settings.bands[i];
          probe.getFrequencyResponse(frequencies, magnitude, phase);
          for (let j = 0; j < product.length; j++) product[j] *= magnitude[j];
          probe.disconnect();
        });
        peakDb = 20 * Math.log10(Math.max(1, ...product));
      }
    }
    bands.forEach((band, i) => {
      const value = settings.eqEnabled ? settings.bands[i] : 0;
      band.gain.cancelScheduledValues(context.currentTime);
      if (immediate) band.gain.setValueAtTime(value, context.currentTime);
      else band.gain.setTargetAtTime(value, context.currentTime, 0.02);
    });
    const result = processingGain(settings, tags, peakDb);
    preamp.gain.cancelScheduledValues(context.currentTime);
    if (immediate)
      preamp.gain.setValueAtTime(result.linear, context.currentTime);
    else preamp.gain.setTargetAtTime(result.linear, context.currentTime, 0.02);
    limiter.threshold.value = protection ? -1 : 0;
    limiter.knee.value = 0;
    limiter.ratio.value = protection ? 20 : 1;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.1;
    return result;
  }
  update(settings);
  return {
    bands,
    preamp,
    limiter,
    update,
    attachLeveler(node: AudioWorkletNode) {
      leveler = node;
      route = "";
      update(settings, tags, track, metering);
    },
    disconnect,
  };
}
export class MusicAudioEngine {
  readonly context: AudioContext;
  readonly graph: ReturnType<typeof createProcessingGraph>;
  private ready?: Promise<void>;
  private readonly fadeGain:GainNode;
  private settings = defaultAudioSettings();
  private tags?: ReplayGain;
  private track?: string;
  private stopMeter: () => void;
  private visibility = () => this.update(this.settings, this.tags, this.track);
  constructor(private element: HTMLAudioElement) {
    this.context = new AudioContext();
    this.fadeGain=this.context.createGain();
    this.context.createMediaElementSource(element).connect(this.fadeGain);
    this.graph=createProcessingGraph(this.context,this.fadeGain);
    this.stopMeter = subscribeMeterDemand(this.visibility);
    document.addEventListener("visibilitychange", this.visibility);
    if (element.paused) this.suspend();
  }
  update(settings: AudioSettings, tags?: ReplayGain, trackId?: string) {
    this.settings = settings;
    this.tags = tags;
    this.track = trackId;
    const metering = hasMeterConsumers();
    this.graph.update(settings, tags, trackId, metering);
    if ((settings.leveling || metering) && !this.ready) {
      const url = URL.createObjectURL(
        new Blob([rmsSource], { type: "text/javascript" }),
      );
      this.ready = this.context.audioWorklet
        .addModule(url)
        .finally(() => URL.revokeObjectURL(url))
        .then(() => {
          if (this.context.state === "closed") return;
          const node = new AudioWorkletNode(this.context, "archive-rms");
          node.port.onmessage = (e) => publishMeter(e.data);
          this.graph.attachLeveler(node);
          this.graph.update(
            this.settings,
            this.tags,
            this.track,
            hasMeterConsumers(),
          );
        });
      void this.ready.catch(() => {});
    }
  }
  fade(from:number,to:number,seconds=0){
    const now=this.context.currentTime,gain=this.fadeGain.gain;
    gain.cancelScheduledValues(now);gain.setValueAtTime(Math.max(0,Math.min(1,from)),now);
    if(seconds>0)gain.linearRampToValueAtTime(Math.max(0,Math.min(1,to)),now+seconds);
    else gain.setValueAtTime(Math.max(0,Math.min(1,to)),now);
  }
  async setOutput(id: string) {
    const ctx = this.context as AudioContext & {
      setSinkId?: (id: string) => Promise<void>;
    };
    if (!ctx.setSinkId) {
      if (id)
        throw Error("이 WebView2 버전은 출력 장치 선택을 지원하지 않습니다.");
      return;
    }
    await ctx.setSinkId(id);
  }
  async resume() {
    await this.context.resume();
    if (this.settings.leveling) await this.ready;
  }
  suspend() {
    if (this.context.state !== "closed")
      void this.context.suspend().catch(() => {});
  }
  close() {
    this.stopMeter();
    document.removeEventListener("visibilitychange", this.visibility);
    this.graph.disconnect();
    void this.context.close();
  }
}
