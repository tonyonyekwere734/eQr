// Approved password rule: at least 8 characters with an uppercase letter, a lowercase letter, a number and a symbol.
// The upper limit exists because bcrypt silently ignores everything after 72 bytes.
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX_BYTES = 72;
export const PASSWORD_HELP = "At least 8 characters, with an uppercase letter, a lowercase letter, a number and a symbol.";

export type PasswordProblem = "short" | "long" | "upper" | "lower" | "number" | "symbol";

export function passwordProblems(pw: string): PasswordProblem[] {
  const out: PasswordProblem[] = [];
  if ([...pw].length < PASSWORD_MIN) out.push("short");
  if (new TextEncoder().encode(pw).length > PASSWORD_MAX_BYTES) out.push("long");
  if (!/\p{Lu}/u.test(pw)) out.push("upper");
  if (!/\p{Ll}/u.test(pw)) out.push("lower");
  if (!/[0-9]/.test(pw)) out.push("number");
  if (!/[^\p{L}\p{N}\s]/u.test(pw)) out.push("symbol");
  return out;
}

export const passwordIsValid = (pw: string) => passwordProblems(pw).length === 0;
