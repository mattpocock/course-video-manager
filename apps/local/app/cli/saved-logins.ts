import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { randomBytes } from "node:crypto";
import { Schema } from "effect";

export interface SavedLogin {
  readonly loginId: string;
  readonly secret: string;
}

const SavedLoginsFileSchema = Schema.Struct({
  logins: Schema.Record({
    key: Schema.String,
    value: Schema.Struct({ loginId: Schema.String, secret: Schema.String }),
  }),
});

type SavedLoginsFile = typeof SavedLoginsFileSchema.Type;

const decodeSavedLogins = Schema.decodeUnknownSync(
  Schema.parseJson(SavedLoginsFileSchema)
);

const PRIVATE_FOLDER = 0o700;
const PRIVATE_FILE = 0o600;

export class SavedLoginsUnsafeError extends Error {}

export const savedLoginsPath = (): string | undefined => {
  const home = homedir();
  if (!home) return undefined;
  return join(home, ".config", "cvm", "logins.json");
};

export const apiUrlKey = (apiUrl: string): string =>
  apiUrl.trim().replace(/\/+$/, "");

const read = (file: string): SavedLoginsFile => {
  if (!existsSync(file)) return { logins: {} };
  const info = lstatSync(file);
  const ownedByUser =
    typeof process.getuid !== "function" || info.uid === process.getuid();
  if (!info.isFile() || (info.mode & 0o077) !== 0 || !ownedByUser) {
    throw new SavedLoginsUnsafeError(
      `The saved Logins file ${file} must be a file only you can read (mode 600), not a symlink. Run chmod 600 on it, or delete it and run \`cvm login\` again.`
    );
  }
  try {
    const parsed = decodeSavedLogins(readFileSync(file, "utf-8"));
    return { logins: { ...parsed.logins } };
  } catch {
    throw new SavedLoginsUnsafeError(
      `The saved Logins file ${file} is damaged. Delete it and run \`cvm login\` again.`
    );
  }
};

const write = (file: string, contents: SavedLoginsFile): void => {
  mkdirSync(dirname(file), { recursive: true, mode: PRIVATE_FOLDER });
  const temporary = `${file}.${randomBytes(4).toString("hex")}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(contents, null, 2)}\n`, {
    flag: "wx",
    mode: PRIVATE_FILE,
  });
  chmodSync(temporary, PRIVATE_FILE);
  renameSync(temporary, file);
};

export const readSavedLogin = (apiUrl: string): SavedLogin | undefined => {
  const file = savedLoginsPath();
  if (file === undefined) return undefined;
  return read(file).logins[apiUrlKey(apiUrl)];
};

export const saveLogin = (apiUrl: string, login: SavedLogin): string => {
  const file = savedLoginsPath();
  if (file === undefined) {
    throw new SavedLoginsUnsafeError(
      "Set HOME or XDG_CONFIG_HOME so `cvm login` has a folder to keep the Login in."
    );
  }
  const current = read(file);
  write(file, {
    logins: {
      ...current.logins,
      [apiUrlKey(apiUrl)]: { loginId: login.loginId, secret: login.secret },
    },
  });
  return file;
};

export const forgetLogin = (apiUrl: string): void => {
  const file = savedLoginsPath();
  if (file === undefined || !existsSync(file)) return;
  const { [apiUrlKey(apiUrl)]: _gone, ...rest } = read(file).logins;
  write(file, { logins: rest });
};
