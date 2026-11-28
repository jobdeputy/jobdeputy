import { type StructuredResume, structuredResume } from '@jobdeputy/shared/resume';
import { TAILORING_EDITS_PER_MONTH } from '@jobdeputy/shared/tailoring';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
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
  DialogTrigger,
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
interface Draft {
  summary: string;
  /** `original`: the group's items as read, kept unless its field changes (an item may hold a comma). */
  skills: {
    key: number;
    group: string;
    items: string;
    original?: { text: string; items: string[] };
  }[];
  experience: { id: string; label: string; bullets: Point[] }[];
  projects: { id: string; label: string; bullets: Point[] }[];
}

/** A point as typed, with a key of its own (rows keep theirs when one above is removed). */
interface Point {
  key: number;
  text: string;
}

let lastKey = 0;
const nextKey = () => ++lastKey;

export function draftOf(resume: StructuredResume): Draft {
  const points = (list: string[]) => list.map((text) => ({ key: nextKey(), text }));
  return {
    summary: resume.summary ?? '',
    skills: resume.skills.map((g) => {
      const items = g.items.join(', ');
      return { key: nextKey(), group: g.group, items, original: { text: items, items: g.items } };
    }),
    experience: resume.experience.map((e) => ({
      id: e.id,
      label: `${e.title}, ${e.employer}`,
      bullets: points(e.bullets),
    })),
    projects: resume.projects.map((p) => ({ id: p.id, label: p.name, bullets: points(p.bullets) })),
  };
}

/**
 * The edited résumé: the original with the draft's summary, skills, and bullets (empty ones left
 * out); contact, education, and certifications as they were. A problem the user can fix here is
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
          : g.items
              .split(',')
              .map((item) => item.trim())
              .filter(Boolean),
    }))
    .filter((g) => g.group !== '' || g.items.length > 0);
  if (skills.some((g) => g.group === '')) return { problem: text.unnamedGroup };
  const empty = skills.find((g) => g.items.length === 0);
  if (empty) return { problem: fill(text.emptyGroup, { group: empty.group }) };
  const tooMany = skills.find((g) => g.items.length > MAX.items);
  if (tooMany) return { problem: fill(text.tooMany, { what: tooMany.group }) };
  for (const g of skills) {
    const long = g.items.find((item) => item.length > MAX.item);
    if (long) {
      return {
        problem: fill(text.tooLong, {
          item: `${long.slice(0, 24)}…`,
          group: g.group,
          max: String(MAX.item),
        }),
      };
    }
  }
  const bullets = (list: Point[]) => list.map((b) => b.text.trim()).filter(Boolean);
  const summary = draft.summary.trim();
  const resume = {
    ...original,
    ...(summary ? { summary } : {}),
    skills,
    experience: original.experience.map((e, i) => ({
      ...e,
      bullets: draft.experience[i] ? bullets(draft.experience[i].bullets) : e.bullets,
    })),
    projects: original.projects.map((p, i) => ({
      ...p,
      bullets: draft.projects[i] ? bullets(draft.projects[i].bullets) : p.bullets,
    })),
  };
  if (!summary) delete resume.summary;
  const parsed = structuredResume.safeParse(resume);
  return parsed.success ? { resume: parsed.data } : { problem: text.invalid };
}

/**
 * #124: Edit on a ready version: its résumé in a wide dialog as a section form (summary, skills,
 * each entry's points), saved as a new version (`POST /me/tailorings/{id}/edits`) that the pane
 * then follows like a run. No AI, never a free run.
 */
export function ResumeEditButton({
  version,
  company,
  disabled = false,
}: {
  version: Tailoring;
  company: string;
  /** A run at work (a new version on its way): Edit waits for it, but stays where it is. */
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!pending) setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        <Button
          variant="outline"
          aria-disabled={disabled}
          onClick={(event) => {
            if (disabled) event.preventDefault();
          }}
        >
          {text.open}
        </Button>
      </DialogTrigger>
      <DialogContent>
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
              version={version}
              company={company}
              pending={pending}
              setPending={setPending}
              onDone={() => setOpen(false)}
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
  onDone,
}: {
  version: Tailoring;
  company: string;
  pending: boolean;
  setPending: (pending: boolean) => void;
  onDone: () => void;
}) {
  const api = useApi();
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
          <EditorForm
            version={version}
            company={company}
            original={data.resume}
            pending={pending}
            setPending={setPending}
            onDone={onDone}
          />
        ) : (
          <p role="alert" className="m-0 text-sm font-[650] text-danger-ink">
            {text.loadFailed}
          </p>
        )
      }
    </QueryRegion>
  );
}

