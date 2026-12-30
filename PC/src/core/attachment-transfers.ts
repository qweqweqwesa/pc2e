import {
  blobSha256,
  isNoteAttachment,
  type NoteAttachment,
} from "../lib/note-attachment.ts";
import { syncErrorMessage } from "./sync-errors.ts";
export interface AttachmentManifest {
  size: number;
  sha256: string;
  fileName: string;
  owner: string;
}
export interface AttachmentLocal {
  read(file: NoteAttachment): Promise<Blob | null>;
  cache(file: NoteAttachment, data: Blob, signal: AbortSignal): Promise<void>;
}
export interface AttachmentRemote {
  metadata(file: NoteAttachment): Promise<AttachmentManifest | null>;
  upload(
    file: NoteAttachment,
    data: Blob,
    hash: string,
    signal: AbortSignal,
    progress: (bytes: number) => void,
  ): Promise<void>;
  download(file: NoteAttachment, signal: AbortSignal): Promise<Blob>;
}
export interface AttachmentTransferState {
  phase: "waiting" | "uploading" | "downloading" | "ready" | "error";
  bytes: number;
  total: number;
  error: string;
}
export class AttachmentTransfers {
  private abort = new AbortController();
  private jobs = new Map<
    string,
    { fingerprint: string; promise: Promise<void> }
  >();
  private uploaded = new Map<string, AttachmentManifest>();
  private active = 0;
  private queue: (() => void)[] = [];
  private owner: string;
  private local: AttachmentLocal;
  private remote: AttachmentRemote;
  private valid: () => boolean;
  private publish: (
    file: NoteAttachment,
    state: AttachmentTransferState,
  ) => void;
  constructor(
    owner: string,
    local: AttachmentLocal,
    remote: AttachmentRemote,
    valid: () => boolean,
    publish: (
      file: NoteAttachment,
      state: AttachmentTransferState,
    ) => void = () => {},
  ) {
    this.owner = owner;
    this.local = local;
    this.remote = remote;
    this.valid = valid;
    this.publish = publish;
  }
  stop() {
    this.abort.abort();
    this.uploaded.clear();
    for (const run of this.queue.splice(0)) run();
  }
  private async bounded(work: () => Promise<void>) {
    await new Promise<void>((resolve, reject) => {
      const run = () => {
        if (this.abort.signal.aborted) {
          reject(Error("첨부 파일 연결이 중지되었습니다."));
          return;
        }
        this.active++;
        resolve();
      };
      if (this.active < 2) run();
      else this.queue.push(run);
    });
    try {
      this.check();
      await work();
    } finally {
      this.active--;
      this.queue.shift()?.();
    }
  }
  private check() {
    if (this.abort.signal.aborted || !this.valid())
      throw Error("첨부 파일 연결이 중지되거나 계정이 변경되었습니다.");
  }
  private validate(file: NoteAttachment) {
    this.check();
    if (
      !isNoteAttachment(file) ||
      file.owner !== this.owner ||
      this.owner === "guest"
    )
      throw Error("현재 계정의 첨부 파일이 아닙니다.");
  }
  private manifest(
    file: NoteAttachment,
    data: AttachmentManifest,
    hash?: string,
  ) {
    if (
      data.owner !== file.owner ||
      data.fileName !== file.fileName ||
      data.size !== file.size ||
      !/^[a-f0-9]{64}$/.test(data.sha256) ||
      (file.sha256 && data.sha256 !== file.sha256) ||
      (hash && data.sha256 !== hash)
    )
      throw Error(
        "첨부 파일 무결성 확인에 실패했습니다. 원본 파일은 유지됩니다.",
      );
  }
  private job(
    file: NoteAttachment,
    kind: "upload" | "download",
    work: () => Promise<void>,
  ) {
    this.validate(file);
    const id = `${kind}/${file.id}`,
      fingerprint = JSON.stringify([
        file.fileName,
        file.size,
        file.sha256,
        file.owner,
      ]);
    const old = this.jobs.get(id);
    if (old) {
      if (old.fingerprint !== fingerprint)
        return Promise.reject(
          Error("동일한 첨부 ID의 내용이 일치하지 않습니다."),
        );
      return old.promise;
    }
    const promise = this.bounded(work)
      .then(() => {
        this.check();
        this.publish(file, {
          phase: "ready",
          bytes: file.size,
          total: file.size,
          error: "",
        });
      })
      .catch((error) => {
        if (!this.abort.signal.aborted && this.valid())
          this.publish(file, {
            phase: "error",
            bytes: 0,
            total: file.size,
            error: syncErrorMessage(error),
          });
        throw error;
      })
      .finally(() => {
        if (this.jobs.get(id)?.promise === promise) this.jobs.delete(id);
      });
    this.jobs.set(id, { fingerprint, promise });
    return promise;
  }
  async verifiedLocal(file:NoteAttachment):Promise<boolean> {
    this.validate(file);
    if(!file.sha256)return false;
    const blob=await this.local.read(file);
    this.check();
    if(!blob || blob.size!==file.size)return false;
    const hash=await blobSha256(blob);
    this.check();
    return hash===file.sha256;
  }
  ensureUploaded(file: NoteAttachment): Promise<void> {
    return this.job(file, "upload", async () => {
      this.check();
      const known = this.uploaded.get(file.id);
      if (known) {
        this.manifest(file, known);
        // Another device can reset the remote files while this app stays open.
        const confirmed = await this.remote.metadata(file);
        this.check();
        if (confirmed) {
          this.manifest(file, confirmed, known.sha256);
          return;
        }
      }
      this.publish(file, {
        phase: "uploading",
        bytes: 0,
        total: file.size,
        error: "",
      });
      const blob = await this.local.read(file);
      this.check();
      const existing = known ? null : await this.remote.metadata(file);
      this.check();
      if (!blob) {
        if (!existing)
          throw Error(
            "첨부 원본이 이 기기와 서버에 없습니다. 원본 기기에서 동기화하세요.",
          );
        this.manifest(file, existing);
        this.uploaded.set(file.id, existing);
        return;
      }
      if (blob.size !== file.size)
        throw Error("첨부 원본 크기가 변경되었습니다.");
      const hash = await blobSha256(blob);
      this.check();
      if ((file.sha256 && file.sha256 !== hash) || (known && known.sha256 !== hash))
        throw Error("첨부 원본 내용이 변경되었습니다.");
      if (existing) this.manifest(file, existing, hash);
      else {
        try {
          await this.remote.upload(
            file,
            blob,
            hash,
            this.abort.signal,
            (bytes) => {
              if (!this.abort.signal.aborted && this.valid())
                this.publish(file, {
                  phase: "uploading",
                  bytes,
                  total: file.size,
                  error: "",
                });
            },
          );
        } catch (error) {
          this.check();
          // A second window may have completed the immutable object first.
          const raced = await this.remote.metadata(file);
          this.check();
          if (!raced) throw error;
          this.manifest(file, raced, hash);
        }
      }
      this.check();
      this.uploaded.set(file.id, {
        size: file.size,
        sha256: hash,
        fileName: file.fileName,
        owner: file.owner,
      });
    });
  }
  ensureLocal(file: NoteAttachment): Promise<void> {
    return this.job(file, "download", async () => {
      const local = await this.local.read(file);
      this.check();
      if (
        local &&
        local.size === file.size &&
        (!file.sha256 || (await blobSha256(local)) === file.sha256)
      )
        return;
      this.check();
      this.publish(file, {
        phase: "downloading",
        bytes: 0,
        total: file.size,
        error: "",
      });
      const metadata = await this.remote.metadata(file);
      this.check();
      if (!metadata)
        throw Error(
          "서버에 첨부 파일이 없습니다. 원본 기기의 업로드를 확인하세요.",
        );
      this.manifest(file, metadata);
      const blob = await this.remote.download(file, this.abort.signal);
      this.check();
      if (
        blob.size !== file.size ||
        (await blobSha256(blob)) !== metadata.sha256
      )
        throw Error("내려받은 첨부 파일이 손상되어 저장하지 않았습니다.");
      this.check();
      await this.local.cache(file, blob, this.abort.signal);
      this.check();
    });
  }
}
