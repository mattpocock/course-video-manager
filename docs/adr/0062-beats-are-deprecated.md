---
status: accepted
supersedes-in-part: 0017-adopt-beat-as-planning-unit-name
---

# Beats are deprecated

Decided by Matt while grilling Lessons on the Planning Diagram (Q17, Q19), spec #2891, ticket #2892. Supersedes [ADR 0017](0017-adopt-beat-as-planning-unit-name.md) in part: the name **Beat** stays, but the Beat is retired as the unit a Video is planned in.

Planning is moving to two places. The **Planning Diagram** plans a Course: its **Learning Goals**, their **Learning Goal Dependencies**, and the Lessons that group them. A Video's **Animatic** (its **Clip Mockups**) plans each moment of a Video before filming. A Beat sits between the two, and keeping it current alongside both cost more than it gave: it was the only path from a Learning Goal to a Lesson (Beat, then its Video, then that Video's Lesson), and it made the author plan the same Video twice.

So Beats are deprecated, and nothing is deleted.

What stays:

- Beat data: the table, its rows and the links between Beats and Learning Goals. No migration.
- `cvm beat list`, and a Learning Goal's `beatIds`, read exactly as before and print nothing new.
- AI prompts that read existing Beats, the Article Writer's Beat context among them, so old Videos still write well.
- `cvm beat` writes (`add`, `update`, `move`, `delete`) and `cvm learning-goal update --unlink-beat`. Each prints one deprecation warning on stderr, then behaves as before, with the same stdout and exit code, so existing scripts keep working while agents learn to stop using them.

What goes (in #2892's sibling tickets of #2891, not all at once):

- The Beat UI: the Video editor's Beats tab, the course view's Lesson Beat tree and its visibility toggle, the Beat items in the Video menus, and the **Beat Warning** / **Learning Goal Warning** in the course view.
- AI prompts that propose or write Beats.

## Considered

- **Deleting Beats outright** (the table, the CLI noun, the Article Writer context). Rejected: old Videos' articles still draw on their Beats, and dropping a table is a contract migration with nothing to gain yet.
- **Leaving Beats as they are.** Rejected: an agent reading the glossary or `cvm --help` would keep planning in Beats, and the Beat UI keeps inviting the author to.
- **Refusing Beat writes.** Rejected for now: a warning teaches the same thing without breaking a script mid-run.
