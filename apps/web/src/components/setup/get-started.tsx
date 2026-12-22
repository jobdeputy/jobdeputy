import { applicantInput } from '@jobdeputy/shared/applicant';
import { MAX_ROLES, profileInput, searchInput } from '@jobdeputy/shared/profile';
import type { StructuredResume } from '@jobdeputy/shared/resume';
import { fill } from '@jobdeputy/shared/text';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, type ReactNode, type Ref, useEffect, useRef, useState } from 'react';
import { Field, SelectField, TextAreaField } from '@/components/auth/fields.tsx';
import { Panda, type PandaPose } from '@/components/deputy/panda.tsx';
import { COUNTRY } from '@/components/profile/profile-form.tsx';
import { type GivenRoles, plan } from '@/components/profile/roles-form.tsx';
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
import {
  type Document,
  documentsQuery,
  startingDocument,
  useDocuments,
} from '@/lib/api/documents.ts';
import { ApiError, useApi } from '@/lib/api/index.ts';
import type { Profile } from '@/lib/api/profile.ts';
import {
  type ResumeSuggestions,
  type SuggestedJob,
  type SuggestedSchool,
  useResumeSuggestions,
} from '@/lib/api/resume-suggestions.ts';
import { type Role, rolesQuery } from '@/lib/api/roles.ts';
import { putResumeContact } from '@/lib/resume-contact.ts';
import { withHistory } from '@/lib/resume-history.ts';
import { SET_UP_HELP_EVENT } from '@/lib/set-up-help.ts';
import { levelsWith, suggestedLevel, suggestedTitles } from '@/lib/suggested-roles.ts';
import { cn } from '@/lib/utils.ts';
import { FLOW_FOOTER, FLOW_NEXT, FLOW_SKIP } from './parts.tsx';
import { type ResumeMood, StepResume } from './step-resume.tsx';
import { StepRoles } from './step-roles.tsx';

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

/** Each country's currency, locale for amounts, and the yearly pay floors offered. */
const PAY: Record<Country, { currency: string; locale: string; floors: number[] }> = {
  US: { currency: 'USD', locale: 'en-US', floors: [50_000, 75_000, 100_000, 150_000] },
  GB: { currency: 'GBP', locale: 'en-GB', floors: [30_000, 45_000, 60_000, 90_000] },
  IN: { currency: 'INR', locale: 'en-IN', floors: [600_000, 1_000_000, 2_000_000, 3_500_000] },
};

export type GetStartedAnswers = {
  /** Trial: the first screen's names and the job titles, saved behind like the other answers. */
  firstName?: string | undefined;
  lastName?: string | undefined;
  roles?: string[] | undefined;
  status?: (typeof STATUSES)[number] | undefined;
  levels: (typeof LEVELS)[number][];
  /** #547: the level is the person's ("Any level" too), so the résumé's never stands in. */
  levelPicked?: boolean | undefined;
  /** #547: `levels` came from the résumé: guessed again if another résumé is given. */
  levelGuessed?: boolean | undefined;
  setups: (typeof SETUPS)[number][];
  types: (typeof TYPES)[number][];
  city?: string | undefined;
  /** #674: the résumé's phone and links, as the review showed them (saved where none is yet). */
  phone?: string | undefined;
  links?: { linkedin?: string; github?: string; portfolio?: string } | undefined;
  right?: (typeof RIGHTS)[number] | undefined;
  /** #473: how soon they can start (days). */
  start?: (typeof STARTS)[number] | undefined;
  /** #473: from the résumé, as checked on the last screen. */
  headline?: string | undefined;
  yearsExperience?: number | undefined;
  skills?: string[] | undefined;
  experience?: SuggestedJob[] | undefined;
  education?: SuggestedSchool[] | undefined;
  /** #479: the résumé whose experience and education were changed (only when they were). */
  historyOf?: string | undefined;
  /** A yearly floor in the country's currency. */
  minPay?: number | undefined;
  /** The final step: job tips by email (optional), and when the terms were agreed. */
  marketing?: boolean | undefined;
  agreedAt?: string | undefined;
};

const EMPTY: GetStartedAnswers = { levels: [], setups: [], types: [] };
const STORE = 'jobdeputy.getStarted';
/** The answers `account` gave in this tab, if any: never another account's (#694). */
function storedAnswers(account: string): GetStartedAnswers | undefined {
  try {
    const stored = JSON.parse(sessionStorage.getItem(STORE) ?? 'null') as {
      account?: string;
      answers?: Partial<GetStartedAnswers>;
    } | null;
    return stored?.account === account ? { ...EMPTY, ...stored.answers } : undefined;
  } catch {
    return undefined;
  }
}

/** Forgets the answers: once they are saved to the profile, and when the person signs out. */
export function forgetAnswers() {
  try {
    sessionStorage.removeItem(STORE);
  } catch {
    // Storage blocked: nothing was kept.
  }
}

function keepAnswers(account: string, answers: GetStartedAnswers) {
  try {
    sessionStorage.setItem(STORE, JSON.stringify({ account, answers }));
  } catch {
    // Storage blocked: the person signs up all the same and sets these in the set-up.
  }
}

/** The set-up's screens, in order (#408). */
const FLOW = [
  // #473: six screens, the résumé first. Then how actively they look, the
  // kind of roles (level by experience, then titles), the right to work, when they can start,
  // and last the name with the terms: a profile save needs the name, so the profile's answers
  // (the search status, the terms) are saved with it.
  'resume',
  'status',
  'roles',
  'right',
  'start',
  'profile',
] as const;
type FlowStep = (typeof FLOW)[number];
/** What a save writes: a screen's own, or (#473) the name and level saved from another screen. */
type AnswerStep = FlowStep | 'name' | 'level' | 'work' | 'place' | 'terms' | 'history';

/** #473: how soon they can start, in days (`noticePeriodDays` in the applicant answers). */
const STARTS = ['0', '15', '30', '60'] as const;

/** The deputy's pose beside each screen. */
const POSES: Record<FlowStep, PandaPose> = {
  resume: 'apply',
  status: 'setup',
  roles: 'search',
  right: 'setup',
  start: 'pending',
  profile: 'magic',
};

/** A country the set-up knows (its cities, pay and visas), or undefined. */
function knownCountry(value: unknown): Country | undefined {
  return COUNTRIES.find((country) => country === value);
}

