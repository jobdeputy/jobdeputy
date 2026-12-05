import {
  type AutoApplyRepository,
  type Questions,
  type QuestionsRepository,
  VersionConflictError,
} from '@jobdeputy/db';
import {
  cleanQuestion,
  entryBytes,
  type HttpResponse,
  json,
  MAX_QUESTIONS,
  type NewAnswersInput,
  type NewAnswersResult,
  problem,
  QUESTIONS_MAX_BYTES,
  type QuestionsInput,
  questionAnswer,
  questionKey,
  type SavedQuestion,
} from '@jobdeputy/shared';
import { AGENT_PLATFORMS, isAgentPlatform } from '@jobdeputy/shared/grants';
import { ulid } from 'ulid';
import { refuseWritesWhileDeleting } from './account-guard.js';
import type { UserAudit } from './audited.js';
import type { AgentWrite } from './authorize.js';

/**
 * #119: the person's own answers to questions beyond the profile (`users` → `QUESTIONS`). Never
 * logged, and audited only by how many: an answer may say more than the person means to keep in
 * a history.
 */
export interface QuestionsDeps {
  questions: Pick<QuestionsRepository, 'get' | 'save'>;
  audit: UserAudit;
  now: () => Date;
  /** #273: an assistant's add (save_answers): `entries` alone, its grant's day count and guard. */
  addForAgent?: (write: AgentAnswersWrite) => Promise<Questions>;
  /** #273: an agent's add is refused while the account is being deleted (it skips the route). */
  isBeingDeleted?: (userId: string) => Promise<boolean>;
  /**
   * #248 (0028): the person's edit of a saved answer (changed or removed; an added one is not an
   * edit) resets every assistant's auto-apply streak.
   */
  autoApply?: Pick<AutoApplyRepository, 'markPersonEdit'>;
}

/** What an assistant's add writes: every entry after it, `added` of them new. */
export interface AgentAnswersWrite {
  userId: string;
  at: Date;
  current: Questions | undefined;
  entries: SavedQuestion[];
  added: number;
  audit: ReturnType<UserAudit>;
  agent: AgentWrite;
}

const ENTITY = { type: 'questions', id: 'QUESTIONS' };

/** Tries of an add over a save made meanwhile (another tab, the extension). */
const ADD_TRIES = 3;

function viewOf(item: Questions | undefined): { version: number; entries: SavedQuestion[] } {
  return item ? { version: item.version, entries: item.entries } : { version: 0, entries: [] };
}

export async function readQuestions(userId: string, deps: QuestionsDeps): Promise<HttpResponse> {
  return json(200, viewOf(await deps.questions.get(userId)));
}

/** `PUT /me/questions`: every entry as the web app has it now; a version conflict is a 409. */
export async function saveQuestions(
  userId: string,
  input: QuestionsInput,
  deps: QuestionsDeps,
  requestId: string,
): Promise<HttpResponse> {
  const current = viewOf(await deps.questions.get(userId));
  // A save over a version changed meanwhile is a conflict first (its entries may be gone since).
  if (input.version !== current.version) throw new VersionConflictError(current.version);
  const byId = new Map(current.entries.map((entry) => [entry.id, entry]));
  if (input.entries.some((entry) => entry.id && !byId.has(entry.id))) {
    return problem(400, 'Unknown question', {
      detail: 'An entry sent is not one of the saved questions.',
      code: 'unknown-question',
      requestId,
    });
  }
  if (input.entries.reduce((sum, entry) => sum + entryBytes(entry), 0) > QUESTIONS_MAX_BYTES) {
    return problem(422, 'Questions too long', {
      detail: 'Your questions and answers are too long to save together. Shorten or remove some.',
      code: 'questions-too-large',
      requestId,
    });
  }
  const savedAt = deps.now().toISOString();
  const entries = input.entries.map((entry): SavedQuestion => {
    const kept = entry.id ? byId.get(entry.id) : undefined;
    // Unchanged keeps its time: "saved" says when the person last changed it.
    if (kept && kept.question === entry.question && kept.answer === entry.answer) return kept;
    return { id: kept?.id ?? ulid(), question: entry.question, answer: entry.answer, savedAt };
  });
  // Nothing changed: no new version, so another tab's save isn't refused for nothing.
  if (
    entries.length === current.entries.length &&
    entries.every((entry, index) => entry === current.entries[index])
  ) {
    return json(200, current);
  }
  // #248: an answer changed or removed (not only added): before the write, so it never lands
  // without resetting the streaks.
  const kept = new Set(entries);
  if (current.entries.some((entry) => !kept.has(entry))) {
    await deps.autoApply?.markPersonEdit(userId);
  }
  const saved = await deps.questions.save(
    userId,
    { entries },
    input.version,
    deps.audit('questions.saved', ENTITY, 'Your questions saved', {
      version: input.version + 1,
      count: entries.length,
    }),
  );
  return json(200, viewOf(saved));
}

