export function normalizeSearchText(value: string) {
  return value.normalize("NFKC").toLocaleLowerCase("ko")
    .normalize("NFD").replace(/\p{M}/gu, "").normalize("NFC")
    .replace(/[\p{White_Space}\uFEFF]+/gu, " ").trim();
}
