import {
  type PracticeEvent,
  type PracticeQuestion,
  type PracticeRequest,
  practiceEvent,
} from '@jobdeputy/shared/practice';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../auth/index.ts';
import type { ChatProblem } from '../chat/conversation.ts';
import { useChatEndpoint } from '../chat/service.ts';
import { type ChatEndpoint, ChatFailed, readAnswer } from '../chat/stream.ts';
import { ANSWER_LIMIT_MS } from '../chat/use-chat.ts';
import {
  loadPractice,
  newPractice,
  type Practice,
  type PracticeAnswer,
  savePractice,
} from './kept.ts';

/** #1213: where the site has the in-app chat it has practice, beside it (docs/flows/practice.md). */
export function usePracticeEndpoint(): ChatEndpoint | null | undefined {
  const chat = useChatEndpoint();
  return useMemo(() => chat && { ...chat, url: new URL('practice', chat.url).href }, [chat]);
}

export type PracticeStep = PracticeRequest['step'];

/**
 * The answers, with what is in the box as the shown question's: what a person wrote is never thrown
 * away for want of feedback. Feedback on an answer it replaces goes: it is about other words.
 */
function withDraft({ answers, at, draft }: Practice): PracticeAnswer[] {
  const text = draft.trim();
  if (text === '' || text === answers[at]?.text) return answers;
  const all = [...answers];
  all[at] = { text, feedback: {} };
  return all;
}

export interface PracticeState {
  /** This job's; null before it starts. */
  practice: Practice | null;
  /** The step on its way: one at a time. */
  busy: PracticeStep | null;
  /** Why the last step gave nothing, or not all of it. */
  problem: ChatProblem | null;
  /** What stood in the way is put right: it is said no more. */
  settle: () => void;
  start: () => void;
  write: (draft: string) => void;
  /** Feedback on what is in the box; again after a failure too. */
  getFeedback: () => void;
  /** The box again, with the answer in it. */
  change: () => void;
  /** The next question, or the summary after the last; with nothing in the box it is skipped. */
  next: () => void;
  /** Ends early: the summary of what was answered, or nothing if nothing was. */
  end: () => void;
  summarize: () => void;
  /** Forgets it, to start another. */
  clear: () => void;
}

/**
 * One practice of one person for one job. `onEnd` hears how each step ended, with the practice as
 * it is then. A step the person leaves the page under is stopped; what had arrived stays.
 */
