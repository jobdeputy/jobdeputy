import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import {
  BatchGetCommand,
  GetCommand,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { checkExpressions } from './dynamo-rules.js';

type Item = Record<string, unknown>;
interface Expressions {
  ExpressionAttributeNames?: Record<string, string> | undefined;
  ExpressionAttributeValues?: Record<string, unknown> | undefined;
}

/**
 * An in-memory jobs table that carries out the expressions the repositories send (the part of
 * DynamoDB's language they use), so a test can follow one job through several writers and see what
 * is stored, not which words were sent. An expression DynamoDB would refuse is refused here too
 * (`checkExpressions`). Puts of other tables (the audit) are kept in `others`.
 */
export function fakeJobs(table = 'Jobs') {
  const items = new Map<string, Item>();
  const others: Item[] = [];
  const key = (k: Item) => `${k.userId}|${k.jobId}`;

  const names = (path: string, e: Expressions) =>
    path.split('.').map((part) => {
      const name = part.startsWith('#') ? e.ExpressionAttributeNames?.[part] : part;
      if (name === undefined) throw new Error(`No name ${part}`);
      return name;
    });
  const read = (item: Item | undefined, path: string[]): unknown =>
    path.reduce<unknown>((at, part) => (at as Item | undefined)?.[part], item);
  const operand = (item: Item | undefined, word: string, e: Expressions) => {
    if (!word.startsWith(':')) return read(item, names(word, e));
    if (!e.ExpressionAttributeValues || !(word in e.ExpressionAttributeValues)) {
      throw new Error(`No value ${word}`);
    }
    return e.ExpressionAttributeValues[word];
  };

  /** AND, OR, brackets, `attribute_exists`, `attribute_not_exists` and comparisons. */
  function holds(item: Item | undefined, expression: string | undefined, e: Expressions): boolean {
    if (!expression) return true;
    const words =
      expression.match(/attribute_(?:not_)?exists\([^)]+\)|<>|<=|[()=]|[#:\w.]+/g) ?? [];
    let at = 0;
    const one = (): boolean => {
      const word = words[at++] as string;
      if (word === '(') {
        const inner = any();
        at++;
        return inner;
      }
      const exists = /^attribute_(not_)?exists\(([^)]+)\)$/.exec(word);
      if (exists) {
        return (read(item, names(exists[2] as string, e)) === undefined) === (exists[1] === 'not_');
      }
      const left = operand(item, word, e);
      const sign = words[at++];
      const right = operand(item, words[at++] as string, e);
      if (sign === '=') return left !== undefined && left === right;
      if (sign === '<>') return left !== right;
      if (sign === '<=') return left !== undefined && String(left) <= String(right);
      throw new Error(`Unknown sign ${sign}`);
    };
    const all = (): boolean => {
      let ok = one();
      while (words[at] === 'AND') {
        at++;
        ok = one() && ok;
      }
      return ok;
    };
    const any = (): boolean => {
      let ok = all();
      while (words[at] === 'OR') {
        at++;
        ok = all() || ok;
      }
      return ok;
    };
    return any();
  }

  function change(item: Item, expression: string, e: Expressions): void {
    const before = structuredClone(item);
    const at = (path: string) => {
      const parts = names(path, e);
      const last = parts.pop() as string;
      return { holder: read(item, parts) as Item, last };
    };
    for (const [, verb, rest] of expression.matchAll(
      /(SET|REMOVE|ADD|DELETE) (.+?)(?= (?:SET|REMOVE|ADD|DELETE) |$)/g,
    )) {
      for (const part of (rest as string).split(/, (?![^(]*\))/)) {
        if (verb === 'SET') {
          const [path, value] = part.split(' = ') as [string, string];
          const missing = /^if_not_exists\((.+), (.+)\)$/.exec(value);
          const { holder, last } = at(path);
          holder[last] = missing
            ? (operand(before, missing[1] as string, e) ?? operand(before, missing[2] as string, e))
            : operand(before, value, e);
        } else if (verb === 'REMOVE') {
          const { holder, last } = at(part);
          if (holder) delete holder[last];
        } else {
          const [path, value] = part.split(' ') as [string, string];
          const { holder, last } = at(path);
          const given = operand(before, value, e) as Set<string>;
          const was = (holder[last] as Set<string> | undefined) ?? new Set<string>();
          const now =
            verb === 'ADD'
              ? new Set([...was, ...given])
              : new Set([...was].filter((each) => !given.has(each)));
          if (now.size > 0) holder[last] = now;
          else delete holder[last];
        }
      }
    }
  }

  function update(input: UpdateCommand['input']) {
    const id = key(input.Key as Item);
    const was = items.get(id);
    if (!holds(was, input.ConditionExpression, input)) {
      throw Object.assign(new Error('The conditional request failed'), {
        name: 'ConditionalCheckFailedException',
        ...(was && input.ReturnValuesOnConditionCheckFailure ? { Item: was } : {}),
      });
    }
    const now = was ? structuredClone(was) : { ...(input.Key as Item) };
    change(now, input.UpdateExpression as string, input);
    items.set(id, now);
    const given =
      input.ReturnValues === 'ALL_NEW'
        ? now
        : input.ReturnValues === 'ALL_OLD'
          ? was
          : input.ReturnValues === 'UPDATED_OLD' && was
            ? // Only what this write names, as DynamoDB: a reader of another field sees nothing.
              Object.fromEntries(
                Object.entries(was).filter(([name]) =>
                  Object.values(input.ExpressionAttributeNames ?? {}).includes(name),
                ),
              )
            : undefined;
    return { Attributes: given && structuredClone(given) };
  }

  const client = {
    send: async (cmd: unknown) => {
      const { input: sent } = cmd as { input: Record<string, unknown> };
      checkExpressions(sent);
      for (const write of (sent.TransactItems as Record<string, object>[] | undefined) ?? []) {
        for (const each of Object.values(write)) checkExpressions(each);
      }
      if (cmd instanceof GetCommand) {
        return { Item: structuredClone(items.get(key(cmd.input.Key as Item))) };
      }
      if (cmd instanceof UpdateCommand) return update(cmd.input);
      if (cmd instanceof PutCommand) {
        items.set(key(cmd.input.Item as Item), structuredClone(cmd.input.Item as Item));
        return {};
      }
      if (cmd instanceof BatchGetCommand) {
        const keys = cmd.input.RequestItems?.[table]?.Keys ?? [];
        return {
          Responses: {
            [table]: keys.flatMap((k) => structuredClone(items.get(key(k as Item)) ?? [])),
          },
        };
      }
      if (cmd instanceof QueryCommand) {
        const { input } = cmd;
        const user = input.ExpressionAttributeValues?.[':u'];
        const after = input.ExclusiveStartKey?.jobId as string | undefined;
        const mine = [...items.values()]
          .filter((i) => i.userId === user && (after === undefined || String(i.jobId) > after))
          .sort((a, b) => (String(a.jobId) < String(b.jobId) ? -1 : 1));
        const page = mine.slice(0, input.Limit ?? mine.length);
        return {
          Items: page.filter((i) => holds(i, input.FilterExpression, input)),
          ...(page.length < mine.length
            ? { LastEvaluatedKey: { userId: user, jobId: page.at(-1)?.jobId } }
            : {}),
        };
      }
      if (cmd instanceof TransactWriteCommand) {
        const writes = cmd.input.TransactItems ?? [];
        const Codes = writes.map((w) =>
          w.Update &&
          !holds(items.get(key(w.Update.Key as Item)), w.Update.ConditionExpression, w.Update)
            ? 'ConditionalCheckFailed'
            : 'None',
        );
        if (Codes.includes('ConditionalCheckFailed')) {
          throw Object.assign(new Error('Transaction cancelled'), {
            name: 'TransactionCanceledException',
            CancellationReasons: Codes.map((Code) => ({ Code })),
          });
        }
        for (const w of writes) {
          if (w.Update) update(w.Update as UpdateCommand['input']);
          if (w.Put) others.push(structuredClone(w.Put.Item as Item));
        }
        return {};
      }
      throw new Error(`Unsupported command ${String(cmd)}`);
    },
  } as unknown as DynamoDBDocumentClient;

  return {
    client,
    others,
    get: (userId: string, jobId: string) => items.get(`${userId}|${jobId}`),
    put: (item: Item) => items.set(key(item), structuredClone(item)),
    /** DynamoDB's expiry: every item whose `ttl` has passed goes. */
    expire: (now: Date) => {
      for (const [id, item] of items) {
        if (typeof item.ttl === 'number' && item.ttl * 1000 <= now.getTime()) items.delete(id);
      }
    },
  };
}
