import type { Auth } from "firebase/auth";
import { isDesktop } from "../lib/desktop";
import {
  protectedPersistence,
  type LoginSnapshot,
} from "./protected-persistence";
import bundled from "../../config/firebase-public.json";
export function readFirebaseConfig() {
  const {
    apiKey,
    authDomain,
    projectId,
    storageBucket,
    messagingSenderId,
    appId,
  } = bundled;
  return {
    apiKey,
    authDomain,
    projectId,
    storageBucket,
    messagingSenderId,
    appId,
  };
}
let pending: Promise<Auth> | undefined;
export function createFirebaseAuth(): Promise<Auth> {
  if (pending) return pending;
  pending = (async () => {
    const { initializeApp, getApps } = await import("firebase/app");
    const { initializeAuth, inMemoryPersistence } =
      await import("firebase/auth");
    const app =
      getApps().find((value) => value.name === "archive-core") ??
      initializeApp(readFirebaseConfig(), "archive-core");
    if (
      app.options.projectId !== bundled.projectId ||
      app.options.apiKey !== bundled.apiKey
    )
      throw new Error("Firebase 프로젝트 설정이 일치하지 않습니다.");
    let persistence = inMemoryPersistence;
    if (isDesktop) {
      const { getCurrentWindow } = await import("@tauri-apps/api/window");
      if (getCurrentWindow().label === "main") {
        const { invoke } = await import("@tauri-apps/api/core");
        // Fail visibly before initializing Auth, rather than silently downgrading storage.
        const snapshot = await invoke<LoginSnapshot>("session_load");
        persistence = protectedPersistence(
          {
            store: async (value, generation) => {
              try {
                await invoke("session_store", { value, generation });
              } catch (error) {
                const { updateAccount } = await import("./account-state");
                updateAccount({
                  error:
                    "로그인 정보를 안전하게 보관하지 못했습니다. 계정 설정에서 다시 연결하세요.",
                });
                throw error;
              }
            },
            clear: (generation) => invoke("session_clear", { generation }),
          },
          snapshot,
          `firebase:authUser:${bundled.apiKey}:archive-core`,
        );
      }
    }
    return initializeAuth(app, { persistence });
  })().catch((error) => {
    pending = undefined;
    throw error;
  });
  return pending;
}