function EditorForm({
  version,
  company,
  original,
  pending,
  setPending,
  onDone,
}: {
  version: Tailoring;
  company: string;
  original: StructuredResume;
  pending: boolean;
  setPending: (pending: boolean) => void;
  onDone: () => void;
}) {
  const api = useApi();
  const queries = useQueryClient();
  const [draft, setDraft] = useState<Draft>(() => draftOf(original));
  const [error, setError] = useState<{ words: string; count: number } | null>(null);
  const say = (words: string) => setError((was) => ({ words, count: (was?.count ?? 0) + 1 }));

  /** When the monthly caps start again (the server's UTC month, as the free runs show it). */
  const resetAt = () =>
    queries.getQueryData<Tailorings>(tailoringsKey(version.companyKey))?.allowance.nextAt ??
    new Date().toISOString();

  async function save(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    const made = resumeOf(original, draft);
    if ('problem' in made) {
      say(made.problem);
      return;
    }
    setPending(true);
    setError(null);
    try {
      const { tailoring } = await editTailoring(api, version.documentId, made.resume);
      // Shown at once and followed, as a Tailor click's run is.
      queries.setQueryData<Tailorings>(tailoringsKey(version.companyKey), (was) =>
        was ? { ...was, tailorings: [tailoring, ...was.tailorings] } : was,
      );
      onDone();
    } catch (failure) {
      // The pane as the API has it now: a run started elsewhere, or a newer version.
      void queries.invalidateQueries({ queryKey: tailoringsKey(version.companyKey) });
      const e = failure instanceof ApiError ? failure : undefined;
      say(
        e?.code === 'tailoring_busy'
          ? fill(text.busy, { company })
          : e?.code === 'edit_limit'
            ? fill(text.limit, {
                max: String(TAILORING_EDITS_PER_MONTH),
                date: momentHere(resetAt()),
              })
            : e?.code === 'not_ready' || e?.kind === 'not-found'
              ? text.notReady
              : e?.kind === 'offline'
                ? text.offline
                : e?.kind === 'invalid'
                  ? text.invalid
                  : text.failed,
      );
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

  return (
    <form noValidate onSubmit={save} className="grid gap-7">
      <TextAreaField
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
        {draft.skills.map((g) => (
          <div
            key={g.key}
            className="grid gap-2 rounded-[14px] border border-line p-3 sm:grid-cols-[minmax(0,12rem)_1fr_auto] sm:items-end"
          >
            <Field
              label={text.group}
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
              label={
                g.group.trim() ? fill(text.items, { group: g.group.trim() }) : text.itemsUnnamed
              }
              value={g.items}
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
              aria-label={fill(text.removeGroup, { group: g.group.trim() || text.group })}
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
      </fieldset>

      {(['experience', 'projects'] as const).map((part) =>
        draft[part].length === 0 ? null : (
          <fieldset key={part} className="m-0 grid gap-5 border-0 p-0" disabled={pending}>
            <legend className="mb-1 p-0 font-[750]">
              {part === 'experience' ? text.experience : text.projects}
            </legend>
            {draft[part].map((entry, index) => (
              <div key={entry.id} className="grid gap-3">
                <h4 className="m-0 text-sm font-[700]">{entry.label}</h4>
                {entry.bullets.map((bullet, n) => (
                  <div key={bullet.key} className="grid grid-cols-[1fr_auto] items-end gap-2">
                    <TextAreaField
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
                      ×
                    </Button>
                  </div>
                ))}
                {entry.bullets.length <
                  (part === 'experience' ? MAX.experienceBullets : MAX.projectBullets) && (
                  <div>
                    <Button
                      type="button"
                      variant="outline"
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

      <p className="m-0 text-sm text-muted-foreground">{text.rest}</p>
      <p
        key={error?.count ?? 0}
        role="alert"
        className={cn('m-0 text-sm font-[650] text-danger-ink', !error && 'sr-only')}
      >
        {error?.words ?? ''}
      </p>
      <div className="flex flex-wrap gap-3">
        <Button type="submit" pending={pending} pendingLabel={text.saving}>
          {text.save}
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
