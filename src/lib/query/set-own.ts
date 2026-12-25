/** Sets a decoded value as the object's own key. Plain assignment would hand
 * a column or field named `__proto__` to the prototype setter, which drops
 * the value (or swaps the object's prototype) instead of keeping it. Every
 * other name is assigned, which costs a tenth of defining it and leaves an
 * object that is quicker to write as JSON. */
export function setOwn(target: Record<string, unknown>, key: string, value: unknown): void {
  if (key !== "__proto__") target[key] = value;
  else Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
}
