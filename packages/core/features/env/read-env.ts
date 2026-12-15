export const CORE_ENV_NAMES = [
  "CI",
  "CVM_LOG_SQL",
  "CVM_TEST_DATABASE_URL",
  "PGHOST",
  "PGOPTIONS",
] as const;

export type CoreEnvName = (typeof CORE_ENV_NAMES)[number];

export const readEnv = (name: CoreEnvName): string | undefined =>
  process.env[name];

export const currentEnv = (): Readonly<Record<string, string | undefined>> => ({
  ...process.env,
});
