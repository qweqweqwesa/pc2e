// Adapter for the Firebase SDK persistence contract pinned in package-lock.json.
// Credentials never pass through browser localStorage / IndexedDB.
export interface LoginSnapshot {
  generation: string;
  value: string | null;
}
export interface LoginVault {
  store(value: string, generation: string): Promise<void>;
  clear(generation: string): Promise<string>;
}
export function protectedPersistence(
  vault: LoginVault,
  initial: LoginSnapshot,
  userKey: string,
) {
  return class ProtectedPersistence {
    static readonly type = "LOCAL" as const;
    readonly type = "LOCAL" as const;
    private generation = initial.generation;
    private value: unknown = initial.value ? JSON.parse(initial.value) : null;
    async _isAvailable() {
      return true;
    }
    private check(key: string) {
      if (key !== userKey)
        throw new Error("지원하지 않는 로그인 보관 키입니다.");
    }
    async _get(key: string) {
      this.check(key);
      return this.value === null ? null : structuredClone(this.value);
    }
    async _set(key: string, value: unknown) {
      this.check(key);
      const serialized = JSON.stringify(value);
      const generation = this.generation;
      await vault.store(serialized, generation);
      if (generation === this.generation) this.value = JSON.parse(serialized);
    }
    async _remove(key: string) {
      this.check(key);
      this.generation = await vault.clear(this.generation);
      this.value = null;
    }
    // The main window owns auth; note windows use in-memory auth only.
    _addListener() {}
    _removeListener() {}
  };
}
