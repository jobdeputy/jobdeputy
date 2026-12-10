import { applicantInput } from '@jobdeputy/shared/applicant';
import { MAX_ROLES, profileInput, searchInput } from '@jobdeputy/shared/profile';
import { fill } from '@jobdeputy/shared/text';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, type ReactNode, type Ref, useEffect, useRef, useState } from 'react';
import { Field, SelectField } from '@/components/auth/fields.tsx';
import { Panda, type PandaPose } from '@/components/deputy/panda.tsx';
import { COUNTRY } from '@/components/profile/profile-form.tsx';
import { plan } from '@/components/profile/roles-form.tsx';
import {
  HELP_PATH,
  PRIVACY_PATH,
  TERMS_PATH,
  TERMS_VERSION,
} from '@/components/public/public-paths.ts';
import { ReportProblem } from '@/components/report-problem.tsx';
import { Button } from '@/components/ui/button.tsx';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet.tsx';
import { copy } from '@/copy/index.ts';
import { APPLICANT_KEY, SEARCH_KEY } from '@/lib/api/answers.ts';
import { useDocuments } from '@/lib/api/documents.ts';
import { ApiError, useApi } from '@/lib/api/index.ts';
import type { Profile } from '@/lib/api/profile.ts';
import { type Role, rolesQuery } from '@/lib/api/roles.ts';
import { SET_UP_HELP_EVENT } from '@/lib/set-up-help.ts';
import { cn } from '@/lib/utils.ts';
import { FLOW_FOOTER, FLOW_NEXT } from './parts.tsx';
import { type ResumeMood, StepResume } from './step-resume.tsx';

/**
 * #408: a new account's set-up, in one flow of screens (see `GetStarted`). Each screen's answers
 * are saved when the person presses Continue (`useSaveAnswers`), through the APIs the app already
 * has; until then they are kept in this tab (`sessionStorage`), so a reload doesn't lose them.
 */

export const STATUSES = ['active', 'open', 'exploring', 'student', 'switching'] as const;
export const LEVELS = [
  'intern',
  'junior',
  'mid',
  'senior',
  'lead',
  'principal',
  'manager',
  'director',
] as const;
export const SETUPS = ['remote', 'hybrid', 'onsite'] as const;
export const TYPES = ['full_time', 'part_time', 'contract', 'internship'] as const;
/** The countries JobDeputy serves; an account is in one of them. */
export const COUNTRIES = ['US', 'GB', 'IN'] as const;
/**
 * #408: whether they can work in the account's country, as the profile's work authorization takes
 * it (`authorized`, `needsSponsorship`).
 */
export const RIGHTS = ['citizen', 'resident', 'visa', 'sponsor'] as const;
export const RIGHT_AUTHORIZATION: Record<
  (typeof RIGHTS)[number],
  { authorized: boolean; needsSponsorship: boolean }
> = {
  citizen: { authorized: true, needsSponsorship: false },
  resident: { authorized: true, needsSponsorship: false },
  visa: { authorized: true, needsSponsorship: true },
  sponsor: { authorized: false, needsSponsorship: true },
};

type Country = (typeof COUNTRIES)[number];

export type GetStartedAnswers = {
  /** Trial: the first screen's names and the job titles, saved behind like the other answers. */
  firstName?: string | undefined;
  lastName?: string | undefined;
  roles?: string[] | undefined;
  status?: (typeof STATUSES)[number] | undefined;
  levels: (typeof LEVELS)[number][];
  setups: (typeof SETUPS)[number][];
  types: (typeof TYPES)[number][];
  city?: string | undefined;
  right?: (typeof RIGHTS)[number] | undefined;
  /** A yearly floor in the country's currency. */
  minPay?: number | undefined;
  /** The final step: job tips by email (optional), and when the terms were agreed. */
  marketing?: boolean | undefined;
  agreedAt?: string | undefined;
};

const EMPTY: GetStartedAnswers = { levels: [], setups: [], types: [] };
const STORE = 'jobdeputy.getStarted';
/** The answers this tab gave before signing up, if any. */
export function storedAnswers(): GetStartedAnswers | undefined {
  try {
    const raw = sessionStorage.getItem(STORE);
    return raw ? { ...EMPTY, ...(JSON.parse(raw) as Partial<GetStartedAnswers>) } : undefined;
  } catch {
    return undefined;
  }
}

/** Forgets the answers, once they are saved to the profile. */
export function forgetAnswers() {
  try {
    sessionStorage.removeItem(STORE);
  } catch {
    // Storage blocked: nothing was kept.
  }
}

function keep(answers: GetStartedAnswers) {
  try {
    sessionStorage.setItem(STORE, JSON.stringify(answers));
  } catch {
    // Storage blocked: the person signs up all the same and sets these in the set-up.
  }
}

