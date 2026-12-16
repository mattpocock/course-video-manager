import { Context, Layer } from "effect";
import type { UserKind } from "../db/schema-user.js";
import {
  MATT_USER_ID,
  MATT_USER_NAME,
} from "../features/users/backfilled-users.js";

export interface UserOwner {
  readonly id: string;
  readonly name: string;
}

export interface User {
  readonly id: string;
  readonly name: string;
  readonly displayName: string;
  readonly kind: UserKind;
  readonly owner: UserOwner | null;
  readonly isAdmin: boolean;
}

const readOnTheServer = (field: keyof User): never => {
  throw new Error(
    `The Acting User is resolved by the server from the request's token; the CLI read its ${field}.`
  );
};

export class ActingUser extends Context.Tag("ActingUser")<ActingUser, User>() {
  static readonly mattUser: User = {
    id: MATT_USER_ID,
    name: MATT_USER_NAME,
    displayName: "Matt Pocock",
    kind: "person",
    owner: null,
    isAdmin: true,
  };

  static readonly matt: Layer.Layer<ActingUser> = Layer.succeed(
    ActingUser,
    ActingUser.mattUser
  );

  static readonly testUser: User = {
    id: "user_test",
    name: "test",
    displayName: "Test User",
    kind: "person",
    owner: null,
    isAdmin: true,
  };

  static readonly test: Layer.Layer<ActingUser> = Layer.succeed(
    ActingUser,
    ActingUser.testUser
  );

  static readonly resolvedByServer: Layer.Layer<ActingUser> = Layer.succeed(
    ActingUser,
    {
      get id() {
        return readOnTheServer("id");
      },
      get name() {
        return readOnTheServer("name");
      },
      get displayName() {
        return readOnTheServer("displayName");
      },
      get kind() {
        return readOnTheServer("kind");
      },
      get owner() {
        return readOnTheServer("owner");
      },
      get isAdmin() {
        return readOnTheServer("isAdmin");
      },
    }
  );
}
