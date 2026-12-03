import { Schema } from "effect";

export const ExpectedRevSchema = Schema.Int.pipe(Schema.nonNegative());

export const ExpectedRevFieldSchema = Schema.NumberFromString.pipe(
  Schema.int(),
  Schema.nonNegative()
);
