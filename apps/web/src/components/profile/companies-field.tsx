import { companyNames, MAX_EXCLUDED_COMPANIES } from '@jobdeputy/shared/profile';
import { type KeyboardEvent, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Field } from '@/components/auth/fields.tsx';
import { useSaying } from '@/components/setup/parts.tsx';
import { Button } from '@/components/ui/button.tsx';
import { copy, fill } from '@/copy/index.ts';
import { addCompany, companiesText, companyLines } from './companies.ts';

const text = copy.profilePage.search.leaveOut;

/**
 * #1036: the companies to leave out: a name is typed and added, and each one added is listed with
 * its own ×. A form keeps it as one field (`companies.ts`): the names, and what is typed and
 * not added yet, which a save takes too, so a name typed is never dropped without a word.
 */
export function CompaniesField({
  value,
  name,
  error,
  readOnly,
  onChange,
}: {
  value: string;
  name: string;
  error: string | null;
  readOnly: boolean;
  onChange: (event: { target: { value: string } }) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const { spoken, say, hush } = useSaying();
  // Why Add refused what is typed, until it changes.
  const [refused, setRefused] = useState<string | null>(null);
  // Changed since the last save was refused: its reason shows only while it still holds.
  const [changed, setChanged] = useState(false);
  if (!error && changed) setChanged(false);
  const { names, draft } = companyLines(value);
  const wrong = !companyNames.safeParse(addCompany(names, draft)).success;
  const input = () => box.current?.querySelector<HTMLInputElement>('input') ?? null;

  function change(next: string[], typed: string) {
    setRefused(null);
    setChanged(true);
    onChange({ target: { value: companiesText(next, typed) } });
  }

  function add() {
    if (readOnly) return;
    const typed = draft.trim();
    const next = addCompany(names, typed);
    const reason = !typed
      ? text.empty
      : next.length === names.length
        ? fill(text.duplicate, { company: typed })
        : next.length > MAX_EXCLUDED_COMPANIES
          ? fill(text.full, { max: String(MAX_EXCLUDED_COMPANIES) })
          : companyNames.safeParse(next).success
            ? null
            : fill(text.tooLong, { max: '100' });
    if (reason) {
      flushSync(() => setRefused(reason));
      // Focus moving to the field reads its reason; where it is there already, it is said.
      if (input() === document.activeElement) say(reason);
      else input()?.focus();
      return;
    }
    change(next, '');
    say(fill(text.added, { company: typed }));
    input()?.focus();
  }

  function remove(at: number) {
    if (readOnly) return;
    flushSync(() => change(names.toSpliced(at, 1), draft));
    say(fill(text.removed, { company: names[at] ?? '' }));
    // Its button went with it: the next one's, else the last one's, else the field.
    const buttons = box.current?.querySelectorAll<HTMLElement>('li button') ?? [];
    (buttons[at] ?? buttons[buttons.length - 1] ?? input())?.focus();
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    // Enter adds what was typed; in an empty field it saves, as Enter does in a form. Not the
    // Enter that ends composing (Safari sends it with keyCode 229, not isComposing).
    if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (!draft.trim()) return;
    event.preventDefault();
    add();
  }

  return (
    <div ref={box} className="col-span-full grid min-w-0 gap-[13px]">
      <Field
        label={text.companies}
        hint={text.companiesHint}
        error={refused ?? (changed && !wrong ? null : error)}
        name={name}
        value={draft}
        readOnly={readOnly}
        autoComplete="off"
        enterKeyHint="done"
        onChange={(event) => {
          if (refused) hush();
          change(names, event.target.value);
        }}
        onKeyDown={onKeyDown}
        action={
          <Button
            type="button"
            variant="outline"
            className="min-h-13"
            disabled={readOnly}
            aria-label={text.addName}
            onClick={add}
          >
            {text.add}
          </Button>
        }
      />
      {names.length > 0 && (
        <ul aria-label={text.listName} className="m-0 flex list-none flex-wrap gap-2 p-0">
          {names.map((company, at) => (
            <li
              key={company}
              // The prototype's `.profile-chip`; 22px corners are its pill at one line, and hold
              // a name of several.
              className="inline-flex min-h-11 max-w-full items-center gap-0.5 rounded-[22px] border border-line bg-surface ps-[15px] text-sm/[1.3] font-[650] text-ink"
            >
              <span className="min-w-0 py-2 wrap-anywhere">{company}</span>
              <Button
                type="button"
                variant="outline"
                size="icon"
                // Over the chip's own edge, so the chip stays 44px.
                className="-my-px -me-px size-11 border-transparent bg-transparent text-ink-soft hover:translate-y-0 hover:border-line hover:bg-paper-deep focus-visible:-outline-offset-2"
                aria-label={fill(text.removeName, { company })}
                aria-disabled={readOnly || undefined}
                onClick={() => remove(at)}
              >
                {text.removeMark}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <p role="status" className="sr-only">
        {spoken}
      </p>
    </div>
  );
}