/** The set-up's screens, in order (#408). */
const FLOW = [
  // #473: two screens. The résumé (required) with the terms; then one card of what the deputy
  // will look for: the job titles, level, country and city (read from the résumé once that is
  // built, so the person only checks them), and the two things a résumé can't say: where to work
  // and the right to work. The rest (job type, pay, emails) waits for the board and Settings.
  'resume',
  'look',
] as const;
type FlowStep = (typeof FLOW)[number];

/** What each save writes (#473: the `look` screen holds several). */
type AnswerStep = 'name' | 'roles' | 'level' | 'work' | 'right' | 'terms';

/** The deputy's pose beside each screen. */
const POSES: Record<FlowStep, PandaPose> = {
  resume: 'apply',
  look: 'search',
};

/** A country the set-up knows (its cities, pay and visas), or undefined. */
function knownCountry(value: unknown): Country | undefined {
  return COUNTRIES.find((country) => country === value);
}

/**
 * #408: the country picked first on the name screen: the profile's when it has one, else a guess
 * from the browser (its language's region, then its time zone), else the US.
 */
function firstCountry(profile: Profile): Country {
  const saved = knownCountry((profile.location as { country?: unknown } | undefined)?.country);
  if (saved) return saved;
  try {
    const region = new Intl.Locale(navigator.language).maximize().region;
    const byLanguage = knownCountry(region === 'UK' ? 'GB' : region);
    if (byLanguage && byLanguage !== 'US') return byLanguage;
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (zone === 'Europe/London') return 'GB';
    if (zone === 'Asia/Kolkata' || zone === 'Asia/Calcutta') return 'IN';
    return byLanguage ?? (COUNTRY as Country);
  } catch {
    return COUNTRY as Country;
  }
}

/**
 * #408, #473: a new account's set-up, right after creating it on managed login, one screen at a
 * time in one card beside the deputy: the résumé (uploaded and checked) with the terms; where the
 * search is and how to work; the job titles (saved) and the level; the details the résumé holds
 * (name, country, city); then the pay and the right to work, and Start. `onDone` opens the app.
 */
