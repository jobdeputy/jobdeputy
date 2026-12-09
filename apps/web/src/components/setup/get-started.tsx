import { applicantInput } from '@jobdeputy/shared/applicant';
import { MAX_ROLES, profileInput, searchInput } from '@jobdeputy/shared/profile';
import { fill } from '@jobdeputy/shared/text';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, type ReactNode, type Ref, useEffect, useRef, useState } from 'react';
import { Field } from '@/components/auth/fields.tsx';
import { Panda, type PandaPose } from '@/components/deputy/panda.tsx';
import { MailIcon } from '@/components/icons.tsx';
import { cityField, putCity } from '@/components/profile/fields.ts';
import { COUNTRY, type FormSpec, useProfileForm } from '@/components/profile/profile-form.tsx';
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
import { useReducedMotion } from '@/lib/use-reduced-motion.ts';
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
  'name',
  'status',
  'roles',
  'level',
  'work',
  'place',
  'right',
  'resume',
  'terms',
] as const;
type FlowStep = (typeof FLOW)[number];

/** The deputy's pose beside each screen. */
const POSES: Record<FlowStep, PandaPose> = {
  name: 'setup',
  status: 'setup',
  roles: 'search',
  level: 'setup',
  work: 'pending',
  place: 'search',
  right: 'setup',
  resume: 'apply',
  terms: 'magic',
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

/** The city, saved to the profile's location from the place screen. */
const citySpec: FormSpec<'city'> = {
  fields: { city: cityField },
  apply(body, answers) {
    putCity(body, answers.city);
  },
  savedMeanwhile: copy.setUp.errors.savedMeanwhile,
  changedElsewhere: copy.setUp.errors.changedElsewhere,
};

/**
 * #408: a new account's set-up, right after creating it on managed login, one screen at a time in
 * one card beside the deputy: the name (saved, and from then on the deputy uses it), where the
 * search is, the job titles (saved), the level, how to work, the city in the account's country
 * (saved) and the pay, the right to work there, the résumé (uploaded and checked), then the terms.
 * `onDone` opens the app.
 */
export function GetStarted({ profile, onDone }: { profile: Profile; onDone: () => void }) {
  const text = copy.getStarted;
  const [index, setIndex] = useState(0);
  const step: FlowStep = FLOW[index] ?? 'name';
  const [answers, setAnswers] = useState<GetStartedAnswers>(() => storedAnswers() ?? EMPTY);
  // Read now what later screens show (the saved job titles and résumés), and keep them while the
  // set-up is open: their screens open with them in place, so nothing moves under a click as they
  // arrive (#439: the résumé's Skip for now dropped 122 px a moment after the screen opened).
  const api = useApi();
  useQuery(rolesQuery(api));
  useDocuments();
  const [mood, setMood] = useState<ResumeMood>('idle');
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
  const [failed, setFailed] = useState<{ step: FlowStep; answers: GetStartedAnswers } | null>(null);
  const failedNow = useRef(false);
  const saveBehind = (step: FlowStep, snapshot: GetStartedAnswers) => {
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
  const finish = async () => {
    setSaving(true);
    saveBehind('terms', answers);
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
  const footer = (
    <>
      <Footer
        onBack={index > 0 ? back : undefined}
        onSkip={next}
        onNext={() => {
          saveBehind(step, answers);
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
        className="flex items-center gap-3 lg:hidden [@media(max-height:700px)]:hidden"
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
          className="grid gap-4 pt-4 pb-4 motion-safe:animate-fade-in sm:gap-5 sm:pt-6 sm:pb-7 [@media(min-width:1024px)_and_(max-height:700px)]:gap-3 [@media(min-width:1024px)_and_(max-height:700px)]:pt-3 [@media(min-width:1024px)_and_(max-height:700px)]:pb-3"
        >
          {/* A save behind an earlier Continue that failed: said on whichever screen is showing. */}
          <SaveFailed shown={saveFailed} onRetry={retry} />
          {step === 'name' && (
            <NameStep
              titleRef={title}
              profile={profile}
              country={country}
              onCountry={setCountry}
              onDone={(names) => {
                const snapshot = { ...answers, ...names };
                setAnswers(snapshot);
                saveBehind('name', snapshot);
                next();
              }}
            />
          )}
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
              </Question>
              {footer}
            </>
          )}
          {step === 'roles' && (
            <>
              <Heading
                titleRef={title}
                title={text.roles.title}
                line={fill(text.roles.line, { max: String(MAX_ROLES) })}
              />
              <StepRoles
                intro={false}
                labelledBy="get-started-title"
                onSaved={next}
                onChosen={(roles) => {
                  const snapshot = { ...answers, roles };
                  setAnswers(snapshot);
                  saveBehind('roles', snapshot);
                  next();
                }}
                onBack={back}
              />
            </>
          )}
          {step === 'level' && (
            <>
              <Question
                titleRef={title}
                title={text.level.title}
                line={text.level.line}
                hint={text.pickAny}
              >
                <Options
                  values={LEVELS}
                  labels={text.level.options}
                  chosen={answers.levels}
                  onToggle={(value) => update({ levels: toggled(answers.levels, value) })}
                />
              </Question>
              {footer}
            </>
          )}
          {step === 'work' && (
            <>
              <Question
                titleRef={title}
                title={text.work.title}
                line={text.work.line}
                hint={text.pickAny}
              >
                <Group label={text.work.setupLabel}>
                  <Options
                    values={SETUPS}
                    labels={text.work.setup}
                    chosen={answers.setups}
                    onToggle={(value) => update({ setups: toggled(answers.setups, value) })}
                  />
                </Group>
                <Group label={text.work.typeLabel}>
                  <Options
                    values={TYPES}
                    labels={text.work.types}
                    chosen={answers.types}
                    onToggle={(value) => update({ types: toggled(answers.types, value) })}
                  />
                </Group>
              </Question>
              {footer}
            </>
          )}
          {step === 'place' && (
            <PlaceStep
              titleRef={title}
              profile={profile}
              country={country}
              minPay={answers.minPay}
              onPay={(minPay) => update({ minPay })}
              onBack={back}
              onSkip={next}
              onSaved={() => {
                saveBehind('place', answers);
                next();
              }}
            />
          )}
          {step === 'right' && (
            <>
              <Question
                titleRef={title}
                title={fill(text.rights.title, { country: text.rights.countriesIn[country] })}
                line={text.rights.line}
                hint={text.pickOne}
              >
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
              <StepResume intro={false} onDone={next} onBack={back} onMood={setMood} />
            </>
          )}
          {step === 'terms' && (
            <AccountStep
              answers={answers}
              titleRef={title}
              onChange={update}
              onBack={back}
              saving={saving}
              onDone={() => void finish()}
            />
          )}
        </div>
      </div>

      {/* Beside the card from laptops up: the deputy, saying why he asks. */}
      <div aria-hidden="true" className="hidden flex-col items-center gap-2 lg:flex">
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
        {/* The terms: what a reachable inbox brings, a recruiter's reply arriving. */}
        {step === 'terms' && (
          <div className="flex w-[min(100%,21rem)] items-start justify-center">
            <Inbox items={text.account.inbox} />
          </div>
        )}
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
        className="font-display outline-none text-[clamp(1.5rem,5vw,2.25rem)] [@media(min-width:1024px)_and_(max-height:700px)]:text-[1.875rem] leading-[1.1] tracking-[-0.03em] text-balance text-ink"
      >
        {title}
      </h1>
      <p className="text-sm text-pretty text-muted-foreground sm:text-base lg:text-lg [@media(min-width:1024px)_and_(max-height:700px)]:text-base">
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

/**
 * The first screen: the first and last name and the country. Trial: checked here, then saved
 * behind (Continue moves on at once), as the other screens' answers are.
 */
function NameStep({
  titleRef,
  profile,
  country,
  onCountry,
  onDone,
}: {
  titleRef: Ref<HTMLHeadingElement>;
  profile: Profile;
  country: Country;
  onCountry: (country: Country) => void;
  onDone: (names: { firstName: string; lastName: string }) => void;
}) {
  const text = copy.getStarted.name;
  const errors = copy.setUp.errors;
  const [firstName, setFirstName] = useState(() =>
    typeof profile.firstName === 'string' ? profile.firstName : '',
  );
  const [lastName, setLastName] = useState(() =>
    typeof profile.lastName === 'string' ? profile.lastName : '',
  );
  const [problems, setProblems] = useState<{
    firstName?: string | undefined;
    lastName?: string | undefined;
  }>({});
  const check = (
    key: 'firstName' | 'lastName',
    value: string,
    missing: string,
    invalid: string,
  ): string | undefined => {
    const name = value.trim();
    if (!name) return missing;
    const checked = profileInput.shape[key].safeParse(name);
    if (checked.success) return undefined;
    const issue = checked.error.issues[0];
    return issue?.code === 'too_big'
      ? fill(copy.setUp.errors.tooLong, { max: String(issue.maximum) })
      : invalid;
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found = {
      firstName: check('firstName', firstName, errors.firstNameMissing, errors.firstNameInvalid),
      lastName: check('lastName', lastName, errors.lastNameMissing, errors.lastNameInvalid),
    };
    setProblems(found);
    if (found.firstName || found.lastName) {
      const first = event.currentTarget.querySelector<HTMLInputElement>(
        found.firstName ? 'input[name="firstName"]' : 'input[name="lastName"]',
      );
      first?.focus();
      return;
    }
    onDone({ firstName: firstName.trim(), lastName: lastName.trim() });
  };
  return (
    <>
      <Heading titleRef={titleRef} title={text.title} line={text.line} />
      <form noValidate onSubmit={submit} aria-labelledby="get-started-title" className="grid gap-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            name="firstName"
            label={text.firstName}
            autoComplete="given-name"
            value={firstName}
            error={problems.firstName ?? null}
            onChange={(event) => {
              setFirstName(event.target.value);
              setProblems((now) => ({ ...now, firstName: undefined }));
            }}
          />
          <Field
            name="lastName"
            label={text.lastName}
            autoComplete="family-name"
            value={lastName}
            error={problems.lastName ?? null}
            onChange={(event) => {
              setLastName(event.target.value);
              setProblems((now) => ({ ...now, lastName: undefined }));
            }}
          />
        </div>
        {/* The country decides the cities, pay and visa questions that follow (0017). */}
        <Group label={text.countryLabel}>
          <Options
            values={COUNTRIES}
            labels={text.countries}
            chosen={[country]}
            onToggle={onCountry}
          />
        </Group>
        <Footer submit nextLabel={copy.getStarted.next} />
      </form>
    </>
  );
}

/** The city in the account's country (saved to the profile's location) and the pay floor. */
function PlaceStep({
  titleRef,
  profile,
  country,
  minPay,
  onPay,
  onBack,
  onSkip,
  onSaved,
}: {
  titleRef: Ref<HTMLHeadingElement>;
  profile: Profile;
  country: Country;
  minPay: number | undefined;
  onPay: (minPay: number | undefined) => void;
  onBack: () => void;
  onSkip: () => void;
  /** The city is saved: now the pay (to the search preferences). */
  onSaved: () => void;
}) {
  const text = copy.getStarted.place;
  const { bind, pending, form, messages } = useProfileForm({
    spec: citySpec,
    profile,
    onSaved,
  });
  const city = bind('city');
  return (
    <>
      <Heading
        titleRef={titleRef}
        title={fill(text.title, { country: text.countriesIn[country] })}
        line={text.line}
      />
      <form
        {...form}
        aria-labelledby="get-started-title"
        className={cn('grid gap-5', form.className)}
      >
        <CityPicker
          country={country}
          value={city.value}
          onChange={(value) => city.onChange({ target: { value } })}
        />
        <Group label={text.payLabel}>
          <PayOptions country={country} chosen={minPay} onChoose={onPay} />
        </Group>
        {messages}
        <Footer
          submit
          pending={pending}
          onBack={onBack}
          onSkip={onSkip}
          nextLabel={copy.getStarted.next}
        />
      </form>
    </>
  );
}

function toggled<T>(list: T[], value: T): T[] {
  return list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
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
          className="font-display outline-none text-[clamp(1.5rem,5vw,2.25rem)] [@media(min-width:1024px)_and_(max-height:700px)]:text-[1.875rem] leading-[1.1] tracking-[-0.03em] text-balance text-ink"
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

function PayOptions({
  country,
  chosen,
  onChoose,
}: {
  country: Country;
  chosen: number | undefined;
  onChoose: (floor: number | undefined) => void;
}) {
  const { currency, locale, floors } = PAY[country];
  const money = new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    notation: 'compact',
    maximumFractionDigits: 0,
  });
  return (
    <div className="flex flex-wrap gap-2.5">
      <Chip pressed={chosen === undefined} onClick={() => onChoose(undefined)}>
        {copy.getStarted.place.payAny}
      </Chip>
      {floors.map((floor) => (
        <Chip key={floor} pressed={chosen === floor} onClick={() => onChoose(floor)}>
          {`${money.format(floor)}+`}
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
 * The final step: the address recruiters reach, with Google or typed here, then the secure sign-up
 * page (managed login). The terms box must be ticked first; job tips by email are optional. Both
 * choices stay with the answers until the account exists.
 */
function AccountStep({
  answers,
  titleRef,
  onChange,
  onBack,
  onDone,
  saving,
}: {
  answers: GetStartedAnswers;
  titleRef: Ref<HTMLHeadingElement>;
  onChange: (change: Partial<GetStartedAnswers>) => void;
  onBack: () => void;
  onDone: () => void;
  saving: boolean;
}) {
  const text = copy.getStarted.account;
  const [termsMissing, setTermsMissing] = useState(false);
  const agreed = answers.agreedAt !== undefined;

  return (
    <>
      <div className="grid gap-2">
        <h1
          ref={titleRef}
          id="get-started-title"
          tabIndex={-1}
          className="font-display text-[clamp(1.75rem,5vw,2.375rem)] leading-[1.08] tracking-[-0.035em] text-balance text-ink outline-none"
        >
          {text.title}{' '}
          <span className="bg-[linear-gradient(90deg,var(--color-green-ink),color-mix(in_oklab,var(--color-orange),var(--color-ink)_22%))] bg-clip-text text-transparent">
            {text.titleAccent}
          </span>
        </h1>
        <p className="text-base text-muted-foreground [@media(max-height:700px)]:hidden">
          {text.line}
        </p>
      </div>

      <form
        noValidate
        className="grid gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (!agreed) {
            setTermsMissing(true);
            document.getElementById('get-started-terms')?.focus();
            return;
          }
          onDone();
        }}
      >
        <div className="grid gap-2.5 rounded-2xl bg-paper-deep/70 p-3.5 [@media(max-height:700px)]:gap-2 [@media(max-height:700px)]:p-3">
          <Tick
            id="get-started-terms"
            checked={agreed}
            invalid={termsMissing}
            onChange={(on) => {
              onChange({ agreedAt: on ? new Date().toISOString() : undefined });
              setTermsMissing(false);
            }}
          >
            {text.termsBefore}
            <a
              href={TERMS_PATH}
              target="_blank"
              rel="noopener"
              className="font-semibold text-ink underline underline-offset-2 hover:text-green-ink"
            >
              {text.terms}
            </a>{' '}
            {text.termsAnd}{' '}
            <a
              href={PRIVACY_PATH}
              target="_blank"
              rel="noopener"
              className="font-semibold text-ink underline underline-offset-2 hover:text-green-ink"
            >
              {text.privacy}
            </a>
            .
          </Tick>
          {termsMissing && (
            <span
              id="get-started-terms-error"
              role="alert"
              className="ps-8 text-sm font-semibold text-danger-ink"
            >
              {text.termsNeeded}
            </span>
          )}
          <Tick
            id="get-started-news"
            checked={answers.marketing === true}
            onChange={(on) => onChange({ marketing: on })}
          >
            {text.news}
          </Tick>
        </div>

        <Footer submit onBack={onBack} nextLabel={text.submit} pending={saving} />
      </form>
    </>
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
      className="flex cursor-pointer items-start gap-3 text-sm leading-snug text-ink sm:text-base"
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

/** The final step's inbox under the panda: three good news, one after another, every 3.2s. */
const INBOX_TONES = [
  { icon: 'mail', badge: 'bg-blue-soft', tag: 'bg-green-soft' },
  { icon: 'calendar', badge: 'bg-green-soft', tag: 'bg-blue-soft' },
  { icon: 'star', badge: 'bg-orange-soft', tag: 'bg-orange-soft' },
] as const;

function Inbox({ items }: { items: readonly { from: string; tag: string; text: string }[] }) {
  const [shown, setShown] = useState(0);
  const still = useReducedMotion();
  useEffect(() => {
    if (still) return;
    const timer = window.setInterval(() => setShown((n) => (n + 1) % items.length), 3200);
    return () => window.clearInterval(timer);
  }, [still, items.length]);
  const item = items[shown] ?? items[0];
  const tone = INBOX_TONES[shown] ?? INBOX_TONES[0];
  if (!item) return null;
  return (
    <div className="-mt-6 grid w-full gap-2">
      <div
        key={shown}
        className="flex items-start gap-3 rounded-2xl border border-line-soft bg-white p-4 shadow-panel motion-safe:animate-[hero-pop_0.7s_cubic-bezier(0.34,1.56,0.64,1)_both]"
      >
        <span
          className={cn(
            'grid size-9 shrink-0 place-items-center rounded-full text-ink',
            tone.badge,
          )}
        >
          {tone.icon === 'mail' && <MailIcon className="size-4.5" />}
          {tone.icon === 'calendar' && <CalendarIcon className="size-4.5" />}
          {tone.icon === 'star' && <StarIcon className="size-4.5" />}
        </span>
        <span className="grid gap-0.5 text-left">
          <span className="flex items-center gap-2 text-xs font-bold text-ink">
            {item.from}
            <span className={cn('rounded-full px-2 py-px text-[0.6875rem] text-ink', tone.tag)}>
              {item.tag}
            </span>
          </span>
          <span className="text-sm leading-snug text-muted-foreground">{item.text}</span>
        </span>
      </div>
    </div>
  );
}

function CalendarIcon({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className={className}>
      <rect
        x="4"
        y="5.5"
        width="16"
        height="14.5"
        rx="2.5"
        className="fill-none stroke-current"
        strokeWidth="1.8"
      />
      <path
        d="M4 10h16M8.5 3.5v4M15.5 3.5v4"
        className="fill-none stroke-current"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

function StarIcon({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className={className}>
      <path
        d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"
        className="fill-none stroke-current"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
    </svg>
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
      <label htmlFor="get-started-city" className="text-sm font-semibold text-ink lg:text-base">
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
  return async (step: FlowStep, answers: GetStartedAnswers, country: Country) => {
    switch (step) {
      case 'name':
        return put('/me/profile', ['profile'], profileKeys, (body) => {
          if (answers.firstName) body.firstName = answers.firstName;
          if (answers.lastName) body.lastName = answers.lastName;
          const place = { ...((body.location ?? {}) as Record<string, unknown>) };
          // A new country: the city saved for the old one no longer applies.
          if (place.country !== country) delete place.city;
          body.location = { ...place, country };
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
