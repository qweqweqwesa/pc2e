import { useEffect, useRef, useState } from "react";
import { Modal } from "../../components/Controls";
import {
  clearAttachmentState,
  useAttachmentState,
  useAttachmentSyncGeneration,
} from "../../core/attachment-status";
import { beginExternalWrite } from "../../core/data-store";
import {
  noteFileSource,
  openNoteFile,
  type NoteAttachment,
} from "../../core/note-files";
export function AttachmentCard({
  attachment,
  owner,
  remove,
  notice,
  onMarkup,
  onOpenPdf,
  onInsert,
}: {
  onInsert?:()=>void;
  onMarkup?: () => void;
  onOpenPdf?: () => void;
  attachment: NoteAttachment;
  owner: string;
  remove: () => void;
  notice: (v: string) => void;
}) {
  const transfer = useAttachmentState(attachment),
    generation = useAttachmentSyncGeneration();
  const [retry, setRetry] = useState(0);
  const [url, setUrl] = useState(""),
    [error, setError] = useState("");
  useEffect(() => {
    setUrl("");
    setError("");
    let active = true,
      release = () => {};
    void noteFileSource(attachment, owner)
      .then((source) => {
        if (active) {
          setUrl(source.url);
          release = source.release;
        } else source.release();
      })
      .catch((error) => {
        if (active)
          setError(error instanceof Error ? error.message : String(error));
      });
    return () => {
      active = false;
      release();
    };
  }, [
    attachment.id,
    attachment.sha256,
    attachment.fileName,
    owner,
    retry,
    generation,
  ]);
  return (
    <figure className="notes-attachment-card">
      {onInsert&&<button type="button" className="secondary" onClick={onInsert}>본문에 삽입</button>}
      {url && attachment.mime.startsWith("image/") && (
        <img
          src={url}
          alt={attachment.name}
          onError={() => setError("이미지를 읽지 못했습니다.")}
        />
      )}{" "}
      {url && attachment.mime.startsWith("audio/") && (
        <audio controls src={url} />
      )}{" "}
      {url && attachment.mime.startsWith("video/") && (
        <video controls src={url} />
      )}
      {onMarkup && attachment.mime.startsWith("image/") && (
        <button onClick={onMarkup}>마크업</button>
      )}
      <figcaption>
        <button
          onClick={() => {
            if (
              onOpenPdf &&
              (attachment.mime === "application/pdf" ||
                /\.pdf$/i.test(attachment.name))
            )
              onOpenPdf();
            else
              void openNoteFile(attachment, owner).catch((e) =>
                notice(String(e)),
              );
          }}
        >
          {attachment.name}
        </button>
        <span>{(attachment.size / 1024).toFixed(0)} KB</span>
        <button aria-label={`${attachment.name} 첨부 제거`} onClick={remove}>
          ×
        </button>
      </figcaption>
      {!url && !error && <p role="status">첨부 파일을 불러오는 중…</p>}
      {transfer?.phase === "waiting" && <p role="status">{transfer.error}</p>}
      {transfer?.phase === "uploading" && (
        <p role="status">
          첨부 업로드 중…{" "}
          {Math.round((transfer.bytes / Math.max(1, transfer.total)) * 100)}%
        </p>
      )}
      {transfer?.phase === "downloading" && (
        <p role="status">첨부 다운로드 중…</p>
      )}
      {(error || transfer?.phase === "error") && (
        <p role="alert">
          {error || transfer?.error}{" "}
          <button
            onClick={() => {
              clearAttachmentState(attachment);
              if (url)
                void import("../../core/cloud-sync")
                  .then((m) => m.retrySync())
                  .catch((e) => notice(String(e)));
              else setRetry((v) => v + 1);
            }}
          >
            {url ? "다시 전송" : "다시 불러오기"}
          </button>
        </p>
      )}
    </figure>
  );
}
export function RecordingDialog({
  onClose,
  onSave,
  notice,
}: {
  onClose: () => void;
  onSave: (file: File) => Promise<void>;
  notice: (v: string) => void;
}) {
  const [recording, setRecording] = useState(false),
    [seconds, setSeconds] = useState(0),
    [saving, setSaving] = useState(false);
  const recorder = useRef<MediaRecorder | null>(null),
    stream = useRef<MediaStream | null>(null),
    chunks = useRef<Blob[]>([]),
    alive = useRef(true),
    started = useRef(0),
    request = useRef(0),
    release = useRef<() => void>(() => {});
  useEffect(() => {
    alive.current = true;
    const timer = setInterval(() => {
      if (recorder.current?.state === "recording")
        setSeconds(Math.floor((Date.now() - started.current) / 1000));
    }, 250);
    return () => {
      alive.current = false;
      request.current++;
      clearInterval(timer);
      if (recorder.current?.state === "recording") recorder.current.stop();
      stream.current?.getTracks().forEach((t) => t.stop());
      release.current();
    };
  }, []);
  async function start() {
    const ticket = ++request.current;
    try {
      const audio = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!alive.current || ticket !== request.current) {
        audio.getTracks().forEach((t) => t.stop());
        return;
      }
      stream.current = audio;
      chunks.current = [];
      const r = new MediaRecorder(audio);
      release.current = beginExternalWrite();
      recorder.current = r;
      r.ondataavailable = (e) => {
        if (e.data.size) chunks.current.push(e.data);
        if (
          chunks.current.reduce((total, blob) => total + blob.size, 0) >
            49 * 1024 * 1024 &&
          r.state === "recording"
        )
          r.stop();
      };
      r.onstop = () => {
        audio.getTracks().forEach((t) => t.stop());
        if (!alive.current) return;
        setRecording(false);
        setSaving(true);
        const file = new File(
          chunks.current,
          [`녹음-${new Date().toISOString().replace(/[:.]/g, "-")}.webm`].join(
            "",
          ),
          { type: r.mimeType || "audio/webm" },
        );
        void onSave(file)
          .then(onClose)
          .catch((e) => notice(String(e)))
          .finally(() => {
            release.current();
            if (alive.current) setSaving(false);
          });
      };
      r.start(1000);
      started.current = Date.now();
      setRecording(true);
    } catch {
      stream.current?.getTracks().forEach((t) => t.stop());
      release.current();
      notice("마이크 권한과 녹음 장치를 확인하세요.");
    }
  }
  return (
    <Modal title="오디오 녹음" onClose={onClose}>
      <p role="status">
        {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
      </p>
      <footer>
        <button onClick={onClose}>취소</button>
        {recording ? (
          <button className="primary" onClick={() => recorder.current?.stop()}>
            녹음 완료
          </button>
        ) : (
          <button
            disabled={saving}
            className="primary"
            onClick={() => void start()}
          >
            {saving ? "저장 중…" : "녹음 시작"}
          </button>
        )}
      </footer>
    </Modal>
  );
}
export function SketchDialog({
  onClose,
  onSave,
  notice,
  background,
  owner,
}: {
  background?: NoteAttachment;
  owner?: string;
  onClose: () => void;
  onSave: (file: File) => Promise<void>;
  notice: (v: string) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null),
    drawing = useRef(false),
    last = useRef({ x: 0, y: 0 }),
    history = useRef<ImageData[]>([]);
  const [color, setColor] = useState("#222222"),
    [width, setWidth] = useState(3),
    [saving, setSaving] = useState(false);
  useEffect(() => {
    const c = canvas.current!,
      ctx = c.getContext("2d")!;
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, c.width, c.height);
    let active = true,
      release = () => {};
    if (background && owner)
      void noteFileSource(background, owner)
        .then((source) => {
          release = source.release;
          const image = new Image();
          image.crossOrigin = "anonymous";
          image.onload = () => {
            if (!active) return;
            const scale = Math.min(
              c.width / image.width,
              c.height / image.height,
            );
            ctx.drawImage(
              image,
              (c.width - image.width * scale) / 2,
              (c.height - image.height * scale) / 2,
              image.width * scale,
              image.height * scale,
            );
          };
          image.onerror = () => notice("원본 이미지를 읽지 못했습니다.");
          image.src = source.url;
        })
        .catch(() => notice("원본 이미지가 이 기기에 없습니다."));
    return () => {
      active = false;
      release();
    };
  }, []);
  function point(e: React.PointerEvent<HTMLCanvasElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    return {
      x: ((e.clientX - r.left) * e.currentTarget.width) / r.width,
      y: ((e.clientY - r.top) * e.currentTarget.height) / r.height,
    };
  }
  return (
    <Modal title="스케치" onClose={onClose}>
      <div className="form-row">
        <input
          type="color"
          aria-label="펜 색상"
          value={color}
          onChange={(e) => setColor(e.target.value)}
        />
        <input
          type="range"
          aria-label="펜 굵기"
          min="1"
          max="20"
          value={width}
          onChange={(e) => setWidth(+e.target.value)}
        />
        <button
          onClick={() => {
            const image = history.current.pop();
            if (image)
              canvas.current!.getContext("2d")!.putImageData(image, 0, 0);
          }}
        >
          실행 취소
        </button>
        <button onClick={() => setColor("#ffffff")}>지우개</button>
      </div>
      <canvas
        ref={canvas}
        width="1000"
        height="650"
        className="notes-sketch"
        onPointerDown={(e) => {
          history.current.push(
            e.currentTarget.getContext("2d")!.getImageData(0, 0, 1000, 650),
          );
          if (history.current.length > 20) history.current.shift();
          e.currentTarget.setPointerCapture(e.pointerId);
          drawing.current = true;
          last.current = point(e);
        }}
        onPointerMove={(e) => {
          if (!drawing.current) return;
          const next = point(e),
            ctx = e.currentTarget.getContext("2d")!;
          ctx.strokeStyle = color;
          ctx.lineWidth =
            width *
            (e.pointerType === "pen" ? Math.max(0.2, e.pressure) * 2 : 1);
          ctx.lineCap = "round";
          ctx.beginPath();
          ctx.moveTo(last.current.x, last.current.y);
          ctx.lineTo(next.x, next.y);
          ctx.stroke();
          last.current = next;
        }}
        onPointerUp={() => (drawing.current = false)}
        onPointerCancel={() => (drawing.current = false)}
      />
      <footer>
        <button onClick={onClose}>취소</button>
        <button
          disabled={saving}
          className="primary"
          onClick={() => {
            setSaving(true);
            canvas.current?.toBlob((blob) => {
              if (!blob) {
                setSaving(false);
                return;
              }
              void onSave(new File([blob], "스케치.png", { type: "image/png" }))
                .then(onClose)
                .catch((e) => notice(String(e)))
                .finally(() => setSaving(false));
            });
          }}
        >
          메모에 추가
        </button>
      </footer>
    </Modal>
  );
}

