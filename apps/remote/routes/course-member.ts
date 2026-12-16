import { CourseMemberOperationsService } from "@cvm/core/services/db-course-member-operations.server";
import { Hono } from "hono";
import { forward } from "../rpc.js";
import type { RemoteRuntime } from "../runtime.js";

export const courseMemberRoutes = (runtime: RemoteRuntime) =>
  new Hono()
    .post(
      "/addMember",
      forward(
        runtime,
        CourseMemberOperationsService,
        "addMember",
        "members.manage"
      )
    )
    .post(
      "/setMemberRights",
      forward(
        runtime,
        CourseMemberOperationsService,
        "setMemberRights",
        "members.manage"
      )
    )
    .post(
      "/removeMember",
      forward(
        runtime,
        CourseMemberOperationsService,
        "removeMember",
        "members.manage"
      )
    )
    .post(
      "/listMembers",
      forward(
        runtime,
        CourseMemberOperationsService,
        "listMembers",
        "members.manage"
      )
    );