/**
 * #408: the country picked first on the name screen: the profile's when it has one, else a guess
 * from the browser (its language's region, then its time zone), else the US.
 */
/** #417: a phone number's country code: +1 the US, +44 the UK, +91 India (00 for +). */
export function phoneCountry(phone: string | undefined): Country | undefined {
  const digits = phone?.replace(/[\s().-]/g, '').replace(/^00/, '+');
  if (digits?.startsWith('+1')) return 'US';
  if (digits?.startsWith('+44')) return 'GB';
  if (digits?.startsWith('+91')) return 'IN';
  return undefined;
}

/**
 * #417: the one country the set-up asks about: where the person lives. Their saved location
 * first, then the résumé's location, then its phone number's country code, then the browser.
 */
export function homeCountry(
  profile: Profile,
  resume?: { country?: string; phone?: string },
): Country {
  const saved = knownCountry((profile.location as { country?: unknown } | undefined)?.country);
  return (
    saved ?? knownCountry(resume?.country) ?? phoneCountry(resume?.phone) ?? firstCountry(profile)
  );
}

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
 * #408: a new account's set-up, right after creating it on managed login, one screen at a time in
 * one card beside the deputy: the name (saved, and from then on the deputy uses it), where the
 * search is, the job titles (saved), the level, how to work, the city in the account's country
 * (saved) and the pay, the right to work there, the résumé (uploaded and checked), then the terms.
 * `onDone` opens the app.
 */
