/**
 * Reading JSON from outside (RevenueCat's and Resend's answers, their webhook bodies) loosely and safely: an
 * object is a plain one (not an array, not null), and a field is the object's own property, never
 * one inherited from its prototype (`constructor`, `__proto__`).
 */

export type JsonObject = Record<string, unknown>;

export function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The object's own `key`, else undefined. */
export function field(value: JsonObject, key: string): unknown {
  return Object.hasOwn(value, key) ? value[key] : undefined;
}