export function GetStarted({ profile, onDone }: { profile: Profile; onDone: () => void }) {
  const text = copy.getStarted;
  const [index, setIndex] = useState(0);
  const step: FlowStep = FLOW[index] ?? 'resume';
  const [answers, setAnswers] = useState<GetStartedAnswers>(() => storedAnswers() ?? EMPTY);
  // Read now what later screens show (the saved job titles and résumés), and keep them while the
  // set-up is open: their screens open with them in place, so nothing moves under a click as they
  // arrive (#439: the résumé's Skip for now dropped 122 px a moment after the screen opened).
  const api = useApi();
  const savedRoles = useQuery(rolesQuery(api)).data;
  useDocuments();
  const [mood, setMood] = useState<ResumeMood>('idle');
  const [termsFirstMissing, setTermsFirstMissing] = useState(false);
  const firstName =
    answers.firstName ?? (typeof profile.firstName === 'string' ? profile.firstName : '');
  // The deputy looks straight ahead, and towards the card while the person picks; back after 2.5s.
  const [watching, setWatching] = useState(false);
  const lookAway = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(lookAway.current), []);
  // With a mouse or pen, his eyes follow the pointer, up, down and sideways (eased by the panda).
  const deputy = useRef<HTMLDivElement>(null);
  const [gaze, setGaze] = useState<[number, number] | undefined>(undefined);
  useEffect(() => {
    let frame = 0;
    const onMove = (event: PointerEvent) => {
      if (event.pointerType === 'touch') return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const box = deputy.current?.getBoundingClientRect();
        if (!box || box.width === 0) return;
        // From his eyes, about a third of the way down the art.
        const dx = event.clientX - (box.left + box.width / 2);
        const dy = event.clientY - (box.top + box.height * 0.32);
        const reach = Math.max(1, Math.hypot(dx, dy));
        const pull = Math.min(1, reach / 240);
        // Mirrored art: a pointer on the screen's left is +x for him.
        setGaze([(-dx / reach) * 12 * pull, (dy / reach) * 7 * pull]);
      });
    };
    const onLeave = () => setGaze(undefined);
    window.addEventListener('pointermove', onMove);
    document.documentElement.addEventListener('pointerleave', onLeave);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', onMove);
      document.documentElement.removeEventListener('pointerleave', onLeave);
    };
  }, []);
  const update = (change: Partial<GetStartedAnswers>) => {
    setWatching(true);
    window.clearTimeout(lookAway.current);
    lookAway.current = window.setTimeout(() => setWatching(false), 2500);
    const next = { ...answers, ...change };
    setAnswers(next);
    keep(next);
  };
  // Each new screen starts at the top, with the focus on its title for screen readers.
  const title = useRef<HTMLHeadingElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs again for each new screen.
  useEffect(() => {
    window.scrollTo({ top: 0 });
    title.current?.focus();
  }, [index]);
  const next = () => {
    keep(answers);
    setIndex((current) => Math.min(current + 1, FLOW.length - 1));
  };
  // Each screen's answers are saved when the person presses Continue (Skip saves nothing): to the
  // profile, the search preferences job matching reads, or the applicant answers. Continue moves
  // on at once and the save runs behind, one after another in order (each reads the saved item
  // fresh); a save that fails is said on the screen then showing, with Try again. The last screen
  // waits for them all before the app opens.
  const save = useSaveAnswers();
  const queue = useRef<Promise<void>>(Promise.resolve());
  const [failed, setFailed] = useState<{ step: AnswerStep; answers: GetStartedAnswers } | null>(
    null,
  );
  const failedNow = useRef(false);
  const saveBehind = (step: AnswerStep, snapshot: GetStartedAnswers) => {
    queue.current = queue.current.then(() =>
      save(step, snapshot, country).then(
        () => undefined,
        () => {
          failedNow.current = true;
          setFailed({ step, answers: snapshot });
        },
      ),
    );
  };
  const retry = () => {
    if (!failed) return;
    failedNow.current = false;
    setFailed(null);
    saveBehind(failed.step, failed.answers);
  };
  const [saving, setSaving] = useState(false);
  const finish = async (snapshot: GetStartedAnswers) => {
    setSaving(true);
    setAnswers(snapshot);
    // #473: everything on the last screen, the name first (a profile save needs it).
    for (const part of ['name', 'roles', 'level', 'work', 'right', 'terms'] as const) {
      saveBehind(part, snapshot);
    }
    await queue.current;
    setSaving(false);
    if (failedNow.current) return;
    forgetAnswers();
    onDone();
  };
  const saveFailed = failed !== null;
  const [helping, setHelping] = useState(false);
  useEffect(() => {
    const open = () => setHelping(true);
    window.addEventListener(SET_UP_HELP_EVENT, open);
    return () => window.removeEventListener(SET_UP_HELP_EVENT, open);
  }, []);
  const back = () => setIndex((current) => Math.max(current - 1, 0));
  const [country, setCountry] = useState<Country>(() => firstCountry(profile));
  const said = (line: string) => fill(line, { name: firstName });
  const speech =
    step === 'resume' && mood === 'working'
      ? text.deputy.resumeWorking
      : step === 'resume' && mood === 'ready'
        ? said(text.deputy.resumeReady)
        : said(text.deputy[step]);
  const pose: PandaPose = step === 'resume' && mood === 'working' ? 'pending' : POSES[step];
  return (
    <section
      aria-labelledby="get-started-title"
      className="grid gap-3 lg:grid-cols-[minmax(0,40rem)_minmax(0,1fr)] lg:items-start lg:gap-16"
    >
      {/* On phones and tablets the deputy sits small beside his words, above the card. */}
      <div
        aria-hidden="true"
        className="flex items-center gap-3 lg:hidden [@media(max-height:700px)]:hidden"
      >
        <Panda pose={pose} className="w-14 shrink-0 -scale-x-100 sm:w-[84px]" />
        <p className="relative rounded-2xl border border-line-soft bg-white px-3.5 py-2 font-display text-base leading-snug text-pretty text-ink shadow-panel sm:px-4 sm:py-3 sm:text-lg">
          {speech}
        </p>
      </div>

      <div className="flex flex-col">
        <div className="grid gap-2 pt-2 sm:pt-4">
          <div className="flex items-center gap-3">
            {/* Trial: Back sits with the progress, as a small arrow link. */}
            {index > 0 && (
              <button
                type="button"
                onClick={back}
                className="-ms-1 inline-flex min-h-11 items-center gap-1 rounded-md px-1 text-sm font-semibold text-ink hover:underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                <span aria-hidden="true">←</span>
                {text.back}
              </button>
            )}
            <p className="text-sm font-semibold text-muted-foreground">
              {fill(text.step, { n: String(index + 1), total: String(FLOW.length) })}
            </p>
          </div>
          <div aria-hidden="true" className="flex gap-1.5">
            {FLOW.map((name, at) => (
              <span
                key={name}
                className={cn(
                  'h-1.5 flex-1 rounded-full transition-colors duration-500 motion-reduce:transition-none',
                  at <= index ? 'bg-green' : 'bg-line',
                )}
              />
            ))}
          </div>
        </div>

        <div
          key={step}
          className="grid gap-4 pt-4 pb-4 motion-safe:animate-fade-in sm:gap-5 sm:pt-6 sm:pb-7 [@media(min-width:1024px)_and_(max-height:700px)]:gap-3 [@media(min-width:1024px)_and_(max-height:700px)]:pt-3 [@media(min-width:1024px)_and_(max-height:700px)]:pb-3"
        >
          {/* A save behind an earlier Continue that failed: said on whichever screen is showing. */}
          <SaveFailed shown={saveFailed} onRetry={retry} />
          {step === 'look' && (
            <LookStep
              titleRef={title}
              profile={profile}
              answers={answers}
              savedRoles={savedRoles?.map((role) => role.title) ?? []}
              onChange={update}
              country={country}
              onCountry={(chosen) => {
                // Another country's cities: the one picked no longer applies.
                if (chosen !== country) update({ city: undefined });
                setCountry(chosen);
              }}
              saving={saving}
              onDone={(snapshot) => void finish(snapshot)}
            />
          )}
          {step === 'resume' && (
            <>
              <Heading titleRef={title} title={text.resume.title} line={text.resume.line} />
              <StepResume
                intro={false}
                required
                onDone={() => {
                  if (answers.agreedAt === undefined) {
                    setTermsFirstMissing(true);
                    document.getElementById('get-started-terms-first')?.focus();
                    return;
                  }
                  next();
                }}
                onBack={back}
                onMood={setMood}
                beforeFooter={
                  <div className="grid gap-1.5">
                    {/* #473: what the résumé fills in, said before it is sent. */}
                    <p className="m-0 text-xs text-muted-foreground">{text.resume.reads}</p>
                    <TermsTick
                      id="get-started-terms-first"
                      agreed={answers.agreedAt !== undefined}
                      missing={termsFirstMissing}
                      onChange={(on) => {
                        update({ agreedAt: on ? new Date().toISOString() : undefined });
                        setTermsFirstMissing(false);
                      }}
                    />
                    {termsFirstMissing && (
                      <span role="alert" className="ps-8 text-sm font-semibold text-danger-ink">
                        {copy.getStarted.account.termsNeeded}
                      </span>
                    )}
                  </div>
                }
              />
            </>
          )}
        </div>
      </div>

      {/* Beside the card from laptops up: the deputy, saying why he asks. */}
      <div aria-hidden="true" className="hidden flex-col items-center gap-2 lg:flex">
        {/* A fixed-height slot above him, so a longer line never moves the panda. */}
        <div className="flex h-[8.5rem] items-end">
          <p
            key={speech}
            className="relative w-[18rem] rounded-3xl border border-line-soft bg-white px-5 py-4 text-start font-display text-base leading-snug text-balance text-ink shadow-panel motion-safe:animate-fade-in"
          >
            {speech}
            <span className="absolute -bottom-2 left-1/2 size-4 -translate-x-1/2 rotate-45 border-r border-b border-line-soft bg-white" />
          </p>
        </div>
        {/* Smaller on short screens, so the page never scrolls (a laptop window). */}
        <div ref={deputy} className="w-[min(100%,20rem,calc(100dvh-26rem))]">
          <Panda
            pose={pose}
            alive
            className="w-full -scale-x-100"
            // The pointer when there is one; else at the card (+x is the screen's left) while
            // the person picks, and straight ahead otherwise.
            look={gaze ?? (watching ? [12, 2] : [0, 0])}
          />
        </div>
      </div>
      <StepHelp step={step} open={helping} onOpenChange={setHelping} />
    </section>
  );
}

