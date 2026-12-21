import {
  BatchGetCommand,
  type DynamoDBDocumentClient,
  GetCommand,
  QueryCommand,
  TransactWriteCommand,
} from '@aws-sdk/lib-dynamodb';

type Item = Record<string, unknown>;

/**
 * #551: `usage`, `jobs` and `audit` in memory, for what the daily picks send: gets, queries by a
 * sort key's start, and transactions of conditional puts, applied in one step as DynamoDB does.
 * Anything else throws, so a test never passes on a write it did not check.
 */
export function picksTables() {
  const items = new Map<string, Item>();
  const key = (table: string | undefined, item: Item) =>
    [table, item.userId, item.sk ?? item.jobId ?? item.auditId].join('|');
  const send = async (command: unknown) => {
    // Every call gives way, so runs at the same moment interleave.
    await Promise.resolve();
    if (command instanceof GetCommand) {
      const item = items.get(key(command.input.TableName, command.input.Key as Item));
      return item ? { Item: structuredClone(item) } : {};
    }
    if (command instanceof BatchGetCommand) {
      const Responses = Object.fromEntries(
        Object.entries(command.input.RequestItems ?? {}).map(([table, asked]) => [
          table,
          (asked.Keys ?? []).flatMap((k) => {
            const item = items.get(key(table, k));
            return item ? [structuredClone(item)] : [];
          }),
        ]),
      );
      return { Responses };
    }
    if (command instanceof QueryCommand) {
      const {
        TableName,
        ExpressionAttributeValues: v = {},
        ScanIndexForward,
        Limit,
      } = command.input;
      const found = [...items]
        .filter(([k]) => k.startsWith(`${TableName}|${v[':u']}|${v[':p']}`))
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([, item]) => structuredClone(item));
      if (ScanIndexForward === false) found.reverse();
      return { Items: found.slice(0, Limit) };
    }
    if (command instanceof TransactWriteCommand) {
      const puts = (command.input.TransactItems ?? []).map((write) => {
        if (!write.Put) throw new Error('Only puts are known here');
        return write.Put;
      });
      const keys = puts.map((put) => key(put.TableName, put.Item as Item));
      if (new Set(keys).size !== keys.length) {
        throw Object.assign(new Error('Two operations on one item'), {
          name: 'ValidationException',
        });
      }
      const reasons = puts.map((put, i) => {
        const old = items.get(keys[i] as string);
        const expected = put.ExpressionAttributeValues?.[':expected'];
        const ok =
          put.ConditionExpression === 'attribute_not_exists(userId)'
            ? old === undefined
            : put.ConditionExpression === 'version = :expected' && old?.version === expected;
        return { Code: ok ? 'None' : 'ConditionalCheckFailed' };
      });
      if (reasons.some((reason) => reason.Code !== 'None')) {
        throw Object.assign(new Error('Transaction cancelled'), {
          name: 'TransactionCanceledException',
          CancellationReasons: reasons,
        });
      }
      for (const [i, put] of puts.entries()) {
        items.set(keys[i] as string, structuredClone(put.Item as Item));
      }
      return {};
    }
    throw new Error(`Not known here: ${String(command)}`);
  };
  return {
    client: { send } as unknown as DynamoDBDocumentClient,
    items,
    /** One table's items. */
    of: (table: string) =>
      [...items].filter(([k]) => k.startsWith(`${table}|`)).map(([, item]) => item),
    set: (table: string, item: Item) => void items.set(key(table, item), item),
  };
}