export function CameraDialog({
  onClose,
  onSave,
  notice,
}: {
  onClose: () => void;
  onSave: (file: File) => Promise<void>;
  notice: (v: string) => void;
}) {
  const video = useRef<HTMLVideoElement>(null),
    [ready, setReady] = useState(false),
    [saving, setSaving] = useState(false);
  useEffect(() => {
    let active = true,
      stream: MediaStream | undefined;
    void navigator.mediaDevices
      .getUserMedia({ video: { facingMode: "environment" }, audio: false })
      .then((value) => {
        if (!active) {
          value.getTracks().forEach((t) => t.stop());
          return;
        }
        stream = value;
        if (video.current) {
          video.current.srcObject = value;
          void video.current.play().then(() => setReady(true));
        }
      })
      .catch(() => notice("카메라 권한과 장치를 확인하세요."));
    return () => {
      active = false;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);
  return (
    <Modal title="카메라로 촬영" onClose={onClose}>
      <video
        ref={video}
        autoPlay
        playsInline
        style={{ width: "100%", maxHeight: "50vh" }}
      />
      <footer>
        <button onClick={onClose}>취소</button>
        <button
          className="primary"
          disabled={!ready || saving}
          onClick={() => {
            const v = video.current!,
              canvas = document.createElement("canvas");
            canvas.width = v.videoWidth;
            canvas.height = v.videoHeight;
            canvas.getContext("2d")!.drawImage(v, 0, 0);
            setSaving(true);
            canvas.toBlob(
              (blob) => {
                if (!blob) {
                  setSaving(false);
                  return;
                }
                void onSave(
                  new File([blob], `촬영-${Date.now()}.jpg`, {
                    type: "image/jpeg",
                  }),
                )
                  .then(onClose)
                  .catch((error) => notice(String(error)))
                  .finally(() => setSaving(false));
              },
              "image/jpeg",
              0.9,
            );
          }}
        >
          촬영하여 첨부
        </button>
      </footer>
    </Modal>
  );
}
