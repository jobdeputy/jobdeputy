import { type AiSource, modelId as modelIdSchema, saveAiKeyInput } from '@jobdeputy/shared/ai';
import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, type ReactNode, useId, useRef, useState } from 'react';
import { Field } from '@/components/auth/fields.tsx';
import { ChevronDownIcon, KeyIcon, SparkIcon } from '@/components/icons.tsx';
import { PageIntro } from '@/components/page-intro.tsx';
import { CARD_CLASS, SECTION_TITLE_CLASS, Section } from '@/components/section.tsx';
import { BackToSettings } from '@/components/settings/back-to-settings.tsx';
import { LoadFailed, refusalText, useSaying } from '@/components/setup/parts.tsx';
import { Button } from '@/components/ui/button.tsx';
import { ConfirmSheet } from '@/components/ui/confirm-sheet.tsx';
import { QueryRegion } from '@/components/ui/query-region.tsx';
import { copy, fill } from '@/copy/index.ts';
import {
  AI_QUERY_KEY,
  type AiKey,
  type AiModel,
  canChoose,
  isStalledCheck,
  KEY_CHECK_EVERY_MS,
  keyOf,
  OWN_KEY_PROVIDERS,
  type OwnKeyProvider,
  RECOMMENDED_MODEL,
  setChatConsent,
  setPracticeConsent,
  useAiModel,
} from '@/lib/api/ai.ts';
import { ApiError, DEFAULT_RETRY_AFTER_SECONDS, useApi } from '@/lib/api/index.ts';
import { useChatEndpoint } from '@/lib/chat/service.ts';
import { cn } from '@/lib/utils.ts';

/** Where a key of each provider starts, as the API checks it (`saveAiKeyInput`). */
const KEY_PREFIX: Record<OwnKeyProvider, string> = { openai: 'sk-', anthropic: 'sk-ant-' };

/**
 * #197, #848: Your own AI key (the round 7 prototype's ai-preview, Settings · AI & credits),
 * reached from Settings. Nobody needs it: it says first that JobDeputy's own AI does the work, and
 * the rest is closed until it is opened (`OwnKey`). There, the first section is the choice (`PUT
 * /me/ai-settings`, versioned): their OpenAI or Anthropic key, JobDeputy's free model, or no AI;
 * a key that is missing or doesn't work can't be chosen. Its second, one card per provider: the
 * key's state (only its last 4 shown), its model, Add or Replace (the key, its model, and consent
 * to send their data), Check again (within the day's checks) and Remove (asked first). The
 * prototype's credits, purchases and limits wait for a backend; nothing here claims them.
 */
export function AiPage({ checkEvery = KEY_CHECK_EVERY_MS }: { checkEvery?: number } = {}) {
  const text = copy.aiPage;
  const model = useAiModel(checkEvery);
  const { spoken, say } = useSaying();
  return (
    <div className="grid w-full max-w-[880px] content-start gap-8">
      <div className="grid gap-1">
        <BackToSettings />
        <PageIntro id="ai-title" title={text.title} intro={text.intro} compact />
      </div>
      <QueryRegion
        // Reading again while a key is checked is quiet: no "Updating…" every 2 seconds.
        query={{ ...model, isFetching: model.isFetching && !model.data }}
        skeleton={{ kind: 'block', rows: 4 }}
        label={text.loading}
        error={
          <LoadFailed
            error={model.error}
            message={text.loadFailed}
            retry={text.retry}
            onRetry={() => model.refetch()}
            retrying={model.isFetching}
          />
        }
      >
        {(data) => (
          <OwnKey model={data}>
            <ModelChoice model={data} say={say} />
            <Keys model={data} say={say} />
          </OwnKey>
        )}
      </QueryRegion>
      <p role="status" className="sr-only">
        {spoken}
      </p>
    </div>
  );
}

/**
 * #848: the choice and the keys, closed until they are opened. Open from the start for someone who
 * uses them (a saved key, or anything but JobDeputy's own AI chosen), so they see what they have;
 * it also opens if that becomes so elsewhere, and never closes by itself (removing the last key).
 */
