import { MAIN_BRANCH_NAME } from "@cvm/core/services/commit";

export const BRANCH_PARAM = "branch";

export const isMainParam = (param: string | null): boolean =>
  param === null || param === MAIN_BRANCH_NAME;

export const branchParamOf = (url: string | URL): string | null => {
  const value = new URL(url, "http://localhost").searchParams.get(BRANCH_PARAM);
  return value === null || value === "" ? null : value;
};

export const withBranch = (path: string, param: string | null): string => {
  const url = new URL(path, "http://localhost");
  if (param === null) url.searchParams.delete(BRANCH_PARAM);
  else url.searchParams.set(BRANCH_PARAM, param);
  return `${url.pathname}${url.search}${url.hash}`;
};
