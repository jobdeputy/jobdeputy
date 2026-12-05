import {
  AUTO_APPLY_DAILY_CAP,
  AUTO_APPLY_LIST_MAX,
  AUTO_APPLY_MIN_SCORE,
  type AutoApplyRules,
} from '@jobdeputy/shared/auto-apply';
import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { Field } from '@/components/auth/fields.tsx';
import { Button } from '@/components/ui/button.tsx';
import { copy, fill } from '@/copy/index.ts';
import { GRANTS_QUERY_KEY, type GrantView, setAutoApplyRules } from '@/lib/api/grants.ts';
import { ApiError, useApi } from '@/lib/api/index.ts';

const text = copy.connectPage.agents.autoApply.rules;

/** A list as typed: comma-separated, trimmed, empty parts dropped. */
function listOf(value: string): string[] {
  return value
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
}

/** What is wrong with the form, by field (null: nothing). */
function problemsOf(form: { minScore: string; dailyCap: string; lists: string[][] }) {
  const score = Number(form.minScore);
  const cap = Number(form.dailyCap);
  return {
    minScore:
      Number.isInteger(score) && score >= AUTO_APPLY_MIN_SCORE && score <= 100
        ? null
        : fill(text.minScoreError, { min: String(AUTO_APPLY_MIN_SCORE) }),
    dailyCap:
      Number.isInteger(cap) && cap >= 1 && cap <= AUTO_APPLY_DAILY_CAP
        ? null
        : fill(text.dailyCapError, { max: String(AUTO_APPLY_DAILY_CAP) }),
    lists: form.lists.map((list) =>
      list.length > AUTO_APPLY_LIST_MAX || list.some((item) => item.length > 100)
        ? fill(text.listError, { max: String(AUTO_APPLY_LIST_MAX) })
        : null,
    ),
  };
}

/**
 * #249 (decision 0028): what an assistant may apply to on its own: the lowest rating (85 or
 * higher), at most how many a day (5 or fewer), and the roles, companies and locations allowed
 * (none listed: any). Saved at the grant and version the page read, with a recent real sign-in
 * (`onSignIn` when one is needed).
 */
export function AutoApplyRulesForm({
  grant,
  rules,
  say,
  onSignIn,
}: {
  grant: GrantView;
  rules: AutoApplyRules;
  say: (words: string) => void;
  onSignIn: () => void;
}) {
  const api = useApi();
  const queryClient = useQueryClient();
  const [minScore, setMinScore] = useState(String(rules.minScore));
  const [dailyCap, setDailyCap] = useState(String(rules.dailyCap));
  const [roles, setRoles] = useState(rules.roles.join(', '));
  const [companies, setCompanies] = useState(rules.companies.join(', '));
  const [locations, setLocations] = useState(rules.locations.join(', '));
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const titleId = `auto-apply-rules-${grant.platform}`;

  const lists = [listOf(roles), listOf(companies), listOf(locations)];
  const problems = problemsOf({ minScore, dailyCap, lists });
  const show = (problem: string | null) => (tried ? problem : null);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setTried(true);
    if (problems.minScore || problems.dailyCap || problems.lists.some(Boolean)) return;
    setBusy(true);
    setError(null);
    const [roleList = [], companyList = [], locationList = []] = lists;
    try {
      await setAutoApplyRules(api, grant, {
        minScore: Number(minScore),
        dailyCap: Number(dailyCap),
        roles: roleList,
        companies: companyList,
        locations: locationList,
      });
      say(fill(text.saved, { name: grant.name }));
      await queryClient.invalidateQueries({ queryKey: GRANTS_QUERY_KEY });
    } catch (failure) {
      if (failure instanceof ApiError && failure.code === 'reauthentication-required') {
        onSignIn();
      } else if (
        failure instanceof ApiError &&
        (failure.status === 409 || failure.status === 404)
      ) {
        say(copy.connectPage.agents.changed);
        await queryClient.invalidateQueries({ queryKey: GRANTS_QUERY_KEY });
      } else {
        setError(copy.connectPage.agents.failed);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      aria-labelledby={titleId}
      noValidate
      onSubmit={(event) => void save(event)}
      className="grid gap-3 rounded-[14px] border border-line-soft p-3.5"
    >
      <h5 id={titleId} className="m-0 text-sm font-[650]">
        {text.title}
      </h5>
      <p className="m-0 text-[0.8125rem] text-muted-foreground">{text.line}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field
          label={text.minScore}
          type="number"
          inputMode="numeric"
          min={AUTO_APPLY_MIN_SCORE}
          max={100}
          value={minScore}
          onChange={(event) => setMinScore(event.target.value)}
          hint={fill(text.minScoreHint, { min: String(AUTO_APPLY_MIN_SCORE) })}
          error={show(problems.minScore)}
        />
        <Field
          label={text.dailyCap}
          type="number"
          inputMode="numeric"
          min={1}
          max={AUTO_APPLY_DAILY_CAP}
          value={dailyCap}
          onChange={(event) => setDailyCap(event.target.value)}
          hint={fill(text.dailyCapHint, { max: String(AUTO_APPLY_DAILY_CAP) })}
          error={show(problems.dailyCap)}
        />
      </div>
      <Field
        label={text.roles}
        value={roles}
        onChange={(event) => setRoles(event.target.value)}
        hint={text.rolesHint}
        error={show(problems.lists[0] ?? null)}
      />
      <Field
        label={text.companies}
        value={companies}
        onChange={(event) => setCompanies(event.target.value)}
        hint={text.listHint}
        error={show(problems.lists[1] ?? null)}
      />
      <Field
        label={text.locations}
        value={locations}
        onChange={(event) => setLocations(event.target.value)}
        hint={text.listHint}
        error={show(problems.lists[2] ?? null)}
      />
      {error && (
        <p role="alert" className="m-0 text-sm font-[650] text-danger-ink">
          {error}
        </p>
      )}
      <div>
        <Button type="submit" variant="outline" pending={busy} pendingLabel={text.saving}>
          {text.save}
        </Button>
      </div>
    </form>
  );
}
