const chains = new Map<string, Promise<unknown>>();

export async function serialize<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = chains.get(key) ?? Promise.resolve();
  let release: () => void = () => {};
  const gate = new Promise<void>((res) => {
    release = res;
  });
  const next = prev.then(() => gate, () => gate);
  chains.set(key, next);
  await prev.then(
    () => undefined,
    () => undefined,
  );
  try {
    return await fn();
  } finally {
    release();
    if (chains.get(key) === next) chains.delete(key);
  }
}

export async function withAdvisoryLock<T>(
  sql: { begin: Function },
  lockKey: string,
  fn: (tx: unknown) => Promise<T>,
): Promise<T> {
  return sql.begin(async (tx: { unsafe: Function }) => {
    await tx.unsafe("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [lockKey]);
    return fn(tx);
  });
}
