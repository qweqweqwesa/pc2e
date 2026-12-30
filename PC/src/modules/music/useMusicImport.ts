import {invoke} from "@tauri-apps/api/core";
import { useEffect, useRef, useState, type RefObject } from "react";
import { beginExternalWrite } from "../../core/data-store";
import { cancelNativeImports, saveNativeTrack } from "../../core/music-storage";
import { repository } from "../../core/repository";
import { isDesktop } from "../../lib/desktop";
import { thumbnailFromPictures } from "../../lib/music-artwork";
import { readReplayGain } from "../../lib/music-audio";
import { orderedImport } from "../../lib/ordered-import";
import type { Track } from "../Music";
import { putTrack, readTracks } from "./track-database";

export function useMusicImport(
  ready: RefObject<boolean>,
  modifying: RefObject<boolean>,
  setTracks: (tracks: Track[]) => void,
  notice: (message: string) => void,
) {
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState("");
  const [importMessage, setImportMessage] = useState("");
  const [importProgress, setImportProgress] = useState({ done: 0, total: 0 });
  const importStop = useRef(false);
  const importRunning = useRef(false);
  const importMounted = useRef(true);
  function cancelImport() {
    importStop.current = true;
    if (isDesktop) cancelNativeImports();
  }

  useEffect(() => {
    importMounted.current = true;
    return () => {
      importMounted.current = false;
      cancelImport();
    };
  }, []);

  async function importFiles(files: FileList | File[] | null) {
    if (
      !files ||
      !importMounted.current ||
      importRunning.current ||
      modifying.current ||
      !ready.current
    )
      return;
    importRunning.current = true;
    const epoch = repository.session().epoch;
    const checkSession = () => {
      if (repository.session().epoch !== epoch)
        throw Error("가져오는 동안 계정이 변경되었습니다. 다시 추가하세요.");
    };
    setImporting(true);
    setImportError("");
    setImportMessage("");
    importStop.current = false;
    setImportProgress({ done: 0, total: files.length });
    // The input is reset immediately after selection; FileList is live.
    const selectedFiles = Array.from(files);
    let covers=true,tags=true;
    try{
      covers=localStorage.getItem("archive.music.covers")!=="off";
      tags=localStorage.getItem("archive.music.tags")!=="off";
    }catch{ /* keep metadata defaults when preferences are unavailable */ }
    let lastReport=0;
    const finish = beginExternalWrite();
    let done = 0,
      skipped = 0,
      skippedArtwork = 0,
      currentFile = "";
    try {
      const { parseBlob, selectCover } = await import("music-metadata");
      await orderedImport(
        selectedFiles,
        async (file) => {
          checkSession();
          if (
            !/\.(mp3|m4a|wav|ogg|flac|aac)$/i.test(file.name) ||
            file.size === 0
          ) {
            skipped++;
            return null;
          }
          const track: Track = {
            id: crypto.randomUUID(),
            importFingerprint: (file as File & { importFingerprint?: string })
              .importFingerprint,
            name: file.name.replace(/\.[^.]+$/, ""),
            album: file.webkitRelativePath?.split("/").at(-2) || "가져온 음악",
            blob: isDesktop
              ? undefined
              : new Blob([await file.arrayBuffer()], { type: file.type }),
            addedAt: new Date().toISOString(),
          };
          if(tags)try {
            const metadata = await parseBlob(file, { duration:false, skipCovers:!covers });
            track.name = metadata.common.title || track.name;
            track.album = metadata.common.album || track.album;
            track.artist = metadata.common.artist;
            track.albumArtist = metadata.common.albumartist;
            track.compilation = metadata.common.compilation;
            track.disc = metadata.common.disk.no ?? undefined;
            track.trackNumber = metadata.common.track.no ?? undefined;
            track.duration = metadata.format.duration;
            track.genre = metadata.common.genre?.join(", ");
            track.year = metadata.common.year;
            track.comment = metadata.common.comment
              ?.map((c) => c.text)
              .join("\n");
            track.composer = metadata.common.composer?.join(", ");
            track.lyrics = metadata.common.lyrics
              ?.map((l) =>
                typeof l === "string"
                  ? l
                  : l.text || l.syncText?.map((s) => s.text).join("\n") || "",
              )
              .join("\n\n")
              .slice(0, 100000);
            track.replayGain = readReplayGain(metadata.common);
            if(covers)try {
              track.artwork = await thumbnailFromPictures(
                metadata.common.picture,
                selectCover(metadata.common.picture) ?? undefined,
              );
            } catch {
              skippedArtwork++;
            }
          } catch {
            /* Files without readable tags retain their original file name. */
          }
          checkSession();
          const source=file as File & {external?:boolean;token?:string};
          if(isDesktop&&source.external&&source.token&&!importStop.current){
            await invoke("music_external_prepare",{session:epoch,token:source.token});
            checkSession();
          }
          return { track, file };
        },
        async (prepared) => {
          if (!prepared) return;
          const { track, file } = prepared;
          currentFile = file.name;
          checkSession();
          if (isDesktop)
            await saveNativeTrack(track, file, () => importStop.current);
          else await putTrack(track);
          done++;
          if (importMounted.current && (performance.now()-lastReport>120 || done+skipped===selectedFiles.length)) {
            lastReport=performance.now();
            setImportProgress({done:done+skipped,total:selectedFiles.length});
          }
          currentFile = "";
        },
        () => importStop.current,
      );
      if (importMounted.current)
        setImportMessage(
          `${done}곡을 추가했습니다.${importStop.current ? " 가져오기를 중단했습니다." : ""}${skipped ? ` ${skipped}개는 비어 있거나 지원하지 않는 형식입니다. 지원 형식: MP3, M4A, WAV, OGG, FLAC, AAC.` : ""}`,
        );
      if (skippedArtwork && importMounted.current) notice(`${skippedArtwork}곡의 표지를 읽지 못했습니다. 음원과 태그는 가져왔습니다.`);
    } catch (error) {
      const message = `${currentFile ? currentFile + ": " : ""}음악을 저장하지 못했습니다. ${String(error)}${done ? ` 앞서 추가한 ${done}곡은 유지됩니다.` : ""}`;
      if (importMounted.current) {
        if (importStop.current)
          setImportMessage(`${done}곡 추가 · 가져오기를 중단했습니다.`);
        else {
          setImportError(message);
          notice(message);
        }
      }
    } finally {
      try {
        if (importMounted.current) {
          const next = await readTracks();
          if (importMounted.current) setTracks(next);
        }
      } catch (error) {
        if (importMounted.current)
          setImportError((previous) =>
            [previous, "음악 목록을 새로 읽지 못했습니다. " + String(error)]
              .filter(Boolean)
              .join("\n"),
          );
      }
      finish();
      importRunning.current = false;
      if (importMounted.current) setImporting(false);
    }
  }

  return { importing, importError, importMessage, importProgress, importFiles, cancelImport, importRunning };
}
