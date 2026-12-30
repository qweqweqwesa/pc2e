export const isDesktop = "__TAURI_INTERNALS__" in window;
export async function openExternal(url: string) {
  const parsed = new URL(url);
  if (!["http:", "https:"].includes(parsed.protocol))
    throw new Error("HTTP 또는 HTTPS 주소만 열 수 있습니다.");
  if (isDesktop) {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    await openUrl(parsed.href);
  } else window.open(parsed.href, "_blank", "noopener,noreferrer");
}
export async function openNoteWindow(id: string) {
  const url = `index.html?note=${encodeURIComponent(id)}`;
  if (isDesktop) {
    const { WebviewWindow } = await import("@tauri-apps/api/webviewWindow");
    const label = `note-${id}`;
    const existing = await WebviewWindow.getByLabel(label);
    if (existing) {
      await existing.setFocus();
      return;
    }
    await new Promise<void>((resolve, reject) => {
      const child = new WebviewWindow(label, {
        url,
        title: "메모",
        width: 780,
        height: 720,
        minWidth: 520,
        minHeight: 420,
        decorations: false,
        backgroundColor: "#1e1e1e",
        theme: "dark",
      });
      void child.once("tauri://created", () => resolve());
      void child.once("tauri://error", (event) =>
        reject(new Error(String(event.payload))),
      );
    });
  } else {
    const child = window.open(
      `?note=${encodeURIComponent(id)}`,
      `note-${id}`,
      "popup,width=780,height=720",
    );
    if (!child)
      throw new Error("새 창이 차단되었습니다. 팝업을 허용해 주세요.");
  }
}
export async function windowAction(action: "close" | "minimize" | "maximize") {
  if (!isDesktop) {
    if (action === "close" && window.opener) window.close();
    return;
  }
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  const w = getCurrentWindow();
  if (action === "close") await w.close();
  else if (action === "minimize") await w.minimize();
  else await w.toggleMaximize();
}