/**
 * `POST /me/questions/answers`: adds the questions not saved yet (matched by `questionKey`),
 * never changing one that is; past `MAX_QUESTIONS`, the rest are said as `full`. At the version
 * read, tried again over a save made meanwhile. #273: also an assistant's add (save_answers),
 * through `addForAgent`, the audit naming it.
 */
export async function addAnswers(
  userId: string,
  input: NewAnswersInput,
  deps: QuestionsDeps,
  requestId: string,
  agent?: AgentWrite,
): Promise<HttpResponse> {
  if (agent) {
    // The route refuses writes while the account is being deleted; an agent calls this directly.
    if (!deps.addForAgent || !deps.isBeingDeleted) {
      throw new Error('addAnswers: an agent needs addForAgent and isBeingDeleted');
    }
    const blocked = await refuseWritesWhileDeleting(
      'POST /me/questions/answers',
      userId,
      deps.isBeingDeleted,
      requestId,
    );
    if (blocked) return blocked;
  }
  for (let tries = 1; ; tries += 1) {
    const item = await deps.questions.get(userId);
    const current = viewOf(item);
    const known = new Set(current.entries.map((entry) => questionKey(entry.question)));
    const added: SavedQuestion[] = [];
    const result: Omit<NewAnswersResult, 'version' | 'entries'> = {
      skipped: [],
      full: [],
      invalid: [],
    };
    const at = deps.now();
    const savedAt = at.toISOString();
    let bytes = current.entries.reduce((sum, entry) => sum + entryBytes(entry), 0);
    for (const sent of input.answers) {
      const parsed = questionAnswer.safeParse(sent);
      if (!parsed.success) {
        result.invalid.push(sent.question);
        continue;
      }
      // Saved as asked, without the form's marks; said back as sent.
      const { answer } = parsed.data;
      const question = cleanQuestion(parsed.data.question);
      const key = questionKey(question);
      const size = entryBytes({ question, answer });
      if (known.has(key)) result.skipped.push(sent.question);
      else if (
        current.entries.length + added.length >= MAX_QUESTIONS ||
        bytes + size > QUESTIONS_MAX_BYTES
      ) {
        result.full.push(sent.question);
      } else {
        known.add(key);
        bytes += size;
        added.push({ id: ulid(), question, answer, savedAt });
      }
    }
    if (added.length === 0) return json(200, { ...current, ...result } satisfies NewAnswersResult);
    const entries = [...current.entries, ...added];
    const count = `${added.length} ${added.length === 1 ? 'answer' : 'answers'}`;
    try {
      const saved =
        agent && deps.addForAgent
          ? await deps.addForAgent({
              userId,
              at,
              current: item,
              entries,
              added: added.length,
              audit: deps.audit(
                'questions.added',
                ENTITY,
                `${count} saved by ${agentName(agent)}`,
                {
                  version: current.version + 1,
                  count: added.length,
                  client: 'mcp',
                  platform: agent.platform,
                  grantId: agent.grantId,
                },
              ),
              agent,
            })
          : await deps.questions.save(
              userId,
              { entries },
              current.version,
              deps.audit('questions.added', ENTITY, `${count} saved from a form`, {
                version: current.version + 1,
                count: added.length,
              }),
            );
      return json(200, { ...viewOf(saved), ...result } satisfies NewAnswersResult);
    } catch (error) {
      if (!(error instanceof VersionConflictError)) throw error;
      // Still busy: the add reads afresh itself, so the client only needs to try again.
      if (tries >= ADD_TRIES) {
        return problem(409, 'Try again', {
          detail:
            'Your questions were being saved elsewhere at the same moment. Nothing was changed; please try again.',
          code: 'try-again',
          requestId,
        });
      }
      // A moment apart, so two adds at once don't keep meeting.
      await new Promise((resolve) => setTimeout(resolve, 20 + Math.random() * 80));
    }
  }
}

/** The assistant's name for the audit ("Claude"), else a plain one. */
function agentName(agent: AgentWrite): string {
  return isAgentPlatform(agent.platform) ? AGENT_PLATFORMS[agent.platform].name : 'an assistant';
}
