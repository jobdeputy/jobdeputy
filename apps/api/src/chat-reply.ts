import { setTimeout as sleep } from 'node:timers/promises';
import type { ChatEvent, ChatTurn, ChatUsage } from '@jobdeputy/shared/chat';

/** What a reply may say. `usage` is the count so far: the last one ends the answer. */
export type ReplyEvent =
  | Extract<ChatEvent, { type: 'text' }>
  | { type: 'notice'; notice: 'partial' | 'cut_short' }
  | { type: 'usage'; usage: ChatUsage };

export interface ReplyRequest {
  userId: string;
  message: string;
  conversation: ChatTurn[];
  /** Aborted when the message's time is up or the stream broke: stop all work. */
  signal: AbortSignal;
}

/** Writes the reply to one message, already checked and counted. */
export type ReplyRunner = (request: ReplyRequest) => AsyncIterable<ReplyEvent>;

const NOT_READY = ['The chat ', 'is not ', 'ready ', 'yet.'];
export const NOT_READY_PAUSE_MS = 300;

/**
 * #857 slice 2a: a fixed sentence in place of a model's reply, in chunks with pauses between them,
 * so the integration test can tell a stream from a whole answer. Slice 2b replaces it.
 */
export const notReadyReply: ReplyRunner = async function* ({ signal }) {
  for (const [i, text] of NOT_READY.entries()) {
    if (i > 0) await sleep(NOT_READY_PAUSE_MS, undefined, { signal });
    yield { type: 'text', text };
  }
};
