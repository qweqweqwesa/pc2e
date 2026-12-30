import { invoke } from "@tauri-apps/api/core";
export interface SourceCandidate {
  token: string;
  name: string;
  relativePath: string;
  size: number;
  fingerprint: string;
  external?: boolean;
}
export class SourceSlice extends Blob {
  private token: string;
  private epoch: string;
  private start: number;
  private end: number;
  private external: boolean;
  constructor(
    token: string,
    epoch: string,
    start: number,
    end: number,
    external = false,
  ) {
    super([]);
    this.external = external;
    this.token = token;
    this.epoch = epoch;
    this.start = start;
    this.end = end;
  }
  override get size() {
    return this.end - this.start;
  }
  override slice(start = 0, end = this.size) {
    const norm = (n: number) =>
      n < 0 ? Math.max(0, this.size + n) : Math.min(this.size, n);
    const a = norm(start),
      b = Math.max(a, norm(end));
    return new SourceSlice(
      this.token,
      this.epoch,
      this.start + a,
      this.start + b,
      this.external,
    );
  }
  override async arrayBuffer(): Promise<ArrayBuffer> {
    if (this.size > 8 * 1024 * 1024)
      throw Error("태그 읽기 범위가 너무 큽니다.");
    const bytes = new Uint8Array(this.size);
    for (let n = 0; n < this.size; n += 1024 * 1024) {
      const value = await invoke<string>(
        this.external ? "music_external_read" : "music_source_read",
        {
          token: this.token,
          session: this.epoch,
          offset: this.start + n,
          length: Math.min(1024 * 1024, this.size - n),
        },
      );
      bytes.set(
        Uint8Array.from(atob(value), (c) => c.charCodeAt(0)),
        n,
      );
    }
    return bytes.buffer;
  }
  override stream(): ReadableStream<Uint8Array<ArrayBuffer>> {
    let offset = 0;
    const source = this;
    return new ReadableStream({
      async pull(controller) {
        try {
          if (offset >= source.size) {
            controller.close();
            return;
          }
          const chunk = new Uint8Array(
            await source.slice(offset, offset + 1024 * 1024).arrayBuffer(),
          );
          offset += chunk.length;
          controller.enqueue(chunk);
        } catch (e) {
          controller.error(e);
        }
      },
    });
  }
}
export class SourceFile extends File {
  readonly importFingerprint: string;
  readonly external: boolean;
  readonly token: string;
  private source: SourceSlice;
  constructor(v: SourceCandidate, epoch: string) {
    super([], v.name);
    this.external = !!v.external;
    this.token = v.token;
    this.source = new SourceSlice(v.token, epoch, 0, v.size, !!v.external);
    this.importFingerprint = v.fingerprint;
    Object.defineProperty(this, "webkitRelativePath", {
      value: v.relativePath,
    });
  }
  override get size() {
    return this.source.size;
  }
  override slice(start = 0, end = this.size) {
    return this.source.slice(start, end);
  }
  override stream() {
    return this.source.stream();
  }
  override arrayBuffer() {
    return this.source.arrayBuffer();
  }
}
