import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, type MouseEvent, useId, useState } from 'react';
import { AI_MODEL_PATH } from '@/components/app-shell.tsx';
import { refusalText } from '@/components/setup/parts.tsx';
import { Button } from '@/components/ui/button.tsx';
import { copy, fill } from '@/copy/index.ts';
import {
  AI_QUERY_KEY,
  type AiKey,
  type AiModel,
  isStalledCheck,
  OWN_KEY_PROVIDERS,
  type OwnKeyProvider,
  setChatConsent,
} from '@/lib/api/ai.ts';
import { ApiError, useApi } from '@/lib/api/index.ts';

/**
 * #857: whether the person's key can answer in the chat, by the endpoint's own rule: the key chosen
 * for AI work, checked, with their agreement to the chat. Never JobDeputy's model instead (0036).
 */
export type ChatKey =
  | { state: 'none' }
  | { state: 'not-chosen' }
  | {
      state: 'checking' | 'stalled' | 'invalid' | 'needs-agreement' | 'ready';
      key: AiKey;
      provider: OwnKeyProvider;
    };

export function chatKey(model: AiModel, now = Date.now()): ChatKey {
  const provider = OWN_KEY_PROVIDERS.find((each) => each === model.settings.defaultSource);
  const key = model.keys.find((each) => each.provider === provider);
  if (!provider || !key) return { state: model.keys.length > 0 ? 'not-chosen' : 'none' };
  const state =
    key.status === 'checking'
      ? isStalledCheck(key, now)
        ? 'stalled'
        : 'checking'
      : key.status === 'invalid'
        ? 'invalid'
        : key.chatConsentAt
          ? 'ready'
          : 'needs-agreement';
  return { state, key, provider };
}

type Open = (event: MouseEvent<HTMLAnchorElement>, path: string) => void;

const BOX = 'grid justify-items-start gap-3 rounded-[18px] border border-line bg-surface p-[17px]';

/** What stands between the person and the chat, in one line, with the one next step. */
export function KeyState({
  found,
  onOpen,
  onAgreed,
}: {
  found: ChatKey;
  /** A press on the link to the key's page. */
  onOpen: Open;
  onAgreed: () => void;
}) {
  const text = copy.chat;
  if (found.state === 'ready') return null;
  if (found.state === 'none') return <NoKey onOpen={onOpen} />;
  if (found.state === 'not-chosen') return <ToKeyPage {...text.notChosen} onOpen={onOpen} />;
  if (found.state === 'needs-agreement') {
    return <Agreement key={found.provider} provider={found.provider} onAgreed={onAgreed} />;
  }
  const { line, action } = text[found.state];
  return (
    <ToKeyPage
      line={fill(line, {
        provider: copy.aiPage.keys.names[found.provider],
        reason: copy.aiPage.keys.reasons[found.key.reason ?? 'rejected'],
      }).trim()}
      action={action}
      onOpen={onOpen}
    />
  );
}

/** No key: the whole of what the chat says to someone without one. */
function NoKey({ onOpen }: { onOpen: Open }) {
  return <ToKeyPage {...copy.chat.noKey} onOpen={onOpen} />;
}

function ToKeyPage({ line, action, onOpen }: { line: string; action: string; onOpen: Open }) {
  return (
    <div className={BOX}>
      <p className="m-0 text-[0.9375rem]">{line}</p>
      <Button asChild>
        <a href={AI_MODEL_PATH} onClick={(event) => onOpen(event, AI_MODEL_PATH)}>
          {action}
        </a>
      </Button>
    </div>
  );
}

/** The agreement for a key saved without it, in the same words as the key's form. */
function Agreement({ provider, onAgreed }: { provider: OwnKeyProvider; onAgreed: () => void }) {
  const text = copy.chat.agreement;
  const name = copy.aiPage.keys.names[provider];
  const api = useApi();
  const queries = useQueryClient();
  const errorId = useId();
  const [ticked, setTicked] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function agree(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    if (!ticked) {
      setError(fill(text.required, { provider: name }));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await setChatConsent(api, provider, true);
      onAgreed();
    } catch (caught) {
      // Changed elsewhere (checked again, removed): what is read below says how it is now.
      const changed =
        caught instanceof ApiError && (caught.kind === 'conflict' || caught.kind === 'not-found');
      if (!changed) setError(refusalText(caught));
    }
    await queries.invalidateQueries({ queryKey: AI_QUERY_KEY });
    setSaving(false);
  }

  return (
    <form noValidate onSubmit={agree} className={BOX}>
      <h3 className="m-0 text-base font-[700]">{text.title}</h3>
      <label className="flex cursor-pointer items-start gap-2.5 text-[0.9375rem]">
        <input
          type="checkbox"
          checked={ticked}
          onChange={(event) => {
            setTicked(event.target.checked);
            setError(null);
          }}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          className="mt-1 size-[18px] shrink-0 cursor-pointer accent-green"
        />
        {fill(copy.aiPage.keys.form.consentWithChat, { provider: name })}
      </label>
      {error && (
        <p id={errorId} role="alert" className="m-0 text-sm font-[650] text-danger-ink">
          {error}
        </p>
      )}
      <Button type="submit" pending={saving} pendingLabel={text.saving}>
        {text.agree}
      </Button>
    </form>
  );
}
