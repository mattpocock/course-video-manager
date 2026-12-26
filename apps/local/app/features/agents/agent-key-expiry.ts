import { API_TOKEN_DEFAULT_EXPIRY_DAYS } from "@cvm/core/lib/api-token-constants";
import { toDate } from "@/packages/clock";

type Expiry = Date | string | null;

const asDate = (value: Date | string): Date =>
  typeof value === "string" ? toDate(value) : value;

export const expiryFromForm = (form: {
  readonly expiresNever?: string;
  readonly expiresInDays?: string;
}): number | "never" => {
  if (form.expiresNever !== undefined) return "never";
  const days = Number(form.expiresInDays);
  return Number.isInteger(days) && days > 0
    ? days
    : API_TOKEN_DEFAULT_EXPIRY_DAYS;
};

export const expiryLabel = (expiresAt: Expiry): string =>
  expiresAt === null ? "never" : asDate(expiresAt).toLocaleDateString();

export const isExpired = (expiresAt: Expiry, nowMs: number): boolean =>
  expiresAt !== null && asDate(expiresAt).getTime() <= nowMs;
