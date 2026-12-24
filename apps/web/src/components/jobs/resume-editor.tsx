import { type StructuredResume, structuredResume } from '@jobdeputy/shared/resume';
import { TAILORING_EDITS_PER_MONTH } from '@jobdeputy/shared/tailoring';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  type Dispatch,
  type FormEvent,
  Fragment,
  type RefObject,
  type SetStateAction,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Field, TextAreaField } from '@/components/auth/fields.tsx';
import { momentHere } from '@/components/jobs/cooldown.ts';
import { LoadFailed } from '@/components/setup/parts.tsx';
import { Button } from '@/components/ui/button.tsx';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog.tsx';
import { QueryRegion } from '@/components/ui/query-region.tsx';
import { copy, fill } from '@/copy/index.ts';
import { ApiError, useApi } from '@/lib/api/index.ts';
import {
  editTailoring,
  type Tailoring,
  type Tailorings,
  tailoringFiles,
  tailoringsKey,
} from '@/lib/api/tailorings.ts';
import { cn } from '@/lib/utils.ts';
import { CertificationFields, EducationFields } from './resume-education.tsx';
import {
  type ContactField,
  ContactFields,
  DateFields,
  type Facts,
  factsOf,
  type Help,
  helpFor,
  ProjectLinkField,
  withFacts,
} from './resume-facts.tsx';

const text = copy.matchesPage.tailor.edit;

/** The schema's limits (packages/shared resume.ts), kept here as the form's. */
const MAX = {
  summary: 800,
  group: 40,
  item: 60,
  items: 20,
  groups: 8,
  bullet: 400,
  experienceBullets: 10,
  projectBullets: 6,
} as const;

/** What the form holds: the parts an edit may change, as typed. */
export interface Draft {
  summary: string;
  /** `original`: the group's items as read, kept unless its field changes (an item may hold a comma). */
  skills: {
    key: number;
    group: string;
    items: string;
    original?: { text: string; items: string[] };
  }[];
  /** #635: the "Currently learning" skills: kept as they are, or removed. */
  learning?: string[] | undefined;
  experience: { id: string; label: string; bullets: Point[] }[];
  projects: { id: string; label: string; bullets: Point[] }[];
  /** #1039: the base résumé's own facts; none in a tailored version's editor, which can't change them. */
  facts?: Facts;
}

/** A point as typed, with a key of its own (rows keep theirs when one above is removed). */
interface Point {
  key: number;
  text: string;
}

/** #1022: a place in the form to open it at, by the résumé's own indexes (from 0). */
export interface EditorPlace {
  part: 'contact' | 'summary' | 'skills' | 'experience' | 'education' | 'projects';
  /** The skills group, job, school or project; in the contact's links, the link. */
  entry?: number | undefined;
  point?: number | undefined;
  /** #1039: a fact's field: a contact detail, a job's or a school's date, a project's link. */
  field?: ContactField | 'links' | 'link' | 'start' | 'end' | undefined;
}

/**
 * The control at a place: its field, or the button that adds one where there is none yet. A point
 * or a link is found by its words first: in a draft kept from before, it may have moved.
 */
function controlAt(
  form: HTMLElement,
  { part, entry = 0, point = 0, field }: EditorPlace,
  draft: Draft,
  original: StructuredResume,
): HTMLElement | null {
  const at = (name: string) => form.querySelector<HTMLElement>(`[data-at="${name}"]`);
  if (part === 'summary') return at('summary');
  if (field === 'links') {
    const link = original.contact.links[entry];
    const moved = draft.facts?.contact.links.findIndex((l) => l.text === link) ?? -1;
    return at(`contact-links-${moved < 0 ? entry : moved}`) ?? at('contact-links-add');
  }
  if (part === 'contact') return at(`contact-${field}`);
  // A school removed in a kept draft, or none in the résumé: where one is added.
  if (part === 'education') return at(`education-${entry}-${field}`) ?? at('education-add');
  if (field) return at(`${part}-${entry}-${field}`);
  if (part === 'skills') return at(`skills-${entry}`) ?? at('skills-0') ?? at('skills-add');
  const words = original[part][entry]?.bullets[point];
  const moved = draft[part][entry]?.bullets.findIndex((b) => b.text === words) ?? -1;
  return (
    at(`${part}-${entry}-${moved < 0 ? point : moved}`) ??
    at(`${part}-${entry}-0`) ??
    at(`${part}-${entry}-add`)
  );
}

