import { timingSafeEqual } from "node:crypto";

// The one way a secret a caller presents is checked against the one we hold:
// an invite code, a webhook secret, an OAuth signature, a PKCE challenge. The
// comparison takes the same time whether the two differ at the first byte or
// the last, so timing says nothing about the secret.

/** Whether `given` is `expected`, byte for byte, in time that doesn't depend on where they differ. */
export function secretsMatch(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
