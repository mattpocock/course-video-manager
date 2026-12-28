import { Context } from "effect";

export class RunningJob extends Context.Tag("RunningJob")<
  RunningJob,
  { readonly id: string }
>() {}
