import source from "./action-worker-bundle.js?raw";
import type { GroupAction } from "./action-groups";
import type { TagFields } from "./tag-tools";
export function previewActions(
  rows: TagFields[],
  actions: GroupAction[],
): Promise<TagFields[]> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(
      new Blob([source], { type: "text/javascript" }),
    );
    let worker: Worker;
    try {
      worker = new Worker(url);
    } catch (e) {
      URL.revokeObjectURL(url);
      reject(e);
      return;
    }
    const finish = () => {
      clearTimeout(timer);
      worker.terminate();
      URL.revokeObjectURL(url);
    };
    const timer = setTimeout(() => {
      finish();
      reject(
        Error(
          "액션 처리 시간 초과·정규식이나 작업 범위를 줄이세요. 파일은 저장하지 않았습니다.",
        ),
      );
    }, 3000);
    worker.onmessage = (e) => {
      finish();
      if (e.data.error) reject(Error(e.data.error));
      else resolve(e.data.rows);
    };
    worker.onerror = (e) => {
      finish();
      reject(Error(e.message));
    };
    worker.postMessage({ rows, actions });
  });
}
