import { useCallback, useEffect, useRef, useState } from "react";
import { createCoordinatorSession } from "./coordinatorClient.js";

const idle = { status: "idle", rows: [], reply: null, conditions: null };

export function useCoordinatorCommute({ enabled, city, commute, autoStart = true, initialMessage = "동네 추천" }) {
  const session = useRef(null);
  if (!session.current) session.current = createCoordinatorSession();
  const current = useRef(null);
  const serial = useRef(0);
  const controller = useRef(null);
  const key = enabled && city ? JSON.stringify([city.workplaceName, city.work, city.searchAreaCode]) : null;
  current.current = { enabled, city, key, commute, autoStart, initialMessage };
  const [state, setState] = useState(idle);

  const send = useCallback(async (message, decision) => {
    const selected = current.current;
    if (!selected.enabled || !selected.key) return null;
    // UI duplicate clicks do not abort a submitted logical request.
    if (controller.current && !controller.current.signal.aborted) return null;
    const request = new AbortController();
    const version = ++serial.current;
    controller.current = request;
    setState({ ...idle, key: selected.key, status: "loading", lastMessage: message, lastDecision: decision });
    try {
      session.current.selectWorkplace(selected.city);
      const result = await session.current.send(message, {
        signal: request.signal, decision, commute: selected.commute,
      });
      if (request.signal.aborted || current.current.key !== selected.key || serial.current !== version) return null;
      const status = result.reply.data?.stage === "COMMUTE" && ["ok", "empty"].includes(result.reply.status)
        ? "ready" : result.reply.status;
      setState({ ...result, key: selected.key, status, lastMessage: message, lastDecision: decision });
      return result;
    } catch (error) {
      if (error.name !== "AbortError" && current.current.key === selected.key && serial.current === version) {
        setState({ ...idle, key: selected.key, status: "error", error: error.message,
          lastMessage: message, lastDecision: decision });
      }
      return null;
    } finally {
      if (controller.current === request) controller.current = null;
    }
  }, []);

  useEffect(() => {
    controller.current?.abort();
    controller.current = null;
    serial.current += 1;
    session.current.clear();
    setState({ ...idle, key });
    if (key && current.current.autoStart) void send(current.current.initialMessage);
    return () => {
      controller.current?.abort();
      controller.current = null;
      serial.current += 1;
      session.current.clear();
    };
  }, [key, send]);

  const visible = state.key === key ? state : idle;
  return { ...visible, send, retry: () => send(visible.lastMessage ?? "동네 추천", visible.lastDecision) };
}
