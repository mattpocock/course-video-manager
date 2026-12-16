---
status: accepted
supersedes-in-part: 0025-local-remote-split-one-http-transport ("What a token is")
---

# Users, Logins and one authorize chokepoint

Decided in the Users spec (#3003, Matt, 2026-12-16), built from #3004 onwards. The `authorize` chokepoint and Course Rights land with #3009.

Every request resolves an **Acting User**, and every act goes through one `authorize(user, action)` decision in `packages/core/services/authorize.server.ts`. The decision itself is a pure function, `decide`, over a closed Action catalogue (`packages/core/features/users/actions.ts`), so a new action is a type change and the rules read in one place:

- An Admin holds everything, and every Course Right without being a Member.
- A **Member** of a Course may read it. **Can Merge** adds editing the Draft, Commit and Revert; **Can Publish** adds Publish. Until Branches exist the Draft is the Main Branch's, so editing it needs Can Merge.
- An Agent is decided as its owner, Admin included, except for the Person-only acts (managing Users, Members, Agents, Agent Keys, Login Links, approving a Login), which refuse every Agent.
- A deactivated User, or an Agent whose owner is deactivated, is refused everything.
- Anything not Course-scoped (standalone Videos, Pitches, Shorts, footage, the Edit Log) is Admin-only.

Where it is asked:

- **Every remote route declares its action**, and `forward` asks `authorize` before calling the service. A route that declares none is Admin-only, and a test fails on it, so a new route stays locked until someone opens it on purpose.
- A Course action is checked at the route against **some** Course, because the route does not know its Course yet; the service checks the actual Course where it learns it: the **Draft guard** for `draft.edit`, Commit, Revert and Publish. So a refusal names the Course.
- **A Course read names its target** (#3014). A `course.read` route says which of its arguments is which entity (`reads(["video", 0])`), and the route resolves each one's Course (the same walk the Edit Log uses) and asks `course.read` of it, before the read runs. A list (`cvm course list`, `cvm search`) names none and is narrowed to the readable Courses instead, and a reference (`resolveEntityRef`) is checked on what it resolved to. Unlike writes, reads are checked at the route: a read has no guard of its own to do it.
- A refusal is a typed `NotAllowedError` naming the action and the Course, exit code 10 in the CLI.

## Amends ADR 0025: what a token is

ADR 0025 made tokens unscoped and said scoping becomes urgent "the day a token is handed to something the author did not write". That day is now planned for, so a token is no longer unscoped: it authenticates as its owning User, an Agent, and grants exactly what that Agent's owner may do. Every token minted before Users belongs to `matt/legacy`, an Agent Matt owns, so each keeps doing what it did. Authentication failures keep ADR 0025's single indistinguishable answer (exit 5); authorization failures are a different, distinguishable answer (exit 10), because by then the caller has proved who it is.

## Left out of cookout's model

Copied from cookout's login model, a little simpler. Left out: the credential lineage cascade (revoking a Login does not revoke what it approved), agent sessions, agent join requests, setup links, Login alerts and Admin oversight alerts. Per-Agent rights narrower than the owner's are left out too.

## Considered

- **Authorizing at the route only.** Rejected: a route sees ids, not Courses, and resolving the Course per route would duplicate the Draft guard's walk. The guard already finds the Course for every Draft write.
- **Per-route Course resolvers for reads.** Deferred from #3009 and taken by #3014: a read has no Draft guard to resolve its Course, so its route does. Checking in each read service instead was not chosen: the route already knows which argument names what, and the read services stay as the desktop calls them.