function OwnKey({ model, children }: { model: AiModel; children: ReactNode }) {
  const text = copy.aiPage.own;
  const uses = model.keys.length > 0 || model.settings.defaultSource !== 'platform';
  const [open, setOpen] = useState(uses);
  const [used, setUsed] = useState(uses);
  if (uses && !used) {
    setUsed(true);
    setOpen(true);
  }
  return (
    <details
      className="group min-w-0"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary
        className={cn(
          CARD_CLASS,
          'flex cursor-pointer list-none items-center gap-[21px] outline-none hover:border-line-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid sm:py-[21px] [&::-webkit-details-marker]:hidden',
        )}
      >
        <div className="grid min-w-0 flex-1 gap-1">
          <h2 className={SECTION_TITLE_CLASS}>{text.title}</h2>
          <p className="m-0 text-sm text-muted-foreground">{text.line}</p>
        </div>
        <ChevronDownIcon className="size-4 -rotate-90 text-ink-soft transition-transform duration-180 group-open:rotate-0 motion-reduce:transition-none" />
      </summary>
      <div className="mt-6 grid gap-6">{children}</div>
    </details>
  );
}

/** A source in the person's words, mid-sentence: "your OpenAI key", "JobDeputy's free model". */
function sourceName(source: AiSource): string {
  const names = copy.aiPage.choice.savedNames;
  return source === 'openai' || source === 'anthropic' || source === 'none'
    ? names[source]
    : names.platform;
}

/** A key option's state, shown beside it. */
function keyState(key: AiKey | undefined, now: number): string {
  const choice = copy.aiPage.choice;
  if (!key) return choice.notConnected;
  if (key.status === 'checking') return isStalledCheck(key, now) ? choice.stalled : choice.checking;
  return key.status === 'valid' ? choice.ready : choice.notWorking;
}

