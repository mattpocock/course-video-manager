import { AsyncLocalStorage } from "node:async_hooks";
import { Effect, FiberRef } from "effect";
import type { RpcBranchEcho } from "@cvm/core/rpc/wire";
import { CliOutput } from "./output";

export interface CliBranchState {
  readonly name: string;
  readonly echoes: RpcBranchEcho[];
}

export const CliBranch = FiberRef.unsafeMake<CliBranchState | null>(null);

export const requestBranch = new AsyncLocalStorage<string>();

export const takeBranchFlag = (
  argv: ReadonlyArray<string>
): { readonly argv: ReadonlyArray<string>; readonly branch: string | null } => {
  const rest: string[] = [];
  let branch: string | null = null;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === undefined) continue;
    if (arg === "--") {
      rest.push(...argv.slice(i));
      break;
    }
    if (arg.startsWith("--branch=")) {
      branch = arg.slice("--branch=".length);
      continue;
    }
    const value = argv[i + 1];
    if (arg === "--branch" && value !== undefined && !value.startsWith("-")) {
      branch = value;
      i++;
      continue;
    }
    rest.push(arg);
  }
  return { argv: rest, branch: branch === "" ? null : branch };
};

const echoLines = (echoes: ReadonlyArray<RpcBranchEcho>): string => {
  const notes = echoes.flatMap((e) => e.notes);
  const landed = [...new Set(echoes.flatMap((e) => e.landedOn))];
  return [...notes, ...landed.map((name) => `branch: ${name}`)]
    .map((line) => `${line}\n`)
    .join("");
};

export const onBranch = <A, E, R>(
  name: string | null,
  program: Effect.Effect<A, E, R>
): Effect.Effect<A, E, R | CliOutput> => {
  if (name === null) return program;
  const state: CliBranchState = { name, echoes: [] };
  return program.pipe(
    Effect.locally(CliBranch, state),
    Effect.ensuring(
      Effect.flatMap(CliOutput, (out) => {
        const lines = echoLines(state.echoes);
        return lines === "" ? Effect.void : out.stderr(lines);
      })
    )
  );
};
