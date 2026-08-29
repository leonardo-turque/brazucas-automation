type Listener = (event: string, data: unknown) => void;

const listeners = new Set<Listener>();

export function subscribeRealtime(fn: Listener) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function emitRealtime(event: string, data: unknown) {
  for (const fn of listeners) {
    try {
      fn(event, data);
    } catch {
      // ignore subscriber errors
    }
  }
}
