import { randomBytes, randomInt } from "node:crypto";
import { hashApiToken } from "./api-token.server.js";

export const LOGIN_SECRET_PREFIX = "cvmlogin_";

const LOGIN_ID_BYTES = 8;
const SECRET_BYTES = 32;
const LOGIN_ID_PATTERN = /^[0-9a-f]{16}$/;

export interface GeneratedLoginSecret {
  readonly id: string;
  readonly secret: string;
  readonly secretHash: string;
}

export const hashSecret = hashApiToken;

const generateSecret = (prefix: string): GeneratedLoginSecret => {
  const id = randomBytes(LOGIN_ID_BYTES).toString("hex");
  const secret = `${prefix}${id}_${randomBytes(SECRET_BYTES).toString("base64url")}`;
  return { id, secret, secretHash: hashSecret(secret) };
};

const parseSecret = (
  prefix: string,
  raw: string
): { readonly id: string; readonly secretHash: string } | null => {
  if (!raw.startsWith(prefix)) return null;
  const rest = raw.slice(prefix.length);
  const separator = rest.indexOf("_");
  if (separator === -1) return null;
  const id = rest.slice(0, separator);
  if (!LOGIN_ID_PATTERN.test(id)) return null;
  if (rest.length === separator + 1) return null;
  return { id, secretHash: hashSecret(raw) };
};

export const generateLoginSecret = (): GeneratedLoginSecret =>
  generateSecret(LOGIN_SECRET_PREFIX);

export const isLoginSecret = (raw: string): boolean =>
  raw.startsWith(LOGIN_SECRET_PREFIX);

export const parseLoginSecret = (raw: string) =>
  parseSecret(LOGIN_SECRET_PREFIX, raw);

export const LOGIN_LINK_SECRET_PREFIX = "cvmlink_";

export const generateLoginLinkSecret = (): GeneratedLoginSecret =>
  generateSecret(LOGIN_LINK_SECRET_PREFIX);

export const parseLoginLinkSecret = (raw: string) =>
  parseSecret(LOGIN_LINK_SECRET_PREFIX, raw);

export const loginLinkSecretFrom = (pasted: string): string =>
  pasted.trim().split("/").at(-1)?.split(/[?#]/)[0] ?? "";

export const generateRequestId = (): string =>
  `cvmreq_${randomBytes(SECRET_BYTES).toString("base64url")}`;

const USER_CODE_LETTERS = "BCDFGHJKLMNPQRSTVWXZ";

export const generateUserCode = (): string => {
  const letter = () => USER_CODE_LETTERS[randomInt(USER_CODE_LETTERS.length)];
  const group = () => Array.from({ length: 4 }, letter).join("");
  return `${group()}-${group()}`;
};

export const normaliseUserCode = (typed: string): string =>
  typed.trim().toUpperCase();