export function usePractice(
  endpoint: ChatEndpoint,
  userId: string,
  jobId: string,
  onEnd: (step: PracticeStep, practice: Practice | null, problem: ChatProblem | null) => void,
): PracticeState {
  const auth = useAuth();
  const [practice, setPractice] = useState(() => loadPractice(userId, jobId));
  const [busy, setBusy] = useState<PracticeStep | null>(null);
  const [problem, setProblem] = useState<ChatProblem | null>(null);
  const current = useRef(practice);
  const running = useRef<AbortController | null>(null);
  const ended = useRef(onEnd);
  useEffect(() => {
    ended.current = onEnd;
  });
  useEffect(
    () => () => {
      running.current?.abort();
      running.current = null;
    },
    [],
  );

  const update = useCallback(
    (next: Practice | null) => {
      current.current = next;
      savePractice(userId, jobId, next);
      setPractice(next);
    },
    [userId, jobId],
  );

  const stop = useCallback(() => {
    running.current?.abort();
    running.current = null;
    setBusy(null);
    setProblem(null);
  }, []);

  /** Asks for one step; `take` hears each event, `whole` runs at its end: false if it gave nothing. */
  const run = useCallback(
    async (
      request: PracticeRequest,
      take: (event: PracticeEvent) => void,
      whole: () => boolean,
    ) => {
      if (running.current) return;
      const control = new AbortController();
      running.current = control;
      setBusy(request.step);
      setProblem(null);
      const end = (why: ChatProblem | null) => {
        // Stopped, or left, meanwhile: no longer this step's to end.
        if (running.current !== control) return;
        running.current = null;
        const failed = why ?? (whole() ? null : { code: 'practice-no-answer' });
        setBusy(null);
        setProblem(failed);
        ended.current(request.step, current.current, failed);
      };
      const limit = setTimeout(() => {
        end({ code: 'cut-off' });
        control.abort();
      }, ANSWER_LIMIT_MS);
      try {
        const events = readAnswer(endpoint, {
          accessToken: () => auth.accessToken(),
          body: request,
          read: (value) => practiceEvent.safeParse(value).data,
          minuteLimit: 'practice-minute-limit',
          signal: control.signal,
        });
        for await (const event of events) if (running.current === control) take(event);
        end(null);
      } catch (error) {
        end(error instanceof ChatFailed ? error.problem : { code: 'unknown' });
      } finally {
        clearTimeout(limit);
      }
    },
    [auth, endpoint],
  );

  const start = useCallback(() => {
    const questions: PracticeQuestion[] = [];
    void run(
      { step: 'questions', jobId },
      (event) => {
        if (event.type === 'question') questions.push(event.question);
      },
      // Fewer than asked for is still a practice.
      () => {
        if (questions.length > 0) update(newPractice(jobId, questions));
        return questions.length > 0;
      },
    );
  }, [run, update, jobId]);

  const getFeedback = useCallback(() => {
    const asked = current.current;
    const question = asked?.questions[asked.at];
    const text = asked?.draft.trim();
    if (!asked || !question || !text) return;
    // Replaced at the first words, not before: feedback it had stays if this one gives none.
    const feedback: PracticeAnswer['feedback'] = {};
    let cut: PracticeAnswer['notice'];
    const set = (notice: PracticeAnswer['notice']) => {
      const now = current.current;
      if (!now) return;
      const answers = [...now.answers];
      answers[now.at] = { text, feedback: { ...feedback }, ...(notice ? { notice } : {}) };
      update({ ...now, answers, draft: text, changing: false });
    };
    void run(
      { step: 'feedback', jobId, question, answer: text },
      (event) => {
        if (event.type === 'notice') cut = event.notice;
        if (event.type !== 'part') return;
        feedback[event.part] = (feedback[event.part] ?? '') + event.text;
        // Until its end says it is whole.
        set('partial');
      },
      () => {
        if (Object.keys(feedback).length === 0) return false;
        set(cut);
        return true;
      },
    );
  }, [run, update, jobId]);

  const summarize = useCallback(() => {
    const asked = current.current;
    if (!asked) return;
    const answers = asked.answers.flatMap(({ text }, at) => {
      const question = asked.questions[at];
      return question ? [{ question, answer: text }] : [];
    });
    const points: Practice['points'] = { well: [], work: [] };
    let cut: Practice['notice'];
    const set = (notice: Practice['notice']) => {
      const { notice: _, ...now } = current.current ?? asked;
      update({ ...now, points: { ...points }, ...(notice ? { notice } : {}) });
    };
    void run(
      { step: 'summary', jobId, answers },
      (event) => {
        if (event.type === 'notice') cut = event.notice;
        if (event.type !== 'point') return;
        points[event.list] = [...points[event.list], event.text];
        // Until its end says it is whole.
        set('partial');
      },
      () => {
        if (points.well.length + points.work.length === 0) return false;
        set(cut);
        return true;
      },
    );
  }, [run, update, jobId]);

  const end = useCallback(() => {
    stop();
    const was = current.current;
    if (!was) return;
    const now = { ...was, answers: withDraft(was) };
    if (now.answers.every(({ text }) => text === null)) {
      update(null);
      return;
    }
    update({ ...now, draft: '', changing: false, ended: true });
    summarize();
  }, [stop, update, summarize]);

  const next = useCallback(() => {
    const now = current.current;
    if (!now || running.current) return;
    setProblem(null);
    const written = withDraft(now);
    const answers = written[now.at] ? written : [...written, { text: null, feedback: {} }];
    if (now.at < now.questions.length - 1) {
      update({ ...now, answers, at: now.at + 1, draft: '', changing: false });
      return;
    }
    update({ ...now, answers, draft: '', changing: false });
    end();
  }, [update, end]);

  return {
    practice,
    busy,
    problem,
    settle: () => setProblem(null),
    start,
    write: (draft) => {
      if (current.current) update({ ...current.current, draft });
    },
    getFeedback,
    change: () => {
      const now = current.current;
      if (!now || running.current) return;
      setProblem(null);
      update({ ...now, draft: now.answers[now.at]?.text ?? '', changing: true });
    },
    next,
    end,
    summarize,
    clear: () => {
      stop();
      update(null);
    },
  };
}