let lastKey = 0;
const nextKey = () => ++lastKey;

/** Entries named alike (a role held twice) get their place in the name, so each control's name is its own. */
export function distinct<T extends { label: string }>(entries: T[]): T[] {
  const count = new Map<string, number>();
  for (const e of entries) count.set(e.label, (count.get(e.label) ?? 0) + 1);
  const seen = new Map<string, number>();
  return entries.map((e) => {
    if ((count.get(e.label) ?? 0) < 2) return e;
    const n = (seen.get(e.label) ?? 0) + 1;
    seen.set(e.label, n);
    return { ...e, label: fill(text.sameName, { label: e.label, n: String(n) }) };
  });
}

/** A school by the résumé's own words: "BSc at State University", or the school alone. */
export function schoolNames(resume: StructuredResume): string[] {
  const names = resume.education.map(({ degree, field, school }) => {
    const studied = degree ?? field;
    return {
      label: studied
        ? fill(copy.resumesPage.check.place.school, { degree: studied, school })
        : school,
    };
  });
  return distinct(names).map(({ label }) => label);
}

const entryNames = (resume: StructuredResume) => ({
  schools: schoolNames(resume),
  certifications: distinct(resume.certifications.map(({ name }) => ({ label: name }))).map(
    ({ label }) => label,
  ),
});

/** What the form starts from; `facts`: with the base résumé's own facts. */
export function draftOf(resume: StructuredResume, facts = false): Draft {
  const points = (list: string[]) => list.map((text) => ({ key: nextKey(), text }));
  return {
    summary: resume.summary ?? '',
    skills: resume.skills.map((g) => {
      const items = g.items.join(', ');
      return { key: nextKey(), group: g.group, items, original: { text: items, items: g.items } };
    }),
    learning: resume.learning,
    experience: distinct(
      resume.experience.map((e) => ({
        id: e.id,
        label: fill(text.entryLabel, { title: e.title, employer: e.employer }),
        bullets: points(e.bullets),
      })),
    ),
    projects: distinct(
      resume.projects.map((p) => ({ id: p.id, label: p.name, bullets: points(p.bullets) })),
    ),
    ...(facts ? { facts: factsOf(resume, nextKey) } : {}),
  };
}

/**
 * A group's typed skills, split at the commas, but each original skill that holds a comma kept
 * whole while it is still there as read ("AWS (Lambda, S3)" stays one skill).
 */
function itemsOf(typed: string, original: readonly string[]): string[] {
  const kept: string[] = [];
  let rest = typed;
  // Longest first: a shorter skill that starts a longer one never takes part of it.
  const withCommas = original.filter((o) => o.includes(',')).sort((a, b) => b.length - a.length);
  for (const item of withCommas) {
    // Only as a whole skill: at the line's start or after a comma, and up to one or its end.
    const escaped = item.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const whole = new RegExp(`(^|,)(\\s*)${escaped}(\\s*)(?=,|$)`);
    if (!whole.test(rest)) continue;
    // Every time it is there as a whole skill (it may be typed twice).
    const at = kept.length;
    kept.push(item);
    while (whole.test(rest)) {
      rest = rest.replace(whole, (_, start: string, space: string, end: string) => {
        return `${start}${space}\uE000${at}\uE001${end}`;
      });
    }
  }
  return rest
    .split(',')
    .map((part) =>
      part.trim().replace(/\uE000(\d+)\uE001/g, (_, i: string) => kept[Number(i)] ?? ''),
    )
    .filter(Boolean);
}

