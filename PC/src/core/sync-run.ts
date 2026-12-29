// Own resources from asynchronous setup, including resources returned after stop.
export class SyncRun {
  active = true;
  private disposers: (() => void)[] = [];
  own(dispose: () => void) {
    if (this.active) this.disposers.push(dispose);
    else dispose();
  }
  stop() {
    if (!this.active) return;
    this.active = false;
    const disposers = this.disposers.splice(0).reverse();
    for (const dispose of disposers) dispose();
  }
}
