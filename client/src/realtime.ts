type Status = "connecting" | "ready" | "offline";

interface Options {
  origin: string;
  token: string;
  onUpdate: () => void;
  onStatus: (status: Status) => void;
  onExpired: () => void;
}

export function connectNotifications({ origin, token, onUpdate, onStatus, onExpired }: Options) {
  let closed = false;
  let socket: WebSocket | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let handshake: ReturnType<typeof setTimeout> | undefined;
  let failures = 0;
  const url = new URL("/ws/notifications", origin);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";

  function schedule() {
    onStatus("offline");
    const delay = Math.min(16_000, 1_000 * 2 ** Math.min(failures++, 4));
    retry = setTimeout(open, delay);
  }

  function open() {
    onStatus("connecting");
    let current: WebSocket;
    try {
      current = new WebSocket(url);
    } catch {
      schedule();
      return;
    }

    socket = current;
    handshake = setTimeout(() => current.close(), 8_000);
    current.onopen = () => { if (!closed) current.send(token); };
    current.onmessage = event => {
      if (closed) return;
      let message: { type?: string };
      try { message = JSON.parse(String(event.data)); } catch { return; }
      if (message?.type === "ready") {
        clearTimeout(handshake);
        failures = 0;
        onStatus("ready");
        onUpdate();
      }
      if (["deal.updated", "task.updated", "records.invalidated"].includes(message?.type ?? "")) onUpdate();
    };
    current.onclose = event => {
      clearTimeout(handshake);
      if (closed) return;
      if (event.code === 4401) {
        onExpired();
        return;
      }
      schedule();
    };
  }

  open();
  return () => {
    closed = true;
    clearTimeout(retry);
    clearTimeout(handshake);
    socket?.close();
  };
}