/** Whether two résumés say the same, whatever their keys' order (both as the schema reads them). */
function sameResume(a: StructuredResume, b: StructuredResume): boolean {
  const canon = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(canon)
      : value && typeof value === 'object'
        ? Object.fromEntries(
            Object.entries(value as Record<string, unknown>)
              .filter(([, v]) => v !== undefined)
              .sort(([x], [y]) => x.localeCompare(y))
              .map(([k, v]) => [k, canon(v)]),
          )
        : value;
  const parsed = structuredResume.safeParse(b);
  return JSON.stringify(canon(a)) === JSON.stringify(canon(parsed.success ? parsed.data : b));
}

/**
 * The edited résumé: the original with the draft's summary, skills, and bullets (empty ones left
 * out) and, for the base résumé, its facts; all else as it was. A problem the user can fix here is
 * said in words; anything else the schema refuses, as `invalid`.
 */
export function resumeOf(
  original: StructuredResume,
  draft: Draft,
): { resume: StructuredResume } | { problem: string } {
  const skills = draft.skills
    .map((g) => ({
      group: g.group.trim(),
      // Untouched: the items as read (one may hold a comma). Typed: split at the commas.
      items:
        g.original && g.items === g.original.text
          ? g.original.items
          : itemsOf(g.items, g.original?.items ?? []),
    }))
    .filter((g) => g.group !== '' || g.items.length > 0);
  if (skills.some((g) => g.group === '')) return { problem: text.unnamedGroup };
  const empty = skills.find((g) => g.items.length === 0);
  if (empty) return { problem: fill(text.emptyGroup, { group: empty.group }) };
  const tooMany = skills.find((g) => g.items.length > MAX.items);
  if (tooMany) {
    return { problem: fill(text.tooMany, { group: tooMany.group, max: String(MAX.items) }) };
  }
  for (const g of skills) {
    const long = g.items.find((item) => item.length > MAX.item);
    if (long) {
      return {
        problem: fill(text.tooLong, {
          item: long.slice(0, 24),
          group: g.group,
          max: String(MAX.item),
        }),
      };
    }
  }
  const from = draft.facts ? withFacts(original, draft.facts) : { resume: original };
  if ('problem' in from) return from;
  const bullets = (list: Point[]) => list.map((b) => b.text.trim()).filter(Boolean);
  const summary = draft.summary.trim();
  const resume = {
    ...from.resume,
    ...(summary ? { summary } : {}),
    skills,
    experience: from.resume.experience.map((e, i) => ({
      ...e,
      bullets: draft.experience[i] ? bullets(draft.experience[i].bullets) : e.bullets,
    })),
    projects: from.resume.projects.map((p, i) => ({
      ...p,
      bullets: draft.projects[i] ? bullets(draft.projects[i].bullets) : p.bullets,
    })),
  };
  if (!summary) delete resume.summary;
  if (!draft.learning) delete resume.learning;
  const parsed = structuredResume.safeParse(resume);
  return parsed.success ? { resume: parsed.data } : { problem: text.invalid };
}

/**
 * #124: Edit on a ready version: its résumé in a wide dialog as a section form (summary, skills,
 * each entry's points), saved as a new version (`POST /me/tailorings/{id}/edits`) that the pane
 * then follows like a run. No AI, never a free run. #121: opened from the résumé's ⋯ menu, so it
 * has no button of its own: `onOpenChange` is the caller's, and the focus goes back to `returnTo`
 * (the menu's button) when it closes.
 */