function ModelChoice({ model, say }: { model: AiModel; say: (words: string) => void }) {
  const text = copy.aiPage.choice;
  const api = useApi();
  const queryClient = useQueryClient();
  const [saving, setSaving] = useState<AiSource | null>(null);
  // What the last pick said; a success only while that pick is still what is saved (a removed
  // key, or a change elsewhere, moves the default and the line would contradict it).
  const [message, setMessage] = useState<{
    words: string;
    error: boolean;
    source: AiSource;
  } | null>(null);
  const now = Date.now();
  const name = useId();
  const options: { source: AiSource; label: string; note: string }[] = [
    ...OWN_KEY_PROVIDERS.map((provider) => ({
      source: provider as AiSource,
      label: text[provider],
      note: keyOf(model, provider) ? keyState(keyOf(model, provider), now) : text.addBelow,
    })),
    { source: 'platform', label: text.platform, note: text.platformNote },
    { source: 'none', label: text.none, note: text.noneNote },
  ];

  // A pick made while one saves (arrow keys move through the group): only the newest is saved,
  // once the one on its way is done.
  const next = useRef<AiSource | null>(null);

  async function choose(source: AiSource) {
    if (saving) {
      next.current = source;
      setSaving(source);
      return;
    }
    if (source === model.settings.defaultSource) return;
    setSaving(source);
    setMessage(null);
    let wanted: AiSource | null = source;
    let version = model.settings.version;
    while (wanted) {
      const current: AiSource = wanted;
      try {
        // A read on its way (a key being checked) would land after this and undo it.
        await queryClient.cancelQueries({ queryKey: AI_QUERY_KEY });
        const settings = await api.request<AiModel['settings']>('PUT', '/me/ai-settings', {
          defaultSource: wanted,
          version,
        });
        version = settings.version;
        // And one that started while this was saving.
        await queryClient.cancelQueries({ queryKey: AI_QUERY_KEY });
        queryClient.setQueryData<AiModel>(AI_QUERY_KEY, (old) => old && { ...old, settings });
        const queued = next.current;
        next.current = null;
        if (queued && queued !== wanted) {
          wanted = queued;
          continue;
        }
        const words = fill(text.saved, { source: sourceName(wanted) });
        setMessage({ words, error: false, source: wanted });
        say(words);
        wanted = null;
      } catch (error) {
        next.current = null;
        // Changed in another tab, or the key stopped working meanwhile: show what is saved now.
        const changed = error instanceof ApiError && error.kind === 'conflict';
        const unusable = error instanceof ApiError && error.code === 'ai-key-not-usable';
        if (changed || unusable) await queryClient.invalidateQueries({ queryKey: AI_QUERY_KEY });
        const words = changed ? text.changed : unusable ? text.notUsable : refusalText(error);
        setMessage({ words, error: true, source: current });
        say(words);
        wanted = null;
      }
    }
    setSaving(null);
  }

  return (
    <Section
      id="ai-choice"
      icon={<SparkIcon className="size-[22px]" />}
      title={text.title}
      line={text.line}
    >
      <fieldset
        className="m-0 mt-[21px] grid min-w-0 gap-3 border-0 p-0"
        aria-busy={saving !== null}
      >
        <legend className="mb-1 p-0 text-[0.8125rem] font-[680] tracking-[0.01em]">
          {text.legend}
        </legend>
        <div className="grid gap-2 @md:grid-cols-2">
          {options.map((option) => {
            const usable = canChoose(model, option.source);
            const checked = (saving ?? model.settings.defaultSource) === option.source;
            return (
              <label
                key={option.source}
                className={cn(
                  'flex min-h-16 cursor-pointer items-start gap-3 rounded-[18px] border border-line bg-surface px-[15px] py-3 hover:border-line-strong has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring has-[:focus-visible]:outline-solid',
                  checked && 'border-green bg-green-wash',
                  !usable && 'cursor-not-allowed opacity-60 hover:border-line',
                )}
              >
                <input
                  type="radio"
                  name={name}
                  value={option.source}
                  checked={checked}
                  disabled={!usable}
                  onChange={() => choose(option.source)}
                  className="m-0 size-6 shrink-0 cursor-pointer accent-green disabled:cursor-not-allowed"
                />
                <span className="grid gap-0.5">
                  <span className="text-[0.9375rem] font-[680] text-ink">{option.label}</span>
                  {/* The quiet grey is too light on the chosen one's green (4.48:1, not 4.5). */}
                  <span
                    className={cn(
                      'text-[0.8125rem]',
                      checked ? 'text-ink-soft' : 'text-muted-foreground',
                    )}
                  >
                    {option.note}
                  </span>
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>
      {message && (message.error || message.source === model.settings.defaultSource) && (
        <p
          className={cn(
            'm-0 mt-3 text-sm font-[650]',
            message.error ? 'text-danger-ink' : 'text-green-ink',
          )}
        >
          {message.words}
        </p>
      )}
    </Section>
  );
}

function Keys({ model, say }: { model: AiModel; say: (words: string) => void }) {
  const text = copy.aiPage.keys;
  return (
    <Section
      id="ai-keys"
      icon={<KeyIcon className="size-[22px]" />}
      title={text.title}
      line={text.line}
    >
      <ul aria-label={text.label} className="m-0 mt-[21px] grid list-none gap-3 p-0">
        {OWN_KEY_PROVIDERS.map((provider) => (
          <KeyCard
            key={provider}
            provider={provider}
            saved={keyOf(model, provider)}
            model={model}
            say={say}
          />
        ))}
      </ul>
    </Section>
  );
}

/** A date as the page shows it: "Nov 29". */
function shortDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function KeyCard({
  provider,
  saved,
  model,
  say,
}: {
  provider: OwnKeyProvider;
  saved: AiKey | undefined;
  model: AiModel;
  say: (words: string) => void;
}) {
  const text = copy.aiPage.keys;
  const providerName = text.names[provider];
  const api = useApi();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [checking, setChecking] = useState(false);
  const [removing, setRemoving] = useState<{ pending: boolean; error: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  // #857: whether the site has the in-app chat.
  const chat = Boolean(useChatEndpoint());
  const named = (
    <span className="sr-only"> {fill(text.forProvider, { provider: providerName })}</span>
  );

  const refresh = () => queryClient.invalidateQueries({ queryKey: AI_QUERY_KEY });

  function failed(caught: unknown): string {
    if (caught instanceof ApiError && caught.code === 'key-check-limit-reached') {
      // It resets at midnight UTC: when that is here, as a time (a day's wait in minutes reads
      // badly).
      const seconds = caught.retryAfterSeconds ?? DEFAULT_RETRY_AFTER_SECONDS;
      const time = new Date(Date.now() + seconds * 1000).toLocaleTimeString(undefined, {
        hour: 'numeric',
        minute: '2-digit',
      });
      return fill(text.checkLimit, { count: String(model.checksPerDay), time });
    }
    const field = caught instanceof ApiError ? caught.fieldErrors?.[0]?.message : undefined;
    if (field) return fill(text.keyRefused, { reason: field });
    return refusalText(caught);
  }

  async function check() {
    setChecking(true);
    setError(null);
    try {
      await api.request('POST', `/me/ai-keys/${provider}/check`);
      await refresh();
      say(fill(text.checkSent, { provider: providerName }));
    } catch (caught) {
      // Removed meanwhile (another tab): what is saved now is what to show.
      if (caught instanceof ApiError && caught.kind === 'not-found') {
        await refresh();
        return;
      }
      setError(failed(caught));
    } finally {
      setChecking(false);
    }
  }

  async function remove() {
    setRemoving({ pending: true, error: null });
    setError(null);
    // As saved now (a pick of this key may have been saved since this card last rendered).
    const current = queryClient.getQueryData<AiModel>(AI_QUERY_KEY) ?? model;
    const wasDefault = current.settings.defaultSource === provider;
    try {
      await api.request('DELETE', `/me/ai-keys/${provider}`);
      await refresh();
      setRemoving(null);
      // The Remove that opened the sheet is gone: focus goes to the card's Add key.
      requestAnimationFrame(() => editButton.current?.focus());
      say(fill(wasDefault ? text.removedDefault : text.removed, { provider: providerName }));
    } catch (caught) {
      // Already gone (another tab): what is saved now is what to show.
      if (caught instanceof ApiError && caught.kind === 'not-found') {
        await refresh();
        setRemoving(null);
        return;
      }
      setRemoving({ pending: false, error: failed(caught) });
    }
  }

  const [withdrawing, setWithdrawing] = useState<'chat' | 'practice' | null>(null);
  /** #857, #1213: the chat, or interview practice, may no longer use this key; the rest goes on. */
  async function withdraw(use: 'chat' | 'practice') {
    if (withdrawing) return;
    setWithdrawing(use);
    setError(null);
    try {
      await (use === 'chat' ? setChatConsent : setPracticeConsent)(api, provider, false);
      // Its own button goes: focus to the card's Replace key.
      editButton.current?.focus();
      say(fill(text[use].stopped, { provider: providerName }));
    } catch (caught) {
      const changed =
        caught instanceof ApiError && (caught.kind === 'conflict' || caught.kind === 'not-found');
      if (!changed) setError(failed(caught));
    }
    await refresh();
    setWithdrawing(null);
  }

  const stalled = saved !== undefined && isStalledCheck(saved, Date.now());
  const status = saved
    ? saved.status === 'checking'
      ? stalled
        ? text.checkStalled
        : text.checkingNow
      : saved.status === 'invalid'
        ? text.reasons[saved.reason ?? 'rejected']
        : [
            fill(text.ending, { last4: saved.last4 }),
            saved.checkedAt && fill(text.checkedOn, { date: shortDate(saved.checkedAt) }),
          ]
            .filter(Boolean)
            .join(' · ')
    : text.optional;

  return (
    <li
      className="grid gap-3 rounded-[22px] border border-line-soft bg-surface-strong p-[17px] sm:p-[21px]"
      aria-labelledby={`key-${provider}`}
    >
      <div className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-3">
        <span
          aria-hidden="true"
          className="grid size-10 place-items-center rounded-full bg-paper-deep text-[0.75rem] font-[750] text-ink-soft"
        >
          {text.badges[provider]}
        </span>
        <div className="grid gap-1">
          <h3
            id={`key-${provider}`}
            className="m-0 flex flex-wrap items-center gap-2 text-base font-[700]"
          >
            {providerName}
            <span
              className={cn(
                'rounded-full px-2.5 py-0.5 text-[0.75rem] font-[700]',
                saved?.status === 'valid' && 'bg-green-wash text-green-ink',
                saved?.status === 'checking' && !stalled && 'bg-paper-deep text-ink-soft',
                (saved?.status === 'invalid' || stalled) && 'border border-orange text-danger-ink',
                !saved && 'bg-paper-deep text-ink-soft',
              )}
            >
              {keyState(saved, Date.now())}
            </span>
          </h3>
          <p
            className={cn(
              'm-0 text-sm',
              saved?.status === 'invalid' || stalled ? 'text-danger-ink' : 'text-muted-foreground',
            )}
          >
            {status}
          </p>
          <p className="m-0 text-sm text-ink-soft">
            {fill(text.model, { model: saved?.modelId ?? RECOMMENDED_MODEL[provider] })}
          </p>
        </div>
      </div>
      {editing ? (
        <KeyForm
          provider={provider}
          chat={chat}
          replacing={saved !== undefined}
          initialModel={saved?.modelId ?? RECOMMENDED_MODEL[provider]}
          onDone={async (savedKey) => {
            setEditing(false);
            requestAnimationFrame(() => editButton.current?.focus());
            if (savedKey) {
              // The new key at once (the API's answer), whether or not the read after lands.
              await queryClient.cancelQueries({ queryKey: AI_QUERY_KEY });
              queryClient.setQueryData<AiModel>(
                AI_QUERY_KEY,
                (old) =>
                  old && {
                    ...old,
                    keys: [...old.keys.filter((k) => k.provider !== provider), savedKey],
                  },
              );
              say(fill(text.form.saved, { provider: providerName }));
              void refresh();
            }
          }}
          failed={failed}
        />
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button
            ref={editButton}
            variant="outline"
            onClick={() => {
              setError(null);
              setEditing(true);
            }}
          >
            {saved ? text.replace : text.add}
            {named}
          </Button>
          {saved && (
            <Button
              variant="outline"
              pending={checking}
              pendingLabel={text.checkPending}
              aria-disabled={(saved.status === 'checking' && !stalled) || undefined}
              onClick={() => {
                if ((saved.status !== 'checking' || stalled) && !checking) void check();
              }}
            >
              {text.check}
              {named}
            </Button>
          )}
          {saved && (
            <Button
              variant="outline"
              className="text-danger-ink"
              onClick={() => setRemoving({ pending: false, error: null })}
            >
              {text.remove}
              {named}
            </Button>
          )}
        </div>
      )}
      {(['chat', 'practice'] as const).map(
        (use) =>
          chat &&
          !editing &&
          saved?.[use === 'chat' ? 'chatConsentAt' : 'practiceConsentAt'] &&
          saved.status !== 'checking' && (
            <div
              key={use}
              className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-ink-soft"
            >
              <p className="m-0">{text[use].line}</p>
              <Button
                variant="outline"
                pending={withdrawing === use}
                pendingLabel={text[use].stopping}
                onClick={() => void withdraw(use)}
              >
                {text[use].stop}
                {named}
              </Button>
            </div>
          ),
      )}
      {error && <p className="m-0 text-sm font-[650] text-danger-ink">{error}</p>}
      <ConfirmSheet
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open && !removing?.pending) setRemoving(null);
        }}
        eyebrow={text.confirm.eyebrow}
        title={fill(text.confirm.title, { provider: providerName })}
        description={text.confirm.description}
        confirm={text.confirm.confirm}
        pendingLabel={text.confirm.pending}
        keep={text.confirm.keep}
        pending={removing?.pending ?? false}
        error={removing?.error ?? null}
        onConfirm={() => void remove()}
      />
    </li>
  );
}

/**
 * Add or replace a key: the key itself (a password field, never shown again), its model, and the
 * person's consent to send their data to the provider with it, checked as the API checks them
 * (`saveAiKeyInput`) before it is sent. Saving starts the key's check.
 */
function KeyForm({
  provider,
  chat,
  replacing,
  initialModel,
  onDone,
  failed,
}: {
  provider: OwnKeyProvider;
  /** #857: the site has the in-app chat: the agreement covers it too. */
  chat: boolean;
  replacing: boolean;
  initialModel: string;
  /** The key as saved (the API's answer), or nothing when the form was left. */
  onDone: (saved?: AiKey) => void;
  failed: (caught: unknown) => string;
}) {
  const text = copy.aiPage.keys.form;
  const providerName = copy.aiPage.keys.names[provider];
  const api = useApi();
  const [apiKey, setApiKey] = useState('');
  const [modelId, setModelId] = useState(initialModel);
  // The sentence that was ticked: never a yes to another one, should the page only then learn that
  // the site has the chat.
  const [agreed, setAgreed] = useState<string | null>(null);
  const sentence = fill(chat ? text.consentWithChat : text.consent, { provider: providerName });
  const consent = agreed === sentence;
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const consentId = useId();

  const key = apiKey.trim();
  const prefix = KEY_PREFIX[provider];
  // In the site's words, the rules the API checks (`saveAiKeyInput`), the likeliest first.
  const keyProblem = !key
    ? fill(text.keyMissing, { provider: providerName })
    : provider === 'openai' && key.startsWith(KEY_PREFIX.anthropic)
      ? text.keyIsAnthropic
      : !key.startsWith(prefix)
        ? fill(text.keyPrefix, { provider: providerName, prefix })
        : !/^[A-Za-z0-9_-]+$/.test(key)
          ? text.keyCharacters
          : key.length < 20 || key.length > 300
            ? text.keyLength
            : null;
  const modelProblem = modelIdSchema.safeParse(modelId).success
    ? null
    : fill(text.modelFormat, { provider: providerName, model: RECOMMENDED_MODEL[provider] });
  const checked = saveAiKeyInput(provider).safeParse({
    apiKey: key,
    modelId,
    consent,
    ownWordsConsent: consent,
    // With the save, not after: a new key is being checked, and takes no agreement meanwhile.
    ...(chat ? { chatConsent: consent } : {}),
  });

  async function submit(event: FormEvent) {
    event.preventDefault();
    setTried(true);
    if (keyProblem || modelProblem || !checked.success) return;
    setSaving(true);
    setError(null);
    try {
      onDone(await api.request<AiKey>('PUT', `/me/ai-keys/${provider}`, checked.data));
    } catch (caught) {
      setError(failed(caught));
      setSaving(false);
    }
  }

  const consentError =
    tried && !consent ? fill(text.consentRequired, { provider: providerName }) : null;
  return (
    <form
      noValidate
      onSubmit={submit}
      aria-labelledby={`key-form-${provider}`}
      className="grid gap-4 rounded-[18px] border border-line bg-surface p-[17px]"
    >
      <h4 id={`key-form-${provider}`} className="m-0 text-[0.9375rem] font-[700]">
        {fill(replacing ? text.titleReplace : text.titleAdd, { provider: providerName })}
      </h4>
      <Field
        label={text.key}
        type="password"
        // A provider's secret, not this site's password: kept out of password managers.
        autoComplete="new-password"
        data-1p-ignore=""
        data-lpignore="true"
        spellCheck={false}
        autoFocus
        value={apiKey}
        onChange={(event) => setApiKey(event.target.value)}
        hint={fill(text.keyHint, { prefix: KEY_PREFIX[provider] })}
        error={tried ? keyProblem : null}
      />
      <Field
        label={text.model}
        autoComplete="off"
        spellCheck={false}
        value={modelId}
        onChange={(event) => setModelId(event.target.value.trim())}
        hint={fill(text.modelHint, { provider: providerName, model: RECOMMENDED_MODEL[provider] })}
        error={tried ? modelProblem : null}
      />
      <div className="grid gap-1">
        <label className="flex cursor-pointer items-start gap-2.5 text-[0.9375rem]">
          <input
            type="checkbox"
            checked={consent}
            onChange={(event) => setAgreed(event.target.checked ? sentence : null)}
            aria-invalid={consentError ? true : undefined}
            aria-describedby={consentError ? consentId : undefined}
            className="mt-1 size-[18px] shrink-0 cursor-pointer accent-green"
          />
          {sentence}
        </label>
        {consentError && (
          <p id={consentId} className="m-0 text-[0.8125rem] font-[650] text-danger-ink">
            {consentError}
          </p>
        )}
      </div>
      {error && (
        <p role="alert" className="m-0 text-sm font-[650] text-danger-ink">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" pending={saving} pendingLabel={text.saving}>
          {text.save}
        </Button>
        <Button type="button" variant="outline" onClick={() => onDone()} disabled={saving}>
          {text.cancel}
        </Button>
      </div>
    </form>
  );
}
