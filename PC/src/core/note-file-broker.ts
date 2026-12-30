import { isDesktop } from "../lib/desktop";
import { repository } from "./repository";
import type { Note } from "../lib/model";
import { isNoteAttachment, type NoteAttachment } from "../lib/note-attachment";
import { noteFileOwner, registerNoteFileDownloader } from "./note-files";
import { attachmentSyncChanged } from "./attachment-status";
type Request = {
  requestId: string;
  attachmentId: string;
  fileName: string;
  size: number;
  sha256?: string;
  owner: string;
  epoch: string;
  replyTo: string;
};
let serve: ((file: NoteAttachment) => Promise<void>) | undefined;
let announce = () => {};
export function registerMainFileServer(
  handler: (file: NoteAttachment) => Promise<void>,
) {
  serve = handler;
  announce();
  return () => {
    if (serve === handler) {
      serve = undefined;
      announce();
    }
  };
}
let initialized: Promise<void> | undefined;
export function initializeNoteFileBroker(
  readNotes?: () => unknown[],
): Promise<void> {
  if (!isDesktop) return Promise.resolve();
  return (initialized ??= (async () => {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    const { listen, emitTo, emit } = await import("@tauri-apps/api/event");
    const label = getCurrentWindow().label;
    if (label === "main") {
      announce = () => {
        void emit("notes:files:availability", {
          epoch: repository.session().epoch,
        }).catch(() => {});
      };
      await listen<Request>("notes:files:request", (event) => {
        const request = event.payload;
        if (
          !request ||
          typeof request.replyTo !== "string" ||
          !/^note-[A-Za-z0-9_-]{1,100}$/.test(request.replyTo) ||
          typeof request.requestId !== "string" ||
          !/^[a-f0-9-]{36}$/.test(request.requestId)
        )
          return;
        void (async () => {
          let error = "";
          try {
            const current = repository.session(),
              handler = serve;
            if (
              !current.uid ||
              request.epoch !== current.epoch ||
              request.owner !== noteFileOwner(current)
            )
              throw Error("첨부 파일 계정이 변경되었습니다.");
            if (!handler)
              throw Error("기본 창에서 동기화를 시작한 뒤 다시 불러오세요.");
            const notes = readNotes
              ? readNotes()
              : (await repository.list<{ id: string }>("note")).map(
                  (row) => row.data,
                );
            if (
              repository.session().epoch !== current.epoch ||
              serve !== handler
            )
              throw Error("첨부 파일 연결이 중지되었습니다.");
            let file: NoteAttachment | undefined;
            for (const note of notes) {
              if (!note || typeof note !== "object") continue;
              const candidate = note as Partial<Note>;
              if (
                candidate.deleted ||
                candidate.locked ||
                !Array.isArray(candidate.attachments)
              )
                continue;
              file = candidate.attachments.find(
                (file) =>
                  isNoteAttachment(file) &&
                  file.id === request.attachmentId &&
                  file.owner === request.owner &&
                  file.fileName === request.fileName &&
                  file.size === request.size &&
                  file.sha256 === request.sha256,
              );
              if (file) break;
            }
            if (!file)
              throw Error("현재 계정의 메모에서 첨부 파일을 찾지 못했습니다.");
            await handler(file);
          } catch (cause) {
            error = cause instanceof Error ? cause.message : String(cause);
          }
          await emitTo(request.replyTo, "notes:files:reply", {
            requestId: request.requestId,
            epoch: request.epoch,
            error,
          });
        })().catch(() => {});
      });
    } else if (/^note-[A-Za-z0-9_-]{1,100}$/.test(label)) {
      registerNoteFileDownloader(async (file, owner) => {
        const session = repository.session();
        if (!session.uid || owner !== noteFileOwner(session))
          throw Error("기본 창에서 계정을 연결하세요.");
        const requestId = crypto.randomUUID();
        let cancelled = false;
        const unlisteners: (() => void)[] = [];
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          await new Promise<void>((resolve, reject) => {
            timer = setTimeout(
              () =>
                reject(
                  Error(
                    "기본 창의 첨부 다운로드 응답이 없습니다. 기본 창에서 연결 상태를 확인하세요.",
                  ),
                ),
              90_000,
            );
            void listen<{ requestId: string; epoch: string; error: string }>(
              "notes:files:reply",
              (event) => {
                if (event.payload.requestId !== requestId) return;
                if (
                  repository.session().epoch !== session.epoch ||
                  event.payload.epoch !== session.epoch
                )
                  reject(Error("계정이 변경되었습니다."));
                else if (event.payload.error)
                  reject(Error(event.payload.error));
                else resolve();
              },
            )
              .then((unlisten) => {
                if (cancelled) {
                  unlisten();
                  return;
                }
                unlisteners.push(unlisten);
                return emitTo("main", "notes:files:request", {
                  requestId,
                  attachmentId: file.id,
                  fileName: file.fileName,
                  size: file.size,
                  sha256: file.sha256,
                  owner,
                  epoch: session.epoch,
                  replyTo: label,
                });
              })
              .catch(reject);
          });
        } finally {
          cancelled = true;
          if (timer) clearTimeout(timer);
          for (const unlisten of unlisteners) unlisten();
        }
      });
      await listen<{ epoch: string }>("notes:files:availability", (event) => {
        if (event.payload.epoch === repository.session().epoch)
          attachmentSyncChanged();
      });
      attachmentSyncChanged();
    }
  })());
}
