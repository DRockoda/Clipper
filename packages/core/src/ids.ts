/** Random, URL-safe id. Uses the Web Crypto API, available in Node, Electron and browsers. */
export function createId(prefix?: string): string {
  const id = globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  return prefix ? `${prefix}_${id}` : id;
}
