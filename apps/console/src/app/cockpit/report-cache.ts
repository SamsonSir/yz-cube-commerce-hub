// Kept in the mounted workspace. Scope the instance to the member's current permissions.
export function createReportCache<T>(limit = 24) {
  const entries = new Map<string, {value: T; at: number; revalidate: boolean}>();
  return {
    read(key: string) {
      const entry = entries.get(key);
      if (!entry || Date.now() - entry.at > 5 * 60_000) return undefined;
      return {value: entry.value, fresh: !entry.revalidate && Date.now() - entry.at < 15_000};
    },
    save(key: string, value: T, revalidate = false) {
      entries.delete(key);
      entries.set(key, {value, at: Date.now(), revalidate});
      if (entries.size > limit) entries.delete(entries.keys().next().value!);
    },
    clear() { entries.clear(); },
    remove(key: string) { entries.delete(key); },
  };
}
