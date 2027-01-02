import { apiRequest, getServerSession } from "../../utils/apiClient.js";

const path = "/api/my/maru/journey/memory";
let queue = Promise.resolve();

export function newTaskId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

export function taskMemory(command, options = {}) {
  const session = getServerSession();
  const run = () => {
    if (!session?.token || session.token !== getServerSession()?.token) throw new Error("로그인을 다시 확인해 주세요.");
    return apiRequest(path, { method: "POST", body: JSON.stringify(command), ...options }).then(result => {
      if (session.token !== getServerSession()?.token) throw new Error("로그인을 다시 확인해 주세요.");
      const completed = result.completed ? [command.taskId] : result.completedIds || [];
      completed.forEach(id => window.dispatchEvent(new CustomEvent("maru:task-completed", { detail: id })));
      return result;
    });
  };
  // 같은 탭에서 마지막 체크포인트보다 조회나 완료 확인이 앞서지 않게 한다.
  const next = queue.then(run);
  queue = next.catch(() => {});
  return next;
}
