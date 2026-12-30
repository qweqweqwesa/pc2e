/** Per-player clock. It has no timer and cannot invalidate the application shell. */
export class MusicProgress {
  private value = 0;
  private listeners = new Set<() => void>();
  getSnapshot = () => this.value;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  publish(value: number) {
    if (!Number.isFinite(value) || value < 0 || Object.is(value, this.value))
      return;
    this.value = value;
    this.listeners.forEach((listener) => listener());
  }
}