/**
 * #473: the set-up's second and last screen, "Here's what I'll look for": the job titles, the
 * level, country and city, where to work and the right to work there, and the name only while the
 * profile has none. One card that fits a laptop screen, its Start pinned to the bottom.
 */
function LookStep({
  titleRef,
  profile,
  answers,
  savedRoles,
  onChange,
  country,
  onCountry,
  saving,
  onDone,
}: {
  titleRef: Ref<HTMLHeadingElement>;
  profile: Profile;
  answers: GetStartedAnswers;
  /** The job titles already saved (a set-up opened again). */
  savedRoles: string[];
  onChange: (change: Partial<GetStartedAnswers>) => void;
  country: Country;
  onCountry: (country: Country) => void;
  saving: boolean;
  onDone: (snapshot: GetStartedAnswers) => void;
}) {
  const asked = copy.getStarted;
  const text = asked.look;
  const errors = copy.setUp.errors;
  const named = typeof profile.firstName === 'string' && profile.firstName !== '';
  const firstName = answers.firstName ?? (named ? String(profile.firstName) : '');
  const lastName =
    answers.lastName ?? (typeof profile.lastName === 'string' ? profile.lastName : '');
  const titles = answers.roles ?? savedRoles;
  const [typed, setTyped] = useState('');
  const [problems, setProblems] = useState<{
    firstName?: string | undefined;
    lastName?: string | undefined;
    titles?: string | undefined;
  }>({});
  const nameProblem = (value: string, key: 'firstName' | 'lastName') => {
    const name = value.trim();
    if (!name) return key === 'firstName' ? errors.firstNameMissing : errors.lastNameMissing;
    return profileInput.shape[key].safeParse(name).success
      ? undefined
      : key === 'firstName'
        ? errors.firstNameInvalid
        : errors.lastNameInvalid;
  };
  const add = () => {
    const title = typed.trim().replace(/\s+/g, ' ');
    if (!title) return;
    setTyped('');
    if (titles.some((kept) => kept.toLowerCase() === title.toLowerCase())) return;
    if (titles.length >= MAX_ROLES) return;
    onChange({ roles: [...titles, title] });
    setProblems((now) => ({ ...now, titles: undefined }));
  };
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const found = {
      firstName: nameProblem(firstName, 'firstName'),
      lastName: nameProblem(lastName, 'lastName'),
      titles: titles.length === 0 ? text.titlesNeeded : undefined,
    };
    setProblems(found);
    const first = found.firstName
      ? 'firstName'
      : found.lastName
        ? 'lastName'
        : found.titles
          ? 'jobTitle'
          : undefined;
    if (first) {
      event.currentTarget.querySelector<HTMLInputElement>(`[name="${first}"]`)?.focus();
      return;
    }
    onDone({
      ...answers,
      firstName: firstName.trim(),
      lastName: lastName.trim(),
      roles: titles,
    });
  };
  return (
    <>
      <Heading titleRef={titleRef} title={text.title} line={text.line} />
      <form
        noValidate
        onSubmit={submit}
        aria-labelledby="get-started-title"
        className="grid gap-4 [@media(max-height:780px)]:gap-3"
      >
        {/* The name only while the profile has none (the résumé will give it). */}
        {!named && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field
              name="firstName"
              label={asked.name.firstName}
              autoComplete="given-name"
              value={firstName}
              error={problems.firstName ?? null}
              onChange={(event) => {
                onChange({ firstName: event.target.value });
                setProblems((now) => ({ ...now, firstName: undefined }));
              }}
            />
            <Field
              name="lastName"
              label={asked.name.lastName}
              autoComplete="family-name"
              value={lastName}
              error={problems.lastName ?? null}
              onChange={(event) => {
                onChange({ lastName: event.target.value });
                setProblems((now) => ({ ...now, lastName: undefined }));
              }}
            />
          </div>
        )}
        <div className="grid gap-2">
          <Field
            name="jobTitle"
            label={fill(text.titles, { max: String(MAX_ROLES) })}
            placeholder={text.titlesPlaceholder}
            value={typed}
            error={problems.titles ?? null}
            onChange={(event) => setTyped(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                add();
              }
            }}
            action={
              <Button type="button" variant="outline" onClick={add}>
                {text.add}
              </Button>
            }
          />
          {titles.length > 0 && (
            <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
              {titles.map((title) => (
                <li
                  key={title}
                  className="inline-flex items-center gap-1 rounded-full bg-green-soft py-1 ps-3 pe-1 text-sm font-semibold text-green-ink"
                >
                  {title}
                  <button
                    type="button"
                    aria-label={fill(text.remove, { title })}
                    onClick={() => onChange({ roles: titles.filter((kept) => kept !== title) })}
                    className="grid size-7 place-items-center rounded-full hover:bg-white/60 focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    <span aria-hidden="true">×</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="grid gap-3 sm:grid-cols-[minmax(0,0.8fr)_minmax(0,0.9fr)_minmax(0,1.3fr)]">
          <SelectField
            name="level"
            label={text.level}
            value={answers.levels[0] ?? ''}
            onChange={(event) =>
              onChange({
                levels: event.target.value ? [event.target.value as (typeof LEVELS)[number]] : [],
              })
            }
            options={[
              { value: '', label: text.anyLevel },
              ...LEVELS.map((level) => ({ value: level, label: asked.level.options[level] })),
            ]}
          />
          <SelectField
            name="country"
            label={text.country}
            value={country}
            onChange={(event) => {
              const chosen = knownCountry(event.target.value);
              if (chosen) onCountry(chosen);
            }}
            options={COUNTRIES.map((code) => ({ value: code, label: asked.name.countries[code] }))}
          />
          <CityPicker
            country={country}
            value={answers.city ?? ''}
            onChange={(city) => onChange({ city: city || undefined })}
          />
        </div>
        <Group label={text.setup}>
          <Options
            values={SETUPS}
            labels={asked.work.setup}
            chosen={answers.setups}
            onToggle={(value) => onChange({ setups: toggled(answers.setups, value) })}
          />
        </Group>
        <SelectField
          name="right"
          label={fill(asked.rights.title, { country: asked.rights.countriesIn[country] })}
          value={answers.right ?? ''}
          onChange={(event) =>
            onChange({
              right: RIGHTS.find((right) => right === event.target.value),
            })
          }
          options={[
            { value: '', label: text.choose },
            ...RIGHTS.map((right) => ({
              value: right,
              label: asked.rights.options[country][right],
            })),
          ]}
        />
        <div className={FLOW_FOOTER}>
          <Button type="submit" className={FLOW_NEXT} pending={saving}>
            {text.submit}
          </Button>
        </div>
      </form>
    </>
  );
}

/** #473: a screen's Help, its questions' together where it holds several. */
function helpFor(step: FlowStep) {
  const steps = copy.getStarted.help.steps;
  switch (step) {
    case 'look':
      return [...steps.roles, ...steps.level, ...steps.place, ...steps.work, ...steps.right];
    default:
      return steps[step];
  }
}

/** Trial: the footer's Help during the set-up: what the question on screen is for. */
function StepHelp({
  step,
  open,
  onOpenChange,
}: {
  step: FlowStep;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const text = copy.getStarted.help;
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="grid content-start gap-5 px-[18px] pt-[60px] pb-8 md:px-10 md:pt-16 md:pb-10">
        <SheetTitle className="m-0 font-display text-[clamp(1.75rem,7vw,2.25rem)] leading-none font-medium tracking-[-0.04em] text-balance">
          {text.title}
        </SheetTitle>
        <SheetDescription className="sr-only">{text.title}</SheetDescription>
        <dl className="m-0 grid gap-4">
          {helpFor(step).map((item) => (
            <div key={item.q} className="grid gap-1">
              <dt className="text-[0.9375rem] font-[650] text-ink">{item.q}</dt>
              <dd className="m-0 text-[0.9375rem] leading-normal text-muted-foreground">
                {item.a}
              </dd>
            </div>
          ))}
        </dl>
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {text.close}
          </Button>
          <a
            href={HELP_PATH}
            target="_blank"
            rel="noopener"
            className="rounded-sm text-sm font-[650] text-ink underline underline-offset-4"
          >
            {text.more}
            <span className="sr-only"> {copy.footer.newTabHint}</span>
          </a>
        </div>
      </SheetContent>
    </Sheet>
  );
}

/** A screen's title and line, for the screens whose form is shared with the Profile page. */
function Heading({
  titleRef,
  title,
  line,
}: {
  titleRef: Ref<HTMLHeadingElement>;
  title: string;
  line: string;
}) {
  return (
    <div className="grid gap-2">
      <h1
        ref={titleRef}
        id="get-started-title"
        tabIndex={-1}
        className="font-display outline-none text-[clamp(1.375rem,4vw,1.75rem)] leading-[1.1] tracking-[-0.03em] text-balance text-ink"
      >
        {title}
      </h1>
      <p className="text-sm text-pretty text-muted-foreground">{line}</p>
    </div>
  );
}

function toggled<T>(list: T[], value: T): T[] {
  return list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
}

function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <fieldset className="grid gap-3 [@media(max-height:780px)]:gap-2">
      <legend className="mb-3 [@media(max-height:780px)]:mb-2 text-sm font-semibold text-ink">
        {label}
      </legend>
      {children}
    </fieldset>
  );
}

/** Options to tap: each a toggle button, pressed when chosen. */
function Options<T extends string>({
  values,
  labels,
  chosen,
  onToggle,
}: {
  values: readonly T[];
  labels: Record<T, string>;
  chosen: readonly T[];
  onToggle: (value: T) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2.5">
      {values.map((value) => (
        <Chip key={value} pressed={chosen.includes(value)} onClick={() => onToggle(value)}>
          {labels[value]}
        </Chip>
      ))}
    </div>
  );
}

function Chip({
  pressed,
  onClick,
  children,
}: {
  pressed: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={cn(
        'inline-flex min-h-11 max-sm:min-h-9 max-sm:px-3 max-sm:text-sm [@media(max-height:780px)]:min-h-10 items-center gap-2 rounded-full border px-4 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring motion-reduce:transition-none',
        pressed
          ? 'border-green-ink bg-green-soft text-ink'
          : 'border-line-strong bg-white text-ink hover:bg-paper-deep',
      )}
    >
      {pressed && (
        <svg aria-hidden="true" viewBox="0 0 16 16" className="size-4 text-green-ink">
          <path
            d="M3.5 8.5l3 3 6-7"
            className="stroke-current"
            strokeWidth="2"
            fill="none"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )}
      {children}
    </button>
  );
}

/** The terms and privacy tick (#473: on the résumé screen too, with the AI reading in its words). */
function TermsTick({
  id,
  agreed,
  missing,
  onChange,
  after = '.',
}: {
  id: string;
  agreed: boolean;
  missing: boolean;
  onChange: (on: boolean) => void;
  after?: string;
}) {
  const text = copy.getStarted.account;
  const link = 'font-semibold text-ink underline underline-offset-2 hover:text-green-ink';
  return (
    <Tick id={id} checked={agreed} invalid={missing} onChange={onChange}>
      {text.termsBefore}
      <a href={TERMS_PATH} target="_blank" rel="noopener" className={link}>
        {text.terms}
      </a>{' '}
      {text.termsAnd}{' '}
      <a href={PRIVACY_PATH} target="_blank" rel="noopener" className={link}>
        {text.privacy}
      </a>
      {after}
    </Tick>
  );
}

/** A tick box with its words beside it: the box is 20px, the whole row is the label. */
function Tick({
  id,
  checked,
  invalid = false,
  onChange,
  children,
}: {
  id: string;
  checked: boolean;
  invalid?: boolean;
  onChange: (on: boolean) => void;
  children: ReactNode;
}) {
  return (
    <label
      htmlFor={id}
      className="flex cursor-pointer items-start gap-3 text-xs leading-snug text-muted-foreground"
    >
      <input
        id={id}
        type="checkbox"
        checked={checked}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? `${id}-error` : undefined}
        onChange={(event) => onChange(event.target.checked)}
        className="peer sr-only"
      />
      <span
        aria-hidden="true"
        className={cn(
          'mt-px grid size-5 shrink-0 place-items-center rounded-md border-2 transition-colors peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring motion-reduce:transition-none',
          checked ? 'border-green-ink bg-green-ink text-white' : 'border-line-strong bg-white',
          invalid && !checked && 'border-danger-ink',
        )}
      >
        {checked && (
          <svg aria-hidden="true" viewBox="0 0 16 16" className="size-3.5">
            <path
              d="M3.5 8.5l3 3 6-7"
              className="stroke-current"
              strokeWidth="2.5"
              fill="none"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        )}
      </span>
      <span>{children}</span>
    </label>
  );
}

