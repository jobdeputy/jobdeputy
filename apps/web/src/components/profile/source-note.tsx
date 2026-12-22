import { SparkIcon } from '@/components/icons.tsx';
import { copy, fill } from '@/copy/index.ts';
import type { AssistantSave } from '@/lib/api/saved-by.ts';

const text = copy.profilePage.source;

/**
 * #674: says where something on the Profile came from, when it wasn't typed by the person here:
 * read from their résumé, or saved last by an assistant (with the day). A note beside what is
 * saved, never a reason to trust it more: Edit or Remove sits next to it.
 */
export function SourceNote({
  from,
  assistant,
}: {
  from?: 'resume';
  assistant?: AssistantSave | undefined;
}) {
  if (!from && !assistant) return null;
  const words = assistant
    ? fill(text.assistant, { name: assistant.name, day: dayOf(assistant.at) })
    : text.resume;
  return (
    <p className="m-0 inline-flex w-fit max-w-full items-center gap-1.5 rounded-full border border-line bg-paper px-2.5 py-1 text-xs font-[650] text-muted-foreground">
      <SparkIcon className="size-3.5 shrink-0" />
      <span className="min-w-0 wrap-anywhere">{words}</span>
    </p>
  );
}

/** "Dec 20": the day an assistant saved, in the copy's language. */
function dayOf(at: string): string {
  const day = new Date(at);
  if (Number.isNaN(day.getTime())) return '';
  return new Intl.DateTimeFormat(copy.locale, { month: 'short', day: 'numeric' }).format(day);
}
