import { cn } from "@/lib/utils";
import {
  LEGEND,
  type ChangeOutline,
  type FieldChange,
  type GoalLink,
  type Letter,
  type Move,
  type OutlineGoal,
  type OutlineLesson,
  type OutlineSection,
  type Tally,
} from "./change-outline";
import { wordDiff } from "./word-diff";

const LETTER_CLASS: Record<Letter, string> = {
  A: "text-green-600 dark:text-green-400",
  M: "text-amber-600 dark:text-amber-400",
  D: "text-red-600 dark:text-red-400",
  R: "text-blue-600 dark:text-blue-400",
};

const MEANING = new Map(LEGEND.map((l) => [l.letter, l.meaning]));

export function StatusLetter({ letter }: { letter: Letter | null }) {
  if (letter === null)
    return <span aria-hidden className="inline-block w-4 shrink-0" />;
  return (
    <span
      title={MEANING.get(letter)}
      aria-label={MEANING.get(letter)}
      className={cn(
        "inline-block w-4 shrink-0 text-center font-mono text-xs font-semibold",
        LETTER_CLASS[letter]
      )}
    >
      {letter}
    </span>
  );
}

export function Legend({ className }: { className?: string }) {
  return (
    <p
      aria-label="Legend"
      className={cn(
        "flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground",
        className
      )}
    >
      {LEGEND.map((l) => (
        <span key={l.letter} className="inline-flex items-center gap-1">
          <StatusLetter letter={l.letter} />
          {l.meaning}
        </span>
      ))}
    </p>
  );
}

function TallyLine({ t }: { t: Tally }) {
  const parts = LEGEND.filter((l) => t[l.letter] > 0);
  if (parts.length === 0)
    return <span className="text-xs text-muted-foreground">no change</span>;
  return (
    <span className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
      {parts.map((l) => (
        <span key={l.letter} className="inline-flex items-center">
          <StatusLetter letter={l.letter} />
          {t[l.letter]}
        </span>
      ))}
    </span>
  );
}

export function SummaryCards({
  outline,
  stacked = false,
}: {
  outline: ChangeOutline;
  stacked?: boolean;
}) {
  const c = outline.counts;
  const cards = [
    { label: "Sections", t: c.sections },
    { label: "Lessons", t: c.lessons },
    { label: "Learning Goals", t: c.goals },
    { label: "Dependencies", t: c.dependencies },
  ];
  return (
    <div
      className={cn(
        "grid gap-3",
        stacked ? "grid-cols-1" : "grid-cols-2 sm:grid-cols-4"
      )}
    >
      {cards.map((card) => (
        <div
          key={card.label}
          aria-label={card.label}
          className="rounded-lg border bg-card px-3 py-2"
        >
          <div className="text-xs text-muted-foreground">{card.label}</div>
          <div className="text-lg font-semibold">{card.t.total}</div>
          <TallyLine t={card.t} />
        </div>
      ))}
    </div>
  );
}

function WordDiff({ before, after }: { before: string; after: string }) {
  return (
    <span className="whitespace-pre-wrap">
      {wordDiff(before, after).map((part, i) =>
        part.kind === "same" ? (
          <span key={i}>{part.text}</span>
        ) : part.kind === "added" ? (
          <ins key={i} className="rounded-sm bg-muted no-underline">
            {part.text}
          </ins>
        ) : (
          <del key={i} className="text-muted-foreground">
            {part.text}
          </del>
        )
      )}
    </span>
  );
}

const isShort = (f: FieldChange) =>
  f.before.length <= 60 && f.after.length <= 60;

function FieldTable({ fields }: { fields: readonly FieldChange[] }) {
  if (fields.length === 0) return null;
  return (
    <table className="w-full text-sm">
      <tbody>
        {fields.map((f) => (
          <tr key={f.name} className="border-t align-top first:border-t-0">
            <td className="w-28 py-1 pr-3 text-xs text-muted-foreground">
              {f.name}
            </td>
            <td className="py-1">
              {isShort(f) ? (
                <>
                  <span className="text-muted-foreground line-through">
                    {f.before || "(empty)"}
                  </span>
                  <span className="text-muted-foreground"> → </span>
                  <span>{f.after || "(empty)"}</span>
                </>
              ) : (
                <WordDiff before={f.before} after={f.after} />
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function MoveLine({ move }: { move: Move | null }) {
  if (move === null) return null;
  return (
    <p className="text-sm">
      <span className="text-muted-foreground">Moved from </span>
      {move.from}
      <span className="text-muted-foreground"> to </span>
      {move.to}
    </p>
  );
}

function Links({
  title,
  links,
}: {
  title: string;
  links: readonly GoalLink[];
}) {
  return (
    <div>
      <div className="mb-1 text-xs text-muted-foreground">
        {title} ({links.length})
      </div>
      {links.length === 0 ? (
        <p className="text-xs text-muted-foreground/60">none</p>
      ) : (
        <ul className="space-y-1 text-sm">
          {links.map((l) => (
            <li
              key={`${l.path}/${l.title}`}
              className="flex items-baseline gap-1.5"
            >
              <StatusLetter letter={l.letter} />
              <span className="min-w-0">
                <span className={cn(l.letter === "D" && "line-through")}>
                  {l.title}
                </span>
                <span className="block text-xs text-muted-foreground">
                  {l.path}
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

type Item = OutlineSection | OutlineLesson | OutlineGoal;

const KIND_NAME = {
  section: "Section",
  lesson: "Lesson",
  learningGoal: "Learning Goal",
} as const;

export const hasDetail = (item: Item) =>
  item.kind === "learningGoal" || item.fields.length > 0 || item.move !== null;

export function ItemDetail({
  item,
  heading = false,
}: {
  item: Item;
  heading?: boolean;
}) {
  return (
    <div
      aria-label={`${KIND_NAME[item.kind]} detail`}
      className="space-y-2 rounded-md border bg-muted/20 px-3 py-2"
    >
      {heading && (
        <div>
          <div className="flex items-center gap-1.5 text-sm font-semibold">
            <StatusLetter letter={item.letter} />
            {item.title}
          </div>
          <div className="pl-5 text-xs text-muted-foreground">
            {KIND_NAME[item.kind]}
            {item.kind === "learningGoal" && ` · ${item.path}`}
            {item.priority !== null && ` · P${item.priority}`}
          </div>
        </div>
      )}
      {item.description !== "" &&
        item.kind === "learningGoal" &&
        !item.fields.some((f) => f.name === "description") && (
          <p className="whitespace-pre-wrap text-sm text-foreground/90">
            {item.description}
          </p>
        )}
      <FieldTable fields={item.fields} />
      <MoveLine move={item.move} />
      {item.kind === "learningGoal" && (
        <div
          className={cn("grid gap-3", heading ? "grid-cols-1" : "grid-cols-2")}
        >
          <Links title="Needs" links={item.needs} />
          <Links title="Needed by" links={item.neededBy} />
        </div>
      )}
    </div>
  );
}