/**
 * #408: the city, picked from the country's tech hubs or typed. A combobox: typing filters the
 * list by the start of any word of a name or its other names ("ben" and "bang" both find
 * Bengaluru); arrows move, Enter picks, Escape closes the list (not the page). Until a country
 * is chosen it waits, saying why.
 */
function CityPicker({
  country,
  value,
  onChange,
}: {
  country: Country;
  value: string;
  onChange: (city: string) => void;
}) {
  const text = copy.getStarted.place;
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const hubs: readonly { name: string; also?: readonly string[] }[] = text.hubs[country];
  const query = value.trim().toLowerCase();
  const matches = hubs.filter(
    (hub) =>
      !query ||
      [hub.name, ...(hub.also ?? [])].some((name) => {
        const lower = name.toLowerCase();
        return lower.startsWith(query) || lower.split(/[\s,()-]+/).some((w) => w.startsWith(query));
      }),
  );
  const shown = open && matches.length > 0;
  const pick = (name: string) => {
    onChange(name);
    setOpen(false);
  };
  return (
    <div className="grid gap-2">
      <label htmlFor="get-started-city" className="text-sm font-semibold text-ink">
        {text.cityLabel}
      </label>
      <div className="relative">
        <input
          id="get-started-city"
          type="text"
          role="combobox"
          autoComplete="off"
          aria-autocomplete="list"
          aria-expanded={shown}
          aria-controls="get-started-city-list"
          aria-activedescendant={shown ? `get-started-city-${active}` : undefined}
          value={value}
          maxLength={100}
          placeholder={text.cityHint[country]}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onChange={(event) => {
            onChange(event.target.value);
            setActive(0);
            setOpen(true);
          }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              setOpen(true);
              setActive((n) => Math.min(n + 1, matches.length - 1));
            } else if (event.key === 'ArrowUp') {
              event.preventDefault();
              setActive((n) => Math.max(n - 1, 0));
            } else if (event.key === 'Enter' && shown) {
              event.preventDefault();
              const hub = matches[active];
              if (hub) pick(hub.name);
            } else if (event.key === 'Escape' && shown) {
              // Closes the list only: the page's own Escape would close the whole page.
              event.nativeEvent.stopImmediatePropagation();
              event.stopPropagation();
              setOpen(false);
            }
          }}
          className="min-h-11 w-full rounded-xl border border-line-strong bg-white ps-4 pe-10 text-base text-ink placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:bg-paper-deep/60 [@media(max-height:780px)]:min-h-10"
        />
        <svg
          aria-hidden="true"
          viewBox="0 0 16 16"
          className="pointer-events-none absolute top-1/2 right-4 size-4 -translate-y-1/2 text-muted-foreground"
        >
          <path
            d="M4 6l4 4 4-4"
            className="fill-none stroke-current"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        <div
          id="get-started-city-list"
          role="listbox"
          aria-label={text.cityLabel}
          hidden={!shown}
          className="absolute inset-x-0 top-full z-10 mt-1.5 max-h-56 overflow-y-auto overscroll-contain rounded-xl border border-line-soft bg-white p-1.5 shadow-panel [@media(max-height:780px)]:max-h-40"
        >
          {matches.map((hub, index) => (
            <div
              key={hub.name}
              tabIndex={-1}
              id={`get-started-city-${index}`}
              role="option"
              aria-selected={index === active}
              // Before the input's blur closes the list.
              onMouseDown={(event) => {
                event.preventDefault();
                pick(hub.name);
              }}
              onMouseEnter={() => setActive(index)}
              className={cn(
                'flex cursor-pointer items-baseline justify-between gap-3 rounded-lg px-3 py-2 text-[0.9375rem] text-ink',
                index === active && 'bg-green-soft',
              )}
            >
              <span className="font-semibold">{hub.name}</span>
              {hub.also && (
                <span
                  className={cn('text-xs', index === active ? 'text-ink' : 'text-muted-foreground')}
                >
                  {hub.also.join(', ')}
                </span>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** #408: a save that failed, said where the buttons are; Continue tries again. */
function SaveFailed({ shown, onRetry }: { shown: boolean; onRetry: () => void }) {
  return (
    <p role="alert" className={cn('text-sm font-semibold text-danger-ink', !shown && 'sr-only')}>
      {shown && (
        <>
          {copy.getStarted.saveFailed}{' '}
          <button
            type="button"
            onClick={onRetry}
            className="underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {copy.getStarted.tryAgain}
          </button>
          {' · '}
          <ReportProblem asLink />
        </>
      )}
    </p>
  );
}

type Saved = Record<string, unknown> & { version: number };

/**
 * #408: saves one screen's answers where they belong, through the APIs the app already has:
 * the search status and the terms to the profile (`PUT /me/profile`), the level, how to work and
 * the pay to the search preferences job matching reads (`PUT /me/preferences/search`), and the
 * right to work to the applicant answers (`PUT /me/applicant`). Each reads the saved item fresh,
 * changes only its own fields, and saves it whole at that version; a conflict (saved elsewhere
 * meanwhile) is read and tried once more.
 */
function useSaveAnswers() {
  const api = useApi();
  const queries = useQueryClient();
  const put = async (
    path: '/me/profile' | '/me/preferences/search' | '/me/applicant',
    key: readonly string[],
    keys: readonly string[],
    change: (body: Record<string, unknown>) => void,
  ) => {
    for (let attempt = 0; ; attempt += 1) {
      const current = await queries.fetchQuery({
        queryKey: key,
        queryFn: () => api.request<Saved>('GET', path),
        staleTime: 0,
      });
      const body: Record<string, unknown> = Object.fromEntries(
        Object.entries(structuredClone(current)).filter(([name]) => keys.includes(name)),
      );
      change(body);
      body.version = current.version;
      try {
        queries.setQueryData(key, await api.request<Saved>('PUT', path, body));
        return;
      } catch (error) {
        if (attempt > 0 || !(error instanceof ApiError) || error.kind !== 'conflict') throw error;
      }
    }
  };
  const profileKeys = profileInput.keyof().options;
  const searchKeys = searchInput.keyof().options;
  const applicantKeys = applicantInput.keyof().options;
  return async (step: AnswerStep, answers: GetStartedAnswers, country: Country) => {
    switch (step) {
      case 'name':
        return put('/me/profile', ['profile'], profileKeys, (body) => {
          if (answers.firstName) body.firstName = answers.firstName;
          if (answers.lastName) body.lastName = answers.lastName;
          const place = { ...((body.location ?? {}) as Record<string, unknown>) };
          // #473: the city is on this screen too; none picked keeps none.
          delete place.city;
          body.location = { ...place, country, ...(answers.city ? { city: answers.city } : {}) };
        });
      case 'roles': {
        if (!answers.roles) return;
        await queries.cancelQueries({ queryKey: ['roles'] });
        let current = await queries.fetchQuery({ ...rolesQuery(api), staleTime: 0 });
        const changes = plan(current, answers.roles);
        // Removed first, so the new ones fit under the limit.
        for (const role of changes.remove) {
          try {
            await api.request('DELETE', `/me/roles/${encodeURIComponent(role.roleId)}`);
          } catch (error) {
            // Already gone is what was wanted.
            if (!(error instanceof ApiError && error.kind === 'not-found')) throw error;
          }
          current = current.filter((kept) => kept.roleId !== role.roleId);
          queries.setQueryData(['roles'], current);
        }
        for (const title of changes.add) {
          const role = await api.request<Role>('POST', '/me/roles', { title });
          current = [...current, role];
          queries.setQueryData(['roles'], current);
        }
        return;
      }
      case 'level':
        return put('/me/preferences/search', SEARCH_KEY, searchKeys, (body) => {
          body.seniority = answers.levels;
        });
      case 'work':
        return put('/me/preferences/search', SEARCH_KEY, searchKeys, (body) => {
          body.workplace = answers.setups;
          body.employmentTypes = answers.types;
        });
      case 'right': {
        if (!answers.right) return;
        const right = answers.right;
        return put('/me/applicant', APPLICANT_KEY, applicantKeys, (body) => {
          const others = (
            (body.workAuthorization as { country: string }[] | undefined) ?? []
          ).filter((entry) => entry.country !== country);
          body.workAuthorization = [...others, { country, ...RIGHT_AUTHORIZATION[right] }];
        });
      }
      case 'terms':
        return put('/me/profile', ['profile'], profileKeys, (body) => {
          body.termsVersion = TERMS_VERSION;
          body.marketingEmails = answers.marketing === true;
        });
      default:
        return;
    }
  };
}
