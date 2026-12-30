import { runGroup } from "./action-groups";
self.onmessage = (e) => {
  try {
    self.postMessage({
      rows: e.data.rows.map((r: Record<string, string>, i: number) =>
        runGroup(r, e.data.actions, i),
      ),
    });
  } catch (error) {
    self.postMessage({ error: String(error) });
  }
};
