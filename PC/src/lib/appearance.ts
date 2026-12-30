import { useEffect, useState } from "react";
export type Theme = "system" | "light" | "dark";
export function readPreference(key: string, fallback: string) {
  try {
    return localStorage.getItem("archive." + key) ?? fallback;
  } catch {
    return fallback;
  }
}
export function savePreference(key: string, value: string) {
  try {
    localStorage.setItem("archive." + key, value);
    return true;
  } catch {
    return false;
  }
}
export function useAppearance() {
  const [theme, setTheme] = useState<Theme>(() => {
    const saved = readPreference("appearance", "light");
    return saved === "light" || saved === "system" ? saved : "dark";
  });
  useEffect(() => {
    const media = matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      document.documentElement.dataset.theme =
        theme === "system" ? (media.matches ? "dark" : "light") : theme;
    };
    apply();
    media.addEventListener("change", apply);
    function sync(e: StorageEvent) {
      if (e.key === "archive.appearance")
        setTheme(
          e.newValue === "system" || e.newValue === "light"
            ? e.newValue
            : "dark",
        );
    }
    window.addEventListener("storage", sync);
    return () => {
      media.removeEventListener("change", apply);
      window.removeEventListener("storage", sync);
    };
  }, [theme]);
  return { theme, setTheme };
}
