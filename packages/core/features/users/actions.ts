export const ACTIONS = [
  "course.read",
  "draft.edit",
  "commit.create",
  "revert",
  "publish",
  "change-request.open",
  "change-request.merge",
  "branch.create",
  "branch.edit",
  "branch.delete",
  "branch.rename",
  "branch.editor.manage",
  "members.manage",
  "course.settings.manage",
  "users.manage",
  "login-link.create",
  "agent.create",
  "agent-key.create",
  "login.approve",
  "self",
  "admin",
] as const;

export type Action = (typeof ACTIONS)[number];

type CourseNeed = "member" | "can-merge" | "can-publish";

const COURSE_ACTIONS = {
  "course.read": "member",
  "draft.edit": "can-merge",
  "commit.create": "can-merge",
  revert: "member",
  publish: "can-publish",
  "change-request.open": "member",
  "change-request.merge": "can-merge",
  "branch.create": "member",
  "branch.edit": "member",
  "branch.delete": "member",
  "branch.rename": "member",
  "branch.editor.manage": "member",
} as const satisfies Record<string, CourseNeed>;

export type CourseAction = keyof typeof COURSE_ACTIONS;

export const isCourseAction = (action: Action): action is CourseAction =>
  action in COURSE_ACTIONS;

export const PERSON_ONLY_ACTIONS: ReadonlySet<Action> = new Set<Action>([
  "users.manage",
  "course.settings.manage",
  "login-link.create",
  "members.manage",
  "agent.create",
  "agent-key.create",
  "login.approve",
]);

const ANY_PERSON_ACTIONS: ReadonlySet<Action> = new Set<Action>([
  "agent.create",
  "agent-key.create",
  "login.approve",
]);

export const AGENT_GATED_ACTIONS: ReadonlySet<Action> = new Set<Action>([
  "change-request.merge",
  "publish",
]);

export interface CourseSettings {
  readonly agentsMayMerge: boolean;
}

export interface Rights {
  readonly canMerge: boolean;
  readonly canPublish: boolean;
}

export interface Subject {
  readonly kind: "person" | "agent";
  readonly isAdmin: boolean;
  readonly deactivated: boolean;
  readonly owner: {
    readonly isAdmin: boolean;
    readonly deactivated: boolean;
  } | null;
}

const mayAct = (subject: Subject, action: Action): boolean => {
  if (subject.deactivated) return false;
  if (subject.kind === "person") return true;
  if (subject.owner === null || subject.owner.deactivated) return false;
  return !PERSON_ONLY_ACTIONS.has(action);
};

const actsAsAdmin = (subject: Subject): boolean =>
  subject.kind === "person"
    ? subject.isAdmin
    : (subject.owner?.isAdmin ?? false);

const holdsCourseRight = (
  action: Action,
  membership: Rights | null
): boolean => {
  if (!isCourseAction(action) || membership === null) return false;
  switch (COURSE_ACTIONS[action]) {
    case "member":
      return true;
    case "can-merge":
      return membership.canMerge;
    case "can-publish":
      return membership.canPublish;
  }
};

export const decide = (
  subject: Subject,
  action: Action,
  membership: Rights | null,
  course: CourseSettings | null = null
): boolean => {
  if (!mayAct(subject, action)) return false;
  if (
    subject.kind === "agent" &&
    AGENT_GATED_ACTIONS.has(action) &&
    course?.agentsMayMerge !== true
  ) {
    return false;
  }
  if (action === "self") return true;
  if (subject.kind === "person" && ANY_PERSON_ACTIONS.has(action)) return true;
  if (actsAsAdmin(subject)) return true;
  return holdsCourseRight(action, membership);
};

export type BranchRole = "owner" | "editor" | null;

export type BranchAction = Extract<
  Action,
  "branch.edit" | "branch.delete" | "branch.rename" | "branch.editor.manage"
>;

export const decideOnBranch = (
  subject: Subject,
  action: BranchAction,
  membership: Rights | null,
  role: BranchRole
): boolean => {
  if (!mayAct(subject, action)) return false;
  if (actsAsAdmin(subject)) return true;
  if (membership === null || role === null) return false;
  return action === "branch.edit" ? true : role === "owner";
};
