import { type DynamoDBDocumentClient, GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';

/**
 * #452: a table in memory that applies a conditional update as DynamoDB does, in one step, for
 * the few expressions the lane's writes use (`SET`, `REMOVE`; `attribute_exists`,
 * `attribute_not_exists`, `attribute_type` (`S`, `N`), `=`, `<`, `<=`, `>`, `AND`, `OR`, `NOT`,
 * brackets). Each call first waits
 * `latency(kind)` ms on the timers, so runners that share it interleave their reads and writes as
 * they would over the network. Anything else it is sent throws, so a test never passes on a
 * write it did not check.
 */
export function laneTable(latency: (kind: 'read' | 'write') => number = () => 0) {
  const items = new Map<string, Record<string, unknown>>();
  const counts = { reads: 0, writes: 0, failed: 0 };
  const send = async (command: unknown) => {
    const kind = command instanceof GetCommand ? 'read' : 'write';
    await new Promise((done) => setTimeout(done, latency(kind)));
    if (command instanceof GetCommand) {
      counts.reads += 1;
      const item = items.get(String(command.input.Key?.boardKey));
      return item ? { Item: { ...item } } : {};
    }
    if (command instanceof UpdateCommand) {
      counts.writes += 1;
      const input = command.input;
      const key = String(input.Key?.boardKey);
      const item = { ...(items.get(key) ?? { boardKey: key }) };
      const names = input.ExpressionAttributeNames ?? {};
      const values = input.ExpressionAttributeValues ?? {};
      if (input.ConditionExpression !== undefined) {
        const exists = items.has(key);
        if (!evaluate(input.ConditionExpression, exists ? item : {}, names, values)) {
          counts.failed += 1;
          const error = new Error('The conditional request failed');
          error.name = 'ConditionalCheckFailedException';
          throw error;
        }
      }
      apply(String(input.UpdateExpression), item, names, values);
      items.set(key, item);
      return { Attributes: { ...item } };
    }
    throw new Error(`The lane table does not take ${String(command)}`);
  };
  return { client: { send } as unknown as DynamoDBDocumentClient, items, counts };
}

function apply(
  expression: string,
  item: Record<string, unknown>,
  names: Record<string, string>,
  values: Record<string, unknown>,
) {
  const parts = expression.split(/\s(?=SET |REMOVE )/);
  for (const part of parts) {
    const [verb, rest = ''] = [part.slice(0, part.indexOf(' ')), part.slice(part.indexOf(' ') + 1)];
    for (const clause of rest.split(',').map((c) => c.trim())) {
      if (verb === 'SET') {
        const [path, value] = clause.split(' = ');
        item[name(path, names)] = values[String(value)];
      } else if (verb === 'REMOVE') {
        delete item[name(clause, names)];
      } else throw new Error(`The lane table does not take ${verb}`);
    }
  }
}

function name(path: string | undefined, names: Record<string, string>): string {
  const found = path === undefined ? undefined : names[path];
  if (found === undefined) throw new Error(`Not a #name: ${path}`);
  return found;
}

/** `a OR b`, `a AND b`, `(…)`, a function or a comparison, by recursive descent. */
function evaluate(
  expression: string,
  item: Record<string, unknown>,
  names: Record<string, string>,
  values: Record<string, unknown>,
): boolean {
  const tokens = expression.match(/\(|\)|<=|<|>|=|[#:\w]+/g) ?? [];
  let at = 0;
  const next = () => tokens[at++];
  const peek = () => tokens[at];
  const operand = (token: string | undefined) =>
    token?.startsWith(':') ? values[token] : item[name(token, names)];
  const or = (): boolean => {
    let result = and();
    while (peek() === 'OR') {
      next();
      result = and() || result;
    }
    return result;
  };
  const and = (): boolean => {
    let result = not();
    while (peek() === 'AND') {
      next();
      result = not() && result;
    }
    return result;
  };
  const not = (): boolean => {
    if (peek() !== 'NOT') return term();
    next();
    return !not();
  };
  const term = (): boolean => {
    const token = next();
    if (token === 'attribute_type') {
      next();
      const value = item[name(next(), names)];
      const type = values[String(next())];
      next();
      if (type === 'N') return typeof value === 'number';
      if (type === 'S') return typeof value === 'string';
      throw new Error(`The lane table does not take the type ${String(type)}`);
    }
    if (token === '(') {
      const result = or();
      if (next() !== ')') throw new Error(`Unbalanced: ${expression}`);
      return result;
    }
    if (token === 'attribute_exists' || token === 'attribute_not_exists') {
      next();
      const there = item[name(next(), names)] !== undefined;
      next();
      return token === 'attribute_exists' ? there : !there;
    }
    const left = operand(token);
    const op = next();
    const right = operand(next());
    if (left === undefined || right === undefined || typeof left !== typeof right) return false;
    const [a, b] = [left as string | number, right as string | number];
    if (op === '=') return a === b;
    if (op === '<') return a < b;
    if (op === '<=') return a <= b;
    if (op === '>') return a > b;
    throw new Error(`The lane table does not take ${op}`);
  };
  const result = or();
  if (at !== tokens.length) throw new Error(`Not read to the end: ${expression}`);
  return result;
}