export function GetStarted({
  profile,
  account,
  onDone,
}: {
  profile: Profile;
  /** Whose set-up it is (their sign-in email): the answers kept in this tab are theirs alone. */
  account: string;
  onDone: () => void;
}) {
  // While the set-up is on screen, the page doesn't bounce or pull to refresh (base.css).
  useEffect(() => {
    document.documentElement.dataset.settingUp = '';
    return () => {
      delete document.documentElement.dataset.settingUp;
    };
  }, []);
  const text = copy.getStarted;
  const [index, setIndex] = useState(0);
  const step: FlowStep = FLOW[index] ?? 'resume';
  const [answers, setAnswers] = useState<GetStartedAnswers>(() => storedAnswers(account) ?? EMPTY);
  const keep = (now: GetStartedAnswers) => keepAnswers(account, now);
  // Read now what later screens show (the saved job titles and résumés), and keep them while the
  // set-up is open: their screens open with them in place, so nothing moves under a click as they
  // arrive (#439: the résumé's Skip for now dropped 122 px a moment after the screen opened).
  const api = useApi();
  useQuery(rolesQuery(api));
  useDocuments();
  const [mood, setMood] = useState<ResumeMood>('idle');
  const [termsMissing, setTermsMissing] = useState(false);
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
  const queries = useQueryClient();
  const resumeGiven = useRef<string | undefined>(undefined);
  const [anyLevelSeen, setAnyLevelSeen] = useState(false);
  const next = () => {
    keep(answers);
    if (index === 0) {
      // #547: with another résumé, what the one before it said is dropped, and its level may show.
      const list = queries.getQueryData<Document[]>(documentsQuery(api).queryKey) ?? [];
      const given = startingDocument(list)?.documentId;
      if (given !== resumeGiven.current) {
        resumeGiven.current = given;
        setAnyLevelSeen(false);
        void queries.resetQueries({ queryKey: ['resume-suggestions'] });
      }
    }
    setIndex((current) => Math.min(current + 1, FLOW.length - 1));
  };
  // Each screen's answers are saved when the person presses Continue (Skip saves nothing): to the
  // profile, the search preferences job matching reads, or the applicant answers. Continue moves
  // on at once and the save runs behind, one after another in order (each reads the saved item
  // fresh); a save that fails is said on the screen then showing, with Try again. The last screen
  // waits for them all before the app opens.
  const save = useSaveAnswers();
  const queue = useRef<Promise<void>>(Promise.resolve());
  // Every step whose newest save failed (#694: one Continue starts two,
  // and Try again saves them all). `failures` is the same, read by `finish` without a render.
  const [failed, setFailed] = useState<{ step: AnswerStep; answers: GetStartedAnswers }[]>([]);
  const failures = useRef(failed);
  const setFailures = (now: typeof failed) => {
    failures.current = now;
    setFailed(now);
  };
  // #694: the job titles given, until their save has ended well: the roles screen opens with them.
  // Never from the kept answers, which can be older than what is saved.
  const [unsavedRoles, setUnsavedRoles] = useState<GivenRoles | undefined>(undefined);
  // Each step's newest save. An older one that fails is not tried again: it would be saved over it.
  const newest = useRef<Partial<Record<AnswerStep, number>>>({});
  const saveBehind = (step: AnswerStep, snapshot: GetStartedAnswers) => {
    const turn = (newest.current[step] ?? 0) + 1;
    newest.current[step] = turn;
    if (failures.current.some((one) => one.step === step)) {
      setFailures(failures.current.filter((one) => one.step !== step));
    }
    queue.current = queue.current.then(() =>
      save(step, snapshot, country).then(
        () => {
          if (step === 'roles') {
            setUnsavedRoles((now) => (now?.titles === snapshot.roles ? undefined : now));
          }
        },
        () => {
          if (newest.current[step] === turn) {
            setFailures([...failures.current, { step, answers: snapshot }]);
          }
        },
      ),
    );
  };
  const retry = () => {
    const again = failures.current;
    setFailures([]);
    for (const one of again) saveBehind(one.step, one.answers);
  };
  const [saving, setSaving] = useState(false);
  const finish = async (snapshot: GetStartedAnswers) => {
    setSaving(true);
    setAnswers(snapshot);
    // #473: the name first (a profile save needs it), then the profile's other answers.
    saveBehind('name', snapshot);
    saveBehind('profile', snapshot);
    saveBehind('history', snapshot);
    saveBehind('status', snapshot);
    saveBehind('terms', snapshot);
    await queue.current;
    setSaving(false);
    if (failures.current.length > 0) return;
    forgetAnswers();
    onDone();
  };
  const saveFailed = failed.length > 0;
  const [helping, setHelping] = useState(false);
  useEffect(() => {
    const open = () => setHelping(true);
    window.addEventListener(SET_UP_HELP_EVENT, open);
    return () => window.removeEventListener(SET_UP_HELP_EVENT, open);
  }, []);
  const back = () => setIndex((current) => Math.max(current - 1, 0));
  // #417: the résumé is read while the questions are answered: its location or phone number
  // names the country by the right-to-work screen.
  const read = useResumeSuggestions({ enabled: index > 0 });
  const country = homeCountry(profile, read.data?.profile);
  // #547: until a level is picked, the roles screen shows the résumé's; Continue saves what it shows.
  const picked =
    anyLevelSeen || answers.levelPicked || (answers.levels.length > 0 && !answers.levelGuessed);
  const guess = picked ? undefined : suggestedLevel(read.data);
  const levels = guess ? [guess] : answers.levelGuessed ? [] : answers.levels;
  // "Any level" shown as they start on the titles stays: one read later never replaces it unseen.
  const settleLevel = () => {
    if (!picked && !guess) setAnyLevelSeen(true);
  };
  const said = (line: string) => fill(line, { name: firstName });
  const speech =
    step === 'resume' && mood === 'working'
      ? text.deputy.resumeWorking
      : step === 'resume' && mood === 'ready'
        ? said(text.deputy.resumeReady)
        : said(text.deputy[step]);
  const pose: PandaPose = step === 'resume' && mood === 'working' ? 'pending' : POSES[step];
  const footer = (
    <>
      <Footer
        onBack={index > 0 ? back : undefined}
        onSkip={next}
        onNext={() => {
          // #473: the search status is a profile answer: saved at the end, with the name.
          if (step !== 'status') saveBehind(step, answers);
          next();
        }}
        nextLabel={text.next}
      />
    </>
  );

  return (
    <section
      aria-labelledby="get-started-title"
      className="grid gap-3 lg:grid-cols-[minmax(0,40rem)_minmax(0,1fr)] lg:items-start lg:gap-16"
    >
      {/* On phones and tablets the deputy sits small beside his words, above the card. */}
      <div
        aria-hidden="true"
        className="flex items-center gap-3 lg:hidden [@media(max-height:780px)]:hidden"
      >
        <Panda pose={pose} className="w-14 shrink-0 -scale-x-100 sm:w-[84px]" />
        <p className="relative rounded-2xl border border-line-soft bg-white px-3.5 py-2 font-display text-base leading-snug text-pretty text-ink shadow-panel sm:px-4 sm:py-3 sm:text-lg">
          {speech}
        </p>
      </div>

      <div className="flex flex-col">
        <div className="grid gap-2 pt-3 sm:pt-7">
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
          className="grid gap-4 pt-4 pb-4 motion-safe:animate-fade-in sm:gap-5 sm:pt-6 sm:pb-7 [@media(min-width:1024px)_and_(max-height:780px)]:gap-3 [@media(min-width:1024px)_and_(max-height:780px)]:pt-3 [@media(min-width:1024px)_and_(max-height:780px)]:pb-3"
        >
          {/* A save behind an earlier Continue that failed: said on whichever screen is showing. */}
          <SaveFailed shown={saveFailed} onRetry={retry} />
          {step === 'status' && (
            <>
              <Question
                titleRef={title}
                title={text.status.title}
                line={text.status.line}
                hint={text.pickOne}
              >
                <Options
                  values={STATUSES}
                  labels={text.status.options}
                  chosen={answers.status ? [answers.status] : []}
                  onToggle={(value) =>
                    update({ status: answers.status === value ? undefined : value })
                  }
                />
                {/* #546: no daily-matches email tick until that email exists. */}
                <Tick
                  id="get-started-news"
                  checked={answers.marketing === true}
                  onChange={(on) => update({ marketing: on })}
                >
                  {text.account.news}
                </Tick>
              </Question>
              {footer}
            </>
          )}
          {step === 'roles' && (
            <>
              <Heading
                titleRef={title}
                title={text.kind.title}
                line={fill(text.kind.line, { max: String(MAX_ROLES) })}
              />
              {/* #473: the level by experience, then the job titles, on one screen. */}
              {/* One dropdown, so the job titles below stay on the same screen. */}
              <SelectField
                name="level"
                label={guess ? text.kind.levelRead : text.kind.level}
                value={levels[0] ?? ''}
                onChange={(event) =>
                  update({
                    levelPicked: true,
                    levelGuessed: false,
                    levels: event.target.value
                      ? [event.target.value as (typeof LEVELS)[number]]
                      : [],
                  })
                }
                options={[
                  { value: '', label: text.kind.anyLevel },
                  ...LEVELS.map((level) => ({ value: level, label: text.level.options[level] })),
                ]}
              />
              {/* It may arrive after the screen opened: said, as nothing else moves. */}
              <p role="status" className="sr-only">
                {guess && fill(text.kind.levelSaid, { level: text.level.options[guess] })}
              </p>
              {/* A tap in Safari focuses no checkbox: a change to one counts too. */}
              <div className="contents" onFocusCapture={settleLevel} onChangeCapture={settleLevel}>
                <StepRoles
                  intro={false}
                  labelledBy="get-started-title"
                  suggested={suggestedTitles(read.data)}
                  given={unsavedRoles}
                  onSaved={() => {
                    saveBehind('level', { ...answers, levels });
                    next();
                  }}
                  onChosen={(roles, seen) => {
                    const snapshot = {
                      ...answers,
                      roles,
                      levels: guess ? levelsWith(guess, roles) : levels,
                      levelGuessed: Boolean(guess),
                    };
                    settleLevel();
                    setAnswers(snapshot);
                    setUnsavedRoles({ titles: roles, seen });
                    saveBehind('roles', snapshot);
                    saveBehind('level', snapshot);
                    next();
                  }}
                  onBack={back}
                />
              </div>
            </>
          )}
          {step === 'right' && (
            <>
              <Question
                titleRef={title}
                title={fill(text.rights.title, { country: text.rights.countriesIn[country] })}
                line={text.rights.line}
                hint={text.pickOne}
              >
                {/* #417: no country to pick: the person's own (where they live, or their
                    browser's), named in the title; the options follow it. */}
                <Options
                  values={RIGHTS}
                  labels={text.rights.options[country]}
                  chosen={answers.right ? [answers.right] : []}
                  onToggle={(value) =>
                    update({ right: answers.right === value ? undefined : value })
                  }
                />
              </Question>
              {footer}
            </>
          )}
          {step === 'resume' && (
            <>
              <Heading titleRef={title} title={text.resume.title} line={text.resume.line} />
              {/* #473: required, in every build: no Skip. */}
              <StepResume
                intro={false}
                required
                onDone={() => {
                  // #473: the terms are agreed on this first screen.
                  if (answers.agreedAt === undefined) {
                    setTermsMissing(true);
                    document.getElementById('get-started-terms')?.focus();
                    return;
                  }
                  next();
                }}
                beforeFooter={
                  <TermsTick
                    agreed={answers.agreedAt !== undefined}
                    invalid={termsMissing}
                    onChange={(on) => {
                      update({ agreedAt: on ? new Date().toISOString() : undefined });
                      setTermsMissing(false);
                    }}
                  />
                }
                onBack={back}
                onMood={setMood}
              />
            </>
          )}
          {step === 'start' && (
            <>
              <Question
                titleRef={title}
                title={text.start.title}
                line={text.start.line}
                hint={text.pickOne}
              >
                <Options
                  values={STARTS}
                  labels={text.start.options}
                  chosen={answers.start ? [answers.start] : []}
                  onToggle={(value) =>
                    update({ start: answers.start === value ? undefined : value })
                  }
                />
              </Question>
              {footer}
            </>
          )}
          {step === 'profile' && (
            <LastStep
              titleRef={title}
              profile={profile}
              answers={answers}
              country={country}
              saving={saving}
              onDone={(snapshot) => void finish(snapshot)}
            />
          )}
        </div>
      </div>

      {/* Beside the card from laptops up: the deputy, saying why he asks. */}
      <div
        aria-hidden="true"
        className={cn(
          'hidden flex-col items-center gap-2 lg:flex',
          // #473: the profile check scrolls; the deputy stays in view beside it.
          step === 'profile' &&
            'lg:sticky lg:top-[calc(var(--header-height)+2.5rem)] lg:self-start',
        )}
      >
        {/* A fixed-height slot above him, so a longer line never moves the panda. */}
        <div className="flex h-[8.5rem] items-end">
          <p
            key={speech}
            className="relative w-[18rem] rounded-3xl border border-line-soft bg-white px-5 py-4 text-start font-display text-lg leading-snug text-balance text-ink shadow-panel motion-safe:animate-fade-in"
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
          {text.steps[step].map((item) => (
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
        className="font-display outline-none text-[clamp(1.5rem,5vw,2.25rem)] [@media(min-width:1024px)_and_(max-height:780px)]:text-[1.875rem] leading-[1.1] tracking-[-0.03em] text-balance text-ink"
      >
        {title}
      </h1>
      {/* #473: hidden on a short laptop window (under 700 px), so the screen fits it. */}
      <p className="text-sm text-pretty text-muted-foreground sm:text-base lg:text-lg [@media(min-width:1024px)_and_(max-height:780px)]:text-base [@media(min-width:1024px)_and_(max-height:700px)]:hidden">
        {line}
      </p>
    </div>
  );
}

/** Skip (plain text) and Continue; Continue submits when it is a form's. */
function Footer({
  onBack,
  onSkip,
  onNext,
  nextLabel,
  submit = false,
  pending = false,
}: {
  onBack?: (() => void) | undefined;
  onSkip?: (() => void) | undefined;
  onNext?: () => void;
  nextLabel: string;
  submit?: boolean;
  pending?: boolean;
}) {
  const text = copy.getStarted;
  // Trial: Back is at the top now; `onBack` is kept so the callers stay as they are.
  void onBack;
  return (
    <div className={FLOW_FOOTER}>
      {onSkip && (
        <button type="button" className={FLOW_SKIP} onClick={onSkip} disabled={pending}>
          {text.skip}
        </button>
      )}
      <Button
        type={submit ? 'submit' : 'button'}
        className={FLOW_NEXT}
        {...(submit ? {} : { onClick: onNext })}
        pending={pending}
        pendingLabel={copy.setUp.saving}
      >
        {nextLabel}
      </Button>
    </div>
  );
}

function Question({
  titleRef,
  title,
  line,
  hint,
  children,
}: {
  titleRef: Ref<HTMLHeadingElement>;
  title: string;
  line: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <>
      <div className="grid gap-2">
        <h1
          ref={titleRef}
          id="get-started-title"
          tabIndex={-1}
          className="font-display outline-none text-[clamp(1.5rem,5vw,2.25rem)] [@media(min-width:1024px)_and_(max-height:780px)]:text-[1.875rem] leading-[1.1] tracking-[-0.03em] text-balance text-ink"
        >
          {title}
        </h1>
        <p className="text-sm text-muted-foreground sm:text-base lg:text-lg">
          {line}
          {hint ? ` ${hint}` : ''}
        </p>
      </div>
      {children}
    </>
  );
}

function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <fieldset className="grid gap-3 [@media(max-height:780px)]:gap-2">
      <legend className="mb-3 [@media(max-height:780px)]:mb-2 text-sm font-semibold text-ink lg:text-base">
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
        'inline-flex min-h-11 max-sm:min-h-9 max-sm:px-3 max-sm:text-sm [@media(max-height:780px)]:min-h-10 items-center gap-2 rounded-full border px-4 text-[0.9375rem] lg:min-h-12 lg:px-5 lg:text-base font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring motion-reduce:transition-none',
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

/**
 * #473: the last screen, chosen once when it opens: the profile check when the résumé has been
 * read, else (still reading, nothing read, or no résumé) the screen that starts the search with
 * the level and job titles chosen, and asks only for the name.
 */
function LastStep(props: {
  titleRef: Ref<HTMLHeadingElement>;
  profile: Profile;
  answers: GetStartedAnswers;
  country: Country;
  saving: boolean;
  onDone: (snapshot: GetStartedAnswers) => void;
}) {
  const read = useResumeSuggestions();
  // Decided on the first answer, so the screen never swaps under the person.
  const [chosen, setChosen] = useState<ResumeSuggestions | 'pending' | undefined>(undefined);
  useEffect(() => {
    if (chosen !== undefined) return;
    if (read.data) setChosen(read.data.status === 'ready' ? read.data : 'pending');
    else if (read.isError) setChosen('pending');
  }, [chosen, read.data, read.isError]);
  if (chosen === undefined) {
    return (
      <p role="status" className="m-0 text-sm font-semibold text-muted-foreground">
        {copy.getStarted.profileCheck.reading}
      </p>
    );
  }
  return chosen === 'pending' ? (
    <PendingStep {...props} />
  ) : (
    <ProfileStep {...props} found={chosen} />
  );
}

/**
 * #473: the last screen while the résumé isn't read yet (or can't be): the search starts now with
 * the level and job titles chosen; the profile fills in later and can be edited in Profile. It
 * asks what to call them: a profile needs the name.
 */
function PendingStep({
  titleRef,
  profile,
  answers,
  saving,
  onDone,
}: {
  titleRef: Ref<HTMLHeadingElement>;
  profile: Profile;
  answers: GetStartedAnswers;
  saving: boolean;
  onDone: (snapshot: GetStartedAnswers) => void;
}) {
  const text = copy.getStarted.pending;
  const errors = copy.setUp.errors;
  const own = (key: 'firstName' | 'lastName') =>
    answers[key] ?? (typeof profile[key] === 'string' ? String(profile[key]) : '');
  const [names, setNames] = useState({ firstName: own('firstName'), lastName: own('lastName') });
  const [problems, setProblems] = useState<{
    firstName?: string | undefined;
    lastName?: string | undefined;
  }>({});
  const problem = (key: 'firstName' | 'lastName') => {
    const name = names[key].trim();
    if (!name) return key === 'firstName' ? errors.firstNameMissing : errors.lastNameMissing;
    if (profileInput.shape[key].safeParse(name).success) return undefined;
    return key === 'firstName' ? errors.firstNameInvalid : errors.lastNameInvalid;
  };
  const level = answers.levels[0];
  const titles = answers.roles ?? [];
  return (
    <>
      <Heading titleRef={titleRef} title={text.title} line={text.line} />
      <div className="grid gap-2 rounded-2xl border border-line-soft bg-white/70 p-4">
        <p className="m-0 text-sm font-semibold text-ink">{text.searching}</p>
        <p className="m-0 text-sm text-muted-foreground">
          {[level ? copy.getStarted.level.options[level] : text.anyLevel, ...titles].join(' · ') ||
            text.anyLevel}
        </p>
      </div>
      <form
        noValidate
        aria-labelledby="get-started-title"
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          const wrong = { firstName: problem('firstName'), lastName: problem('lastName') };
          setProblems(wrong);
          if (wrong.firstName || wrong.lastName) {
            event.currentTarget
              .querySelector<HTMLInputElement>(
                wrong.firstName ? 'input[name="firstName"]' : 'input[name="lastName"]',
              )
              ?.focus();
            return;
          }
          onDone({
            ...answers,
            firstName: names.firstName.trim(),
            lastName: names.lastName.trim(),
          });
        }}
      >
        <Group label={text.callYou}>
          <div className="grid gap-4 sm:grid-cols-2">
            {(['firstName', 'lastName'] as const).map((key) => (
              <Field
                key={key}
                name={key}
                label={copy.getStarted.name[key]}
                autoComplete={key === 'firstName' ? 'given-name' : 'family-name'}
                value={names[key]}
                error={problems[key] ?? null}
                onChange={(event) => {
                  const value = event.target.value;
                  setNames((now) => ({ ...now, [key]: value }));
                  setProblems((now) => ({ ...now, [key]: undefined }));
                }}
              />
            ))}
          </div>
        </Group>
        <p className="m-0 text-sm text-muted-foreground">{text.note}</p>
        <Footer submit nextLabel={text.submit} pending={saving} />
      </form>
    </>
  );
}

/** #473: skills offered in the profile check's list (any other can be typed). */
const SKILL_CHOICES = [
  'JavaScript',
  'TypeScript',
  'React',
  'Node.js',
  'Python',
  'Java',
  'Go',
  'C#',
  'SQL',
  'PostgreSQL',
  'AWS',
  'Azure',
  'Google Cloud',
  'Docker',
  'Kubernetes',
  'Terraform',
  'GraphQL',
  'System design',
  'Machine learning',
  'Data analysis',
  'Product management',
  'Project management',
  'Agile',
  'Figma',
  'Communication',
  'Leadership',
];

/** Where a section of the profile check is being changed. */
type Editing = 'you' | 'work' | 'skills' | 'schools' | undefined;

/**
 * #473: the set-up's last screen, "Here's your profile": what the résumé gave, as it will go into
 * the profile (used to search and to fill applications), each part with Edit, and a note that it
 * can be changed any time. It may scroll. While the résumé is still being read, it says so; with
 * nothing read (no résumé, or the reading failed), it asks for the name, which a profile needs.
 */
function ProfileStep({
  titleRef,
  profile,
  answers,
  country,
  saving,
  onDone,
  found,
}: {
  titleRef: Ref<HTMLHeadingElement>;
  profile: Profile;
  answers: GetStartedAnswers;
  country: Country;
  saving: boolean;
  onDone: (snapshot: GetStartedAnswers) => void;
  /** What the résumé gave. */
  found: ResumeSuggestions;
}) {
  const text = copy.getStarted.profileCheck;
  const errors = copy.setUp.errors;
  const reading = false;
  const [jobs, setJobs] = useState<SuggestedJob[]>(
    () => answers.experience ?? found.experience ?? [],
  );
  const [schools, setSchools] = useState<SuggestedSchool[]>(
    () => answers.education ?? found.education ?? [],
  );
  const from = found.profile ?? {};
  const own = (key: 'firstName' | 'lastName') =>
    typeof profile[key] === 'string' ? String(profile[key]) : '';
  const [draft, setDraft] = useState({
    firstName: answers.firstName ?? own('firstName'),
    lastName: answers.lastName ?? own('lastName'),
    headline: answers.headline ?? '',
    years: answers.yearsExperience === undefined ? '' : String(answers.yearsExperience),
    skills: (answers.skills ?? []).join(', '),
  });
  // The résumé's details fill only what is still empty, never over what was typed.
  useEffect(() => {
    if (!found) return;
    setDraft((now) => ({
      firstName: now.firstName || from.firstName || '',
      lastName: now.lastName || from.lastName || '',
      headline: now.headline || from.headline || '',
      years: now.years || (from.yearsExperience === undefined ? '' : String(from.yearsExperience)),
      skills: now.skills || (from.skills ?? []).join(', '),
    }));
  }, [found, from.firstName, from.lastName, from.headline, from.yearsExperience, from.skills]);
  const [editing, setEditing] = useState<Editing>(undefined);
  const [problems, setProblems] = useState<{
    firstName?: string | undefined;
    lastName?: string | undefined;
  }>({});
  const nameProblem = (value: string, key: 'firstName' | 'lastName') => {
    const name = value.trim();
    if (!name) return key === 'firstName' ? errors.firstNameMissing : errors.lastNameMissing;
    if (profileInput.shape[key].safeParse(name).success) return undefined;
    return key === 'firstName' ? errors.firstNameInvalid : errors.lastNameInvalid;
  };
  const named = draft.firstName.trim() !== '' && draft.lastName.trim() !== '';
  // No name to show: the name fields are open from the start.
  const open = (part: Editing) => editing === part || (part === 'you' && !named && !reading);
  const set = (key: keyof typeof draft) => (event: { target: { value: string } }) => {
    const value = event.target.value;
    setDraft((now) => ({ ...now, [key]: value }));
    if (key === 'firstName' || key === 'lastName') {
      setProblems((now) => ({ ...now, [key]: undefined }));
    }
  };
  const skills = draft.skills
    .split(',')
    .map((skill) => skill.trim())
    .filter(Boolean);
  const years = Number.parseInt(draft.years, 10);
  const [typedSkill, setTypedSkill] = useState('');
  const removeSkill = (skill: string) => {
    setDraft((now) => ({ ...now, skills: skills.filter((kept) => kept !== skill).join(', ') }));
  };
  const addSkill = () => {
    const skill = typedSkill.trim();
    setTypedSkill('');
    if (!skill || skills.some((kept) => kept.toLowerCase() === skill.toLowerCase())) return;
    setDraft((now) => ({ ...now, skills: [...skills, skill].join(', ') }));
  };
  // One job open for editing at a time (its index), or none.
  const [editingJob, setEditingJob] = useState<number | undefined>(undefined);
  const historyChanged =
    JSON.stringify(jobs) !== JSON.stringify(found.experience ?? []) ||
    JSON.stringify(schools) !== JSON.stringify(found.education ?? []);
  const changeSchool = (at: number, change: Partial<SuggestedSchool>) =>
    setSchools((now) => now.map((kept, i) => (i === at ? { ...kept, ...change } : kept)));
  const changeJob = (at: number, change: Partial<SuggestedJob>) =>
    setJobs((now) => now.map((kept, i) => (i === at ? { ...kept, ...change } : kept)));
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const wrong = {
      firstName: nameProblem(draft.firstName, 'firstName'),
      lastName: nameProblem(draft.lastName, 'lastName'),
    };
    setProblems(wrong);
    if (wrong.firstName || wrong.lastName) {
      setEditing('you');
      requestAnimationFrame(() =>
        document
          .querySelector<HTMLInputElement>(
            wrong.firstName ? 'input[name="firstName"]' : 'input[name="lastName"]',
          )
          ?.focus(),
      );
      return;
    }
    onDone({
      ...answers,
      firstName: draft.firstName.trim(),
      lastName: draft.lastName.trim(),
      ...(draft.headline.trim() ? { headline: draft.headline.trim() } : {}),
      ...(Number.isFinite(years) ? { yearsExperience: years } : {}),
      ...(skills.length > 0 ? { skills } : {}),
      ...(answers.city === undefined && from.city ? { city: from.city } : {}),
      ...(from.phone ? { phone: from.phone } : {}),
      ...(from.links ? { links: from.links } : {}),
      // #479: saved back to the résumé (its structured copy) only when changed here.
      ...(found.documentId && historyChanged
        ? {
            historyOf: found.documentId,
            experience: jobs.filter((job) => job.title.trim() || job.company.trim()),
            education: schools.filter((school) => school.school.trim()),
          }
        : {}),
    });
  };
  const place = [answers.city ?? from.city, copy.getStarted.name.countries[country]]
    .filter(Boolean)
    .join(', ');
  const editButton = (part: Exclude<Editing, undefined>) => (
    <Button
      type="button"
      variant="outline"
      onClick={() => setEditing(editing === part ? undefined : part)}
    >
      {editing === part ? text.done : text.edit}
    </Button>
  );
  const row = (label: string, value: ReactNode) => (
    <div className="grid gap-0.5 sm:grid-cols-[9rem_minmax(0,1fr)] sm:gap-3">
      <dt className="text-sm font-semibold text-muted-foreground">{label}</dt>
      <dd className="m-0 text-sm text-ink sm:text-base">{value || text.missing}</dd>
    </div>
  );
  const section = (title: string, part: Editing, body: ReactNode) => (
    <section className="grid gap-3 rounded-2xl border border-line-soft bg-white/70 p-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="m-0 text-base font-semibold text-ink">{title}</h2>
        {part && editButton(part)}
      </div>
      {body}
    </section>
  );
  return (
    <>
      <Heading titleRef={titleRef} title={text.title} line={text.line} />
      <p className="m-0 rounded-xl bg-green-soft/60 px-4 py-3 text-sm text-green-ink">
        {text.note}
      </p>
      {reading && (
        <p role="status" className="m-0 text-sm font-semibold text-muted-foreground">
          {text.reading}
        </p>
      )}
      <form noValidate onSubmit={submit} aria-labelledby="get-started-title" className="grid gap-4">
        {section(
          text.you,
          'you',
          open('you') ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field
                name="firstName"
                label={copy.getStarted.name.firstName}
                autoComplete="given-name"
                value={draft.firstName}
                error={problems.firstName ?? null}
                onChange={set('firstName')}
              />
              <Field
                name="lastName"
                label={copy.getStarted.name.lastName}
                autoComplete="family-name"
                value={draft.lastName}
                error={problems.lastName ?? null}
                onChange={set('lastName')}
              />
            </div>
          ) : (
            <dl className="m-0 grid gap-2">
              {row(text.name, `${draft.firstName} ${draft.lastName}`.trim())}
              {row(
                text.email,
                from.email ?? (typeof profile.email === 'string' ? profile.email : ''),
              )}
              {row(text.phone, from.phone)}
              {row(text.location, place)}
            </dl>
          ),
        )}
        {section(
          text.work,
          'work',
          open('work') ? (
            <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_8rem]">
              <Field
                name="headline"
                label={text.headline}
                value={draft.headline}
                onChange={set('headline')}
              />
              <Field
                name="years"
                label={text.years}
                inputMode="numeric"
                value={draft.years}
                onChange={set('years')}
              />
            </div>
          ) : (
            <dl className="m-0 grid gap-2">
              {row(text.headline, draft.headline)}
              {row(text.years, draft.years)}
            </dl>
          ),
        )}
        {section(
          text.skills,
          'skills',
          open('skills') ? (
            <div className="grid gap-3">
              {skills.length > 0 && (
                <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
                  {skills.map((skill) => (
                    <li
                      key={skill}
                      className="inline-flex items-center gap-1 rounded-full bg-blue-soft py-1 ps-3 pe-1 text-sm font-semibold text-ink"
                    >
                      {skill}
                      <button
                        type="button"
                        aria-label={fill(text.removeSkill, { skill })}
                        onClick={() => removeSkill(skill)}
                        className="grid size-7 place-items-center rounded-full hover:bg-white/60 focus-visible:outline-2 focus-visible:outline-ring"
                      >
                        <span aria-hidden="true">×</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {/* Pick from the list, or type one of their own. */}
              <Field
                name="skill"
                label={text.addSkill}
                placeholder={text.skillPlaceholder}
                list="get-started-skills"
                value={typedSkill}
                onChange={(event) => setTypedSkill(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    addSkill();
                  }
                }}
                action={
                  <Button type="button" variant="outline" onClick={addSkill}>
                    {text.add}
                  </Button>
                }
              />
              <datalist id="get-started-skills">
                {SKILL_CHOICES.filter((skill) => !skills.includes(skill)).map((skill) => (
                  <option key={skill} value={skill} />
                ))}
              </datalist>
            </div>
          ) : skills.length > 0 ? (
            <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
              {skills.map((skill) => (
                <li
                  key={skill}
                  className="rounded-full bg-blue-soft px-3 py-1 text-sm font-semibold text-ink"
                >
                  {skill}
                </li>
              ))}
            </ul>
          ) : (
            <p className="m-0 text-sm text-muted-foreground">{text.missing}</p>
          ),
        )}
        <section className="grid gap-3 rounded-2xl border border-line-soft bg-white/70 p-4">
          <div className="flex items-center justify-between gap-3">
            <h2 className="m-0 text-base font-semibold text-ink">{text.experience}</h2>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setJobs((now) => [...now, { title: '', company: '' }]);
                setEditingJob(jobs.length);
              }}
            >
              {text.addJob}
            </Button>
          </div>
          {jobs.length === 0 && <p className="m-0 text-sm text-muted-foreground">{text.missing}</p>}
          <ul className="m-0 grid list-none gap-3 p-0">
            {jobs.map((job, at) => (
              <li
                // biome-ignore lint/suspicious/noArrayIndexKey: rows have no id until saved.
                key={at}
                className="grid gap-3 rounded-xl border border-line-soft bg-white p-3"
              >
                {editingJob === at ? (
                  <>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Field
                        name={`job-title-${at}`}
                        label={text.jobTitle}
                        value={job.title}
                        onChange={(event) => changeJob(at, { title: event.target.value })}
                      />
                      <Field
                        name={`job-company-${at}`}
                        label={text.company}
                        value={job.company}
                        onChange={(event) => changeJob(at, { company: event.target.value })}
                      />
                      <Field
                        name={`job-start-${at}`}
                        label={text.from}
                        type="month"
                        value={job.start ?? ''}
                        onChange={(event) =>
                          changeJob(at, { start: event.target.value || undefined })
                        }
                      />
                      <Field
                        name={`job-end-${at}`}
                        label={text.to}
                        hint={text.toHint}
                        type="month"
                        value={job.end ?? ''}
                        onChange={(event) =>
                          changeJob(at, { end: event.target.value || undefined })
                        }
                      />
                    </div>
                    <TextAreaField
                      name={`job-description-${at}`}
                      label={text.description}
                      rows={5}
                      value={job.description ?? ''}
                      onChange={(event) =>
                        changeJob(at, { description: event.target.value || undefined })
                      }
                    />
                    <div className="flex flex-wrap gap-2">
                      <Button type="button" onClick={() => setEditingJob(undefined)}>
                        {text.done}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => {
                          setJobs((now) => now.filter((_, i) => i !== at));
                          setEditingJob(undefined);
                        }}
                      >
                        {text.remove}
                      </Button>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="flex items-start justify-between gap-3">
                      <p className="m-0 text-sm text-ink sm:text-base">
                        <span className="font-semibold">{job.title || text.untitled}</span>
                        {job.company ? `, ${job.company}` : ''}
                        <span className="block text-sm text-muted-foreground">
                          {job.start ?? ''} – {job.end ?? text.now}
                        </span>
                      </p>
                      <Button
                        type="button"
                        variant="outline"
                        aria-label={fill(text.editJob, { job: job.title || text.untitled })}
                        onClick={() => setEditingJob(at)}
                      >
                        {text.edit}
                      </Button>
                    </div>
                    {job.description && (
                      <p className="m-0 whitespace-pre-line text-sm text-muted-foreground">
                        {job.description}
                      </p>
                    )}
                  </>
                )}
              </li>
            ))}
          </ul>
        </section>
        {section(
          text.education,
          'schools',
          open('schools') ? (
            <div className="grid gap-4">
              {schools.map((school, at) => (
                <fieldset
                  // biome-ignore lint/suspicious/noArrayIndexKey: rows have no id until saved.
                  key={at}
                  className="grid gap-3 rounded-xl border border-line-soft p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_7rem]"
                >
                  <legend className="sr-only">{fill(text.schoolN, { n: String(at + 1) })}</legend>
                  <Field
                    name={`school-degree-${at}`}
                    label={text.degree}
                    value={school.degree ?? ''}
                    onChange={(event) =>
                      changeSchool(at, { degree: event.target.value || undefined })
                    }
                  />
                  <Field
                    name={`school-name-${at}`}
                    label={text.school}
                    value={school.school}
                    onChange={(event) => changeSchool(at, { school: event.target.value })}
                  />
                  <Field
                    name={`school-end-${at}`}
                    label={text.year}
                    inputMode="numeric"
                    value={school.end ?? ''}
                    onChange={(event) => changeSchool(at, { end: event.target.value || undefined })}
                  />
                  <div className="sm:col-span-3">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setSchools((now) => now.filter((_, i) => i !== at))}
                    >
                      {text.remove}
                    </Button>
                  </div>
                </fieldset>
              ))}
              <div>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setSchools((now) => [...now, { school: '' }])}
                >
                  {text.addSchool}
                </Button>
              </div>
            </div>
          ) : schools.length > 0 ? (
            <ul className="m-0 grid list-none gap-2 p-0">
              {schools.map((school, at) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: rows have no id until saved.
                <li key={at} className="text-sm text-ink sm:text-base">
                  <span className="font-semibold">{school.degree || school.school}</span>
                  {school.degree ? `, ${school.school}` : ''}
                  {school.end ? (
                    <span className="text-muted-foreground"> · {school.end}</span>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="m-0 text-sm text-muted-foreground">{text.missing}</p>
          ),
        )}
        <p className="m-0 text-xs text-muted-foreground">{text.editLater}</p>
        <Footer submit nextLabel={text.submit} pending={saving} />
      </form>
    </>
  );
}

/**
 * #473: the terms and privacy tick, on the résumé screen. #692: its words alone tick it, on a row
 * at least 44px tall; the Terms and Privacy links sit on their own line under it, each 44px tall,
 * so a tap meant for the box can't open a link (on a phone one opened Privacy).
 */
function TermsTick({
  agreed,
  invalid,
  onChange,
}: {
  agreed: boolean;
  invalid: boolean;
  onChange: (on: boolean) => void;
}) {
  const text = copy.getStarted.account;
  // A short laptop window (a mouse, not a finger) takes the links' rows in, so the step fits
  // without scrolling (#408), as the step's other short-window styles do.
  const link =
    'inline-flex min-h-11 items-center font-semibold text-ink underline underline-offset-2 hover:text-green-ink [@media(min-width:1024px)_and_(max-height:780px)]:min-h-7';
  return (
    <div className="grid gap-1">
      <Tick
        id="get-started-terms"
        checked={agreed}
        invalid={invalid}
        onChange={onChange}
        className="min-h-11 py-3"
      >
        {text.termsAgree}
      </Tick>
      {invalid && (
        <span
          id="get-started-terms-error"
          role="alert"
          className="ps-8 text-xs font-semibold text-danger-ink"
        >
          {text.termsNeeded}
        </span>
      )}
      <p className="m-0 flex flex-wrap gap-x-[21px] ps-8 text-sm">
        <a href={TERMS_PATH} target="_blank" rel="noopener" className={link}>
          {text.termsRead}
        </a>
        <a href={PRIVACY_PATH} target="_blank" rel="noopener" className={link}>
          {text.privacyRead}
        </a>
      </p>
    </div>
  );
}

/** A tick box with its words beside it: the box is 20px, the whole row is the label. */
function Tick({
  id,
  checked,
  invalid = false,
  onChange,
  className,
  children,
}: {
  id: string;
  checked: boolean;
  invalid?: boolean;
  onChange: (on: boolean) => void;
  /** #692: the terms' row is at least 44px tall. */
  className?: string;
  children: ReactNode;
}) {
  return (
    <label
      htmlFor={id}
      className={cn(
        'flex cursor-pointer items-start gap-3 text-sm leading-snug text-ink sm:text-base',
        className,
      )}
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
          // A new country: the city saved for the old one no longer applies.
          if (place.country !== country) delete place.city;
          body.location = { ...place, country };
          // #674: the city, phone and links the review showed, so the Profile has them too.
          putResumeContact(body, answers);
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
          // #694: a read begun mid-save (the roles screen reopened) never lands on top of this.
          await queries.cancelQueries({ queryKey: ['roles'] });
          queries.setQueryData(['roles'], current);
        }
        for (const title of changes.add) {
          const role = await api.request<Role>('POST', '/me/roles', { title });
          current = [...current, role];
          await queries.cancelQueries({ queryKey: ['roles'] });
          queries.setQueryData(['roles'], current);
        }
        return;
      }
      case 'status':
        return put('/me/profile', ['profile'], profileKeys, (body) => {
          if (answers.status) body.searchStatus = answers.status;
          else delete body.searchStatus;
        });
      case 'level':
        return put('/me/preferences/search', SEARCH_KEY, searchKeys, (body) => {
          body.seniority = answers.levels;
        });
      case 'work':
        return put('/me/preferences/search', SEARCH_KEY, searchKeys, (body) => {
          body.workplace = answers.setups;
          body.employmentTypes = answers.types;
        });
      case 'place':
        return put('/me/preferences/search', SEARCH_KEY, searchKeys, (body) => {
          if (answers.minPay === undefined) delete body.minSalary;
          else {
            body.minSalary = {
              amount: answers.minPay,
              currency: PAY[country].currency,
              period: 'year',
            };
          }
        });
      case 'start': {
        if (!answers.start) return;
        const days = Number(answers.start);
        return put('/me/applicant', APPLICANT_KEY, applicantKeys, (body) => {
          body.noticePeriodDays = days;
        });
      }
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
      case 'profile':
        return put('/me/profile', ['profile'], profileKeys, (body) => {
          if (answers.headline) body.headline = answers.headline;
          if (answers.yearsExperience !== undefined) body.yearsExperience = answers.yearsExperience;
          if (answers.skills) body.skills = answers.skills;
        });
      case 'history': {
        // #479 (option A): the résumé's structured copy is where experience and education live;
        // its edit route saves them, refusing a copy changed since it was read.
        const documentId = answers.historyOf;
        if (!documentId) return;
        const path = `/me/documents/${encodeURIComponent(documentId)}/structured` as const;
        const read = await api.request<{ resume: StructuredResume; savedAt: string }>('GET', path);
        await api.request('PUT', path, {
          resume: withHistory(read.resume, answers.experience ?? [], answers.education ?? []),
          savedAt: read.savedAt,
        });
        return;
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