export function ResumeEditDialog({
  version,
  company,
  open,
  onOpenChange,
  returnTo,
}: {
  version: Tailoring;
  company: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** What takes the focus back when the dialog closes (its opener is a menu item, gone by then). */
  returnTo: RefObject<HTMLElement | null>;
}) {
  // The version the dialog opened on: a newer one ending meanwhile never swaps the form. Taken as
  // it opens (state adjusted during render, React's pattern for a prop change).
  const [editing, setEditing] = useState(version);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setEditing(version);
  }
  // What was typed, kept when the dialog closes unsaved (Escape, outside, Cancel) until it is
  // saved: reopening the same version shows it again.
  const [kept, setKept] = useState<{ documentId: string; draft: Draft } | null>(null);
  const [pending, setPending] = useState(false);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (pending) return;
        onOpenChange(next);
      }}
    >
      <DialogContent
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnTo.current?.focus();
        }}
      >
        <div className="grid gap-5 p-5 sm:p-8">
          {/* As the preview's head: the title, and Close at its end. */}
          <div className="flex flex-wrap-reverse items-start justify-between gap-3">
            <div className="grid gap-1">
              <DialogTitle className="m-0 font-display text-[clamp(1.375rem,3vw,1.75rem)] leading-tight font-medium tracking-[-0.02em]">
                {fill(text.title, { company })}
              </DialogTitle>
              <DialogDescription className="m-0 max-w-[60ch] text-sm text-muted-foreground">
                {text.line}
              </DialogDescription>
            </div>
            <DialogClose asChild>
              <Button variant="outline" aria-disabled={pending}>
                {text.close}
              </Button>
            </DialogClose>
          </div>
          {open && (
            <EditorBody
              version={editing}
              company={company}
              pending={pending}
              setPending={setPending}
              kept={kept?.documentId === editing.documentId ? kept.draft : undefined}
              onDraft={(draft) => setKept({ documentId: editing.documentId, draft })}
              // The draft stays with the version it was typed on until another is edited: if the
              // new version then fails, Edit on this one brings the typing back.
              onDone={() => onOpenChange(false)}
            />
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function EditorBody({
  version,
  company,
  pending,
  setPending,
  kept,
  onDraft,
  onDone,
}: {
  version: Tailoring;
  company: string;
  pending: boolean;
  setPending: (pending: boolean) => void;
  kept: Draft | undefined;
  onDraft: (draft: Draft) => void;
  onDone: () => void;
}) {
  const api = useApi();
  const submit = useVersionSubmit(version, company);
  // The same read as the preview's: a ready version never changes.
  const files = useQuery({
    queryKey: ['tailorings', 'resume', version.documentId],
    queryFn: () => tailoringFiles(api, version.documentId),
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: Number.POSITIVE_INFINITY,
    refetchOnWindowFocus: false,
    retry: (failures, error) =>
      failures < 1 && error instanceof ApiError && error.kind === 'offline',
  });
  return (
    <QueryRegion
      query={files}
      skeleton={{ kind: 'lines', rows: 10 }}
      label={text.loading}
      error={
        <LoadFailed
          error={files.error}
          message={text.loadFailed}
          retry={copy.matchesPage.tailor.preview.retry}
          onRetry={() => void files.refetch()}
          retrying={files.isFetching}
        />
      }
    >
      {(data) =>
        data.resume ? (
          <ResumeForm
            submit={submit}
            original={data.resume}
            pending={pending}
            setPending={setPending}
            kept={kept}
            onDraft={onDraft}
            onDone={onDone}
          />
        ) : (
          <p role="alert" className="m-0 text-sm font-[650] text-danger-ink">
            {text.unavailable}
          </p>
        )
      }
    </QueryRegion>
  );
}

/**
 * A tailored version's save (#124): a new version, followed in the pane like a run. Returns the
 * words to say when it was refused, else nothing.
 */
function useVersionSubmit(version: Tailoring, company: string) {
  const api = useApi();
  const queries = useQueryClient();
  /** When the monthly caps start again (the server's UTC month, as the free runs show it). */
  const resetAt = () =>
    queries.getQueryData<Tailorings>(tailoringsKey(version.companyKey))?.allowance.nextAt;
  return async (resume: StructuredResume): Promise<string | null> => {
    try {
      const { tailoring } = await editTailoring(api, version.documentId, resume);
      // Shown at once and followed, as a Tailor click's run is.
      queries.setQueryData<Tailorings>(tailoringsKey(version.companyKey), (was) =>
        was ? { ...was, tailorings: [tailoring, ...was.tailorings] } : was,
      );
      return null;
    } catch (failure) {
      // The pane as the API has it now: a run started elsewhere, or a newer version.
      void queries.invalidateQueries({ queryKey: tailoringsKey(version.companyKey) });
      const e = failure instanceof ApiError ? failure : undefined;
      if (e?.code === 'tailoring_busy') return fill(text.busy, { company });
      if (e?.code === 'edit_limit') {
        const at = resetAt();
        const max = String(TAILORING_EDITS_PER_MONTH);
        return at
          ? fill(text.limit, { max, date: momentHere(at) })
          : fill(text.limitNoDate, { max });
      }
      if (e?.code === 'not_ready' || e?.kind === 'not-found') return text.notReady;
      return refusalWords(failure);
    }
  };
}

/**
 * #1039: help for the facts that need a look: as the form opens, then only once the person goes on
 * to another field (`look`), never while they are still typing; gone as soon as it is right.
 */
function useHelp(original: StructuredResume, facts: Facts | undefined) {
  const now = useMemo<Help>(
    () => (facts ? helpFor(original, facts, new Date()) : new Map()),
    [original, facts],
  );
  const [seen, setSeen] = useState(now);
  const help = useMemo<Help>(() => new Map([...now].filter(([at]) => seen.has(at))), [now, seen]);
  return { help, look: () => setSeen(now) };
}

/** The words for a save refused for no reason of its own: offline, invalid, or anything else. */
export function refusalWords(failure: unknown): string {
  const e = failure instanceof ApiError ? failure : undefined;
  return e?.kind === 'offline' ? text.offline : e?.kind === 'invalid' ? text.invalid : text.failed;
}

/**
 * #124: the résumé's section form (summary, skills, each entry's points), shared by the tailored
 * version's editor and the base résumé's (Résumés). `submit` saves the edited résumé and returns
 * the words to say when it was refused, else nothing; then `onDone`. #1039: `facts` adds the base
 * résumé's own: contact details and links, each job's dates, education, certifications, a project's
 * link.
 */
export function ResumeForm({
  original,
  pending,
  setPending,
  kept,
  onDraft,
  submit,
  saveLabel = text.save,
  onDone,
  startAt,
  facts = false,
}: {
  original: StructuredResume;
  pending: boolean;
  setPending: (pending: boolean) => void;
  /** What was typed before the dialog last closed unsaved. */
  kept: Draft | undefined;
  onDraft: (draft: Draft) => void;
  submit: (resume: StructuredResume) => Promise<string | null>;
  saveLabel?: string;
  /** Saved: the dialog closes. */
  onDone: () => void;
  /** #1022: where the form opens: that field is brought into view, with the focus. */
  startAt?: EditorPlace | undefined;
  facts?: boolean;
}) {
  const [draft, setDraft] = useState<Draft>(() => kept ?? draftOf(original, facts));
  const form = useRef<HTMLFormElement>(null);
  // As the form opened: what changes later never moves the person from where they are typing.
  const opened = useRef({ startAt, draft, original });
  useEffect(() => {
    const { startAt, draft, original } = opened.current;
    const control = startAt && form.current && controlAt(form.current, startAt, draft, original);
    if (!control) return;
    control.focus({ preventScroll: true });
    control.scrollIntoView({ block: 'center' });
  }, []);
  // Every change also kept above the dialog, so closing it unsaved loses nothing.
  const keep = useRef(onDraft);
  keep.current = onDraft;
  useEffect(() => keep.current(draft), [draft]);
  const [error, setError] = useState<{ words: string; count: number } | null>(null);
  const { help, look } = useHelp(original, draft.facts);
  const setFacts: Dispatch<SetStateAction<Facts>> = (change) =>
    setDraft((was) => {
      if (!was.facts) return was;
      return { ...was, facts: typeof change === 'function' ? change(was.facts) : change };
    });
  const setSchools = (change: (schools: Facts['schools']) => Facts['schools']) =>
    setFacts((was) => ({ ...was, schools: change(was.schools) }));
  const setCertifications = (
    change: (certifications: Facts['certifications']) => Facts['certifications'],
  ) => setFacts((was) => ({ ...was, certifications: change(was.certifications) }));
  const say = (words: string) => setError((was) => ({ words, count: (was?.count ?? 0) + 1 }));

  async function save(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    const made = resumeOf(original, draft);
    if ('problem' in made) {
      say(made.problem);
      look();
      return;
    }
    // Nothing changed: no new version (it would use an edit and render both files again).
    // Nothing changed (or only spaces that are trimmed): said, and nothing is sent.
    if (sameResume(made.resume, original)) {
      say(text.nothing);
      return;
    }
    setPending(true);
    setError(null);
    try {
      const refused = await submit(made.resume);
      if (refused) say(refused);
      else onDone();
    } finally {
      setPending(false);
    }
  }

  const setBullets = (
    part: 'experience' | 'projects',
    index: number,
    change: (bullets: Point[]) => Point[],
  ) =>
    setDraft((was) => ({
      ...was,
      [part]: was[part].map((entry, i) =>
        i === index ? { ...entry, bullets: change(entry.bullets) } : entry,
      ),
    }));

  /** The schools and certifications by their names as read: they don't change as one is typed. */
  const named = useMemo(() => entryNames(original), [original]);

  return (
    <form
      ref={form}
      noValidate
      onSubmit={save}
      // Enter in a one-line field never saves the whole résumé (only the Save button does).
      onKeyDown={(event) => {
        if (event.key === 'Enter' && (event.target as HTMLElement).tagName === 'INPUT') {
          event.preventDefault();
        }
      }}
      onFocus={(event) => {
        // On the way into a field only: help that comes under a button's press would move it away.
        if (event.target.matches('input, textarea')) look();
      }}
      className="grid gap-7"
    >
      {draft.facts && (
        <ContactFields
          facts={draft.facts}
          help={help}
          pending={pending}
          nextKey={nextKey}
          onChange={setFacts}
        />
      )}
      <TextAreaField
        data-at="summary"
        label={text.summary}
        value={draft.summary}
        maxLength={MAX.summary}
        rows={4}
        readOnly={pending}
        onChange={(event) => {
          const summary = event.target.value;
          setDraft((was) => ({ ...was, summary }));
        }}
      />

      <fieldset className="m-0 grid gap-3 border-0 p-0" disabled={pending}>
        <legend className="mb-1 p-0 font-[750]">{text.skills}</legend>
        <p className="m-0 text-[0.8125rem] text-muted-foreground">{text.skillsHint}</p>
        {draft.skills.map((g, n) => (
          <div
            key={g.key}
            className="grid gap-2 rounded-[14px] border border-line p-3 sm:grid-cols-[minmax(0,12rem)_1fr_auto] sm:items-end"
          >
            <Field
              label={fill(text.groupN, { n: String(n + 1) })}
              value={g.group}
              maxLength={MAX.group}
              onChange={(event) => {
                const group = event.target.value;
                setDraft((was) => ({
                  ...was,
                  skills: was.skills.map((x) => (x.key === g.key ? { ...x, group } : x)),
                }));
              }}
            />
            <Field
              // By the group's place, not its typed name: the name read out doesn't change per key.
              label={fill(text.itemsUnnamed, { n: String(n + 1) })}
              value={g.items}
              data-at={`skills-${n}`}
              onChange={(event) => {
                const items = event.target.value;
                setDraft((was) => ({
                  ...was,
                  skills: was.skills.map((x) => (x.key === g.key ? { ...x, items } : x)),
                }));
              }}
            />
            <Button
              type="button"
              variant="outline"
              aria-label={fill(text.removeGroup, {
                group: fill(text.groupN, { n: String(n + 1) }),
              })}
              onClick={() => {
                setDraft((was) => ({ ...was, skills: was.skills.filter((x) => x.key !== g.key) }));
              }}
            >
              {text.remove}
            </Button>
          </div>
        ))}
        {draft.skills.length < MAX.groups && (
          <div>
            <Button
              type="button"
              variant="outline"
              data-at="skills-add"
              onClick={() => {
                setDraft((was) => ({
                  ...was,
                  skills: [...was.skills, { key: nextKey(), group: '', items: '' }],
                }));
              }}
            >
              {text.addGroup}
            </Button>
          </div>
        )}
        {draft.learning && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[14px] border border-line p-3">
            <p className="m-0 min-w-0 break-words">
              {fill(text.learning, { skills: draft.learning.join(', ') })}
            </p>
            <Button
              type="button"
              variant="outline"
              aria-label={text.removeLearning}
              onClick={() => {
                setDraft((was) => ({ ...was, learning: undefined }));
              }}
            >
              {text.remove}
            </Button>
          </div>
        )}
      </fieldset>

      {(['experience', 'education', 'projects'] as const).map((part) =>
        part === 'education' ? (
          draft.facts && (
            <Fragment key={part}>
              <EducationFields
                schools={draft.facts.schools}
                labels={named.schools}
                help={help}
                pending={pending}
                nextKey={nextKey}
                onChange={setSchools}
              />
              <CertificationFields
                certifications={draft.facts.certifications}
                labels={named.certifications}
                pending={pending}
                onChange={setCertifications}
              />
            </Fragment>
          )
        ) : draft[part].length === 0 ? null : (
          <fieldset key={part} className="m-0 grid gap-5 border-0 p-0" disabled={pending}>
            <legend className="mb-1 p-0 font-[750]">
              {part === 'experience' ? text.experience : text.projects}
            </legend>
            {draft[part].map((entry, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: entry IDs aren't promised unique, and the form maps back to the résumé by place too.
              <div key={`${part}-${index}`} className="grid gap-3">
                <h4 className="m-0 text-sm font-[700]">{entry.label}</h4>
                {draft.facts &&
                  (part === 'experience' ? (
                    <DateFields
                      entry={entry.label}
                      index={index}
                      facts={draft.facts}
                      help={help}
                      onChange={setFacts}
                    />
                  ) : (
                    <ProjectLinkField
                      entry={entry.label}
                      index={index}
                      facts={draft.facts}
                      help={help}
                      onChange={setFacts}
                    />
                  ))}
                {entry.bullets.map((bullet, n) => (
                  <div key={bullet.key} className="grid grid-cols-[1fr_auto] items-end gap-2">
                    <TextAreaField
                      data-at={`${part}-${index}-${n}`}
                      label={fill(text.bullet, { n: String(n + 1), entry: entry.label })}
                      value={bullet.text}
                      maxLength={MAX.bullet}
                      rows={2}
                      onChange={(event) => {
                        const typed = event.target.value;
                        setBullets(part, index, (list) =>
                          list.map((b) => (b.key === bullet.key ? { ...b, text: typed } : b)),
                        );
                      }}
                    />
                    <Button
                      type="button"
                      variant="outline"
                      aria-label={fill(text.removeBullet, { n: String(n + 1), entry: entry.label })}
                      onClick={() => {
                        setBullets(part, index, (list) => list.filter((b) => b.key !== bullet.key));
                      }}
                    >
                      {text.removeMark}
                    </Button>
                  </div>
                ))}
                {entry.bullets.length <
                  (part === 'experience' ? MAX.experienceBullets : MAX.projectBullets) && (
                  <div>
                    <Button
                      type="button"
                      variant="outline"
                      data-at={`${part}-${index}-add`}
                      aria-label={fill(text.addBulletTo, { entry: entry.label })}
                      onClick={() =>
                        setBullets(part, index, (list) => [...list, { key: nextKey(), text: '' }])
                      }
                    >
                      {text.addBullet}
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </fieldset>
        ),
      )}

      <p className="m-0 text-sm text-muted-foreground">
        {draft.facts ? copy.resumesPage.edit.facts.rest : text.rest}
      </p>
      <p
        key={error?.count ?? 0}
        role="alert"
        className={cn('m-0 text-sm font-[650] text-danger-ink', !error && 'sr-only')}
      >
        {error?.words ?? ''}
      </p>
      <div className="flex flex-wrap gap-3">
        <Button type="submit" pending={pending} pendingLabel={text.saving}>
          {saveLabel}
        </Button>
        <DialogClose asChild>
          <Button type="button" variant="outline" aria-disabled={pending}>
            {text.cancel}
          </Button>
        </DialogClose>
      </div>
    </form>
  );
}
