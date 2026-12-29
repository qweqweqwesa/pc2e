import { invoke } from "@tauri-apps/api/core";
import { isDesktop } from "../desktop";
import { repository } from "../../core/repository";
export class ArcadeStore<T> {
  data: T;
  revision = 0;
  private queue: Promise<unknown> = Promise.resolve();
  private loading: Promise<T> | null = null;
  private epoch = repository.session().epoch;
  constructor(
    readonly key: string,
    initial: T,
  ) {
    this.data = initial;
  }
  load(): Promise<T> {
    if (this.loading) return this.loading;
    this.loading = this.read().catch((e) => {
      this.loading = null;
      throw e;
    });
    return this.loading;
  }
  private async read() {
    const record = isDesktop
      ? await invoke<{ data: T | null; revision: number }>("arcade_read", {
          key: this.key,
          session: this.epoch,
        })
      : JSON.parse(
          localStorage.getItem("archive.preview.arcade." + this.key) ??
            '{"data":null,"revision":0}',
        );
    this.data = record.data ?? this.data;
    this.revision = record.revision;
    return this.data;
  }
  update(fn: (data: T) => T): Promise<T> {
    const next = this.queue.then(async () => {
      if (repository.session().epoch !== this.epoch)
        throw Error("계정이 변경되었습니다.");
      const data = fn(this.data);
      const record = { data, revision: this.revision + 1 };
      if (isDesktop)
        await invoke("arcade_write", {
          key: this.key,
          session: this.epoch,
          data,
          expectedRevision: this.revision,
        });
      else {
        const old = JSON.parse(
          localStorage.getItem("archive.preview.arcade." + this.key) ??
            '{"revision":0}',
        );
        if (old.revision !== this.revision)
          throw Error("다른 창에서 기록이 변경되었습니다. 다시 열어 주세요.");
        localStorage.setItem(
          "archive.preview.arcade." + this.key,
          JSON.stringify(record),
        );
      }
      this.data = data;
      this.revision = record.revision;
      return data;
    });
    this.queue = next.catch(() => {});
    return next;
  }
}
