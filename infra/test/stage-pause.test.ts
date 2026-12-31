import { describe, expect, it } from 'vitest';
// @ts-expect-error a plain script, without types
import { STACK, STATE, stagePause, WEB_STACK } from '../../scripts/stage-pause.mjs';

const LIMITS = {
  ThrottlingRateLimit: 50,
  ThrottlingBurstLimit: 100,
  DetailedMetricsEnabled: false,
};
const MCP = { ThrottlingRateLimit: 10, ThrottlingBurstLimit: 20 };

/** A stand-in for AWS that keeps what the script changes, and every call in order. */
function fakeAws() {
  const world = {
    limits: { defaults: { ...LIMITS } as object, routes: { 'POST /mcp': { ...MCP } } as object },
    rules: { hourly: 'ENABLED', offOnPurpose: 'DISABLED', scans: 'ENABLED' } as Record<
      string,
      string
    >,
    pipes: { p1: 'RUNNING', stoppedOnPurpose: 'STOPPED' } as Record<string, string>,
    mappings: { m1: 'Enabled', offOnPurpose: 'Disabled', stream: 'Enabled' } as Record<
      string,
      string
    >,
    files: { 'home.html': 'app home', 'config.json': 'config' } as Record<string, string>,
    state: undefined as string | undefined,
    waiting: [2, 0, 0, 0],
    fail: '' as string,
    calls: [] as string[],
  };
  const resource = (ResourceType: string, PhysicalResourceId: string) => ({
    ResourceType,
    PhysicalResourceId,
  });
  const aws = (...args: string[]): unknown => {
    const [service, action] = args;
    const arg = (name: string) => args[args.indexOf(name) + 1] as string;
    const call = `${service} ${action}`;
    world.calls.push(call);
    if (world.fail === call) throw new Error(`aws ${call}: AccessDenied`);
    const name = arg('--name');
    switch (call) {
      case 'cloudformation list-stack-resources':
        return {
          StackResourceSummaries:
            arg('--stack-name') === WEB_STACK
              ? [
                  resource('AWS::S3::Bucket', 'site'),
                  resource('AWS::CloudFront::Distribution', 'D'),
                ]
              : [
                  resource('AWS::ApiGatewayV2::Api', 'api'),
                  ...Object.keys(world.rules).map((r) => resource('AWS::Events::Rule', r)),
                  ...Object.keys(world.pipes).map((r) => resource('AWS::Pipes::Pipe', r)),
                  ...Object.keys(world.mappings).map((r) =>
                    resource('AWS::Lambda::EventSourceMapping', r),
                  ),
                  resource('AWS::SQS::Queue', 'crawls'),
                  resource('AWS::SQS::Queue', 'crawls-dlq'),
                ],
        };
      case 'ssm get-parameter':
        if (!world.state) throw new Error('aws ssm get-parameter: ParameterNotFound');
        return { Parameter: { Value: world.state } };
      case 'ssm put-parameter':
        world.state = arg('--value');
        return {};
      case 'ssm delete-parameter':
        world.state = undefined;
        return {};
      case 'apigatewayv2 get-stage':
        return { DefaultRouteSettings: world.limits.defaults, RouteSettings: world.limits.routes };
      case 'apigatewayv2 update-stage':
        world.limits = {
          defaults: JSON.parse(arg('--default-route-settings')),
          routes: JSON.parse(arg('--route-settings')),
        };
        return {};
      case 'events describe-rule':
        return {
          State: world.rules[name],
          ...(name === 'scans' ? {} : { ScheduleExpression: 'rate(1 hour)' }),
        };
      case 'events disable-rule':
        world.rules[name] = 'DISABLED';
        return '';
      case 'events enable-rule':
        world.rules[name] = 'ENABLED';
        return '';
      case 'pipes describe-pipe':
        return { CurrentState: world.pipes[name], DesiredState: world.pipes[name] };
      case 'pipes stop-pipe':
        world.pipes[name] = 'STOPPED';
        return {};
      case 'pipes start-pipe':
        world.pipes[name] = 'RUNNING';
        return {};
      case 'lambda get-event-source-mapping':
        return {
          State: world.mappings[arg('--uuid')],
          EventSourceArn: `arn:aws:${arg('--uuid') === 'stream' ? 'dynamodb' : 'sqs'}:us-east-1:1:x`,
        };
      case 'lambda update-event-source-mapping':
        world.mappings[arg('--uuid')] = args.includes('--enabled') ? 'Enabled' : 'Disabled';
        return {};
      case 'sqs get-queue-attributes':
        expect(arg('--queue-url')).toBe('crawls');
        return { Attributes: { ApproximateNumberOfMessages: String(world.waiting.shift() ?? 0) } };
      case 's3api head-object':
        if (!(arg('--key') in world.files))
          throw new Error('aws s3api head-object: (404) Not Found');
        return {};
      case 's3 cp': {
        const [from, to] = args.slice(2, 4).map((path) => path.replace('s3://site/', ''));
        world.files[to as string] =
          world.files[from as string] ?? (from as string).replace(/.*\//, '');
        return '';
      }
      case 's3 rm':
        delete world.files[(args[2] as string).replace('s3://site/', '')];
        return '';
      case 'cloudfront create-invalidation':
        return {};
      default:
        throw new Error(`Unexpected call: ${call}`);
    }
  };
  const lines: string[] = [];
  const run = stagePause(aws, { log: (line: string) => lines.push(line), sleep: async () => {} });
  return { world, run, lines };
}

const snapshot = ({
  limits,
  rules,
  pipes,
  mappings,
  files,
  state,
}: ReturnType<typeof fakeAws>['world']) =>
  structuredClone({ limits, rules, pipes, mappings, files, state });

describe('scripts/stage-pause.mjs', () => {
  it('stops everything that runs by itself, and shows the launching-soon page', async () => {
    const { world, run } = fakeAws();
    await run.pause();
    expect(world.limits).toEqual({
      defaults: { ...LIMITS, ThrottlingRateLimit: 0, ThrottlingBurstLimit: 0 },
      routes: { 'POST /mcp': { ThrottlingRateLimit: 0, ThrottlingBurstLimit: 0 } },
    });
    expect(world.rules).toEqual({ hourly: 'DISABLED', offOnPurpose: 'DISABLED', scans: 'ENABLED' });
    expect(world.pipes.p1).toBe('STOPPED');
    expect(world.mappings.m1).toBe('Disabled');
    // The catalog's publisher: free, and its stream forgets after 24 hours.
    expect(world.mappings.stream).toBe('Enabled');
    expect(world.files['home.html']).toBe('index.html');
    expect(world.files['config.json']).toBeUndefined();
    expect(world.files['paused/config.json']).toBe('config');
  });

  it('saves what was on before it changes anything, and waits for the queues to empty', async () => {
    const { world, run } = fakeAws();
    await run.pause();
    const changes = world.calls.filter((call) => !/ (get|list|describe|head)-/.test(call));
    expect(changes[0]).toBe('ssm put-parameter');
    const lastRead = world.calls.lastIndexOf('sqs get-queue-attributes');
    expect(world.waiting).toEqual([]);
    expect(world.calls.indexOf('pipes stop-pipe')).toBeGreaterThan(lastRead);
    expect(world.calls.indexOf('lambda update-event-source-mapping')).toBeGreaterThan(lastRead);
  });

  it('puts back exactly what was on: what was off on purpose stays off', async () => {
    const { world, run } = fakeAws();
    const before = snapshot(world);
    await run.pause();
    await run.resume();
    expect(snapshot(world)).toEqual(before);
  });

  it('can be run again after a failure without losing what was on', async () => {
    const { world, run } = fakeAws();
    const before = snapshot(world);
    world.fail = 'pipes stop-pipe';
    await expect(run.pause()).rejects.toThrow('AccessDenied');
    world.fail = '';
    await run.pause();
    await run.pause();
    await run.resume();
    expect(snapshot(world)).toEqual(before);
  });

  it('leaves the readers on while the queues hold work', async () => {
    const { world, run } = fakeAws();
    world.waiting = Array(100).fill(1);
    await expect(run.pause()).rejects.toThrow('still hold work');
    expect(world.pipes.p1).toBe('RUNNING');
    expect(world.mappings.m1).toBe('Enabled');
  });

  it('stops on an AWS error rather than reading it as "not paused"', async () => {
    const { world, run } = fakeAws();
    world.fail = 'ssm get-parameter';
    await expect(run.pause()).rejects.toThrow('AccessDenied');
    await expect(run.resume()).rejects.toThrow('AccessDenied');
    expect(world.calls).toEqual(['ssm get-parameter', 'ssm get-parameter']);
  });

  it('keeps the site a deploy put back while paused', async () => {
    const { world, run } = fakeAws();
    await run.pause();
    world.files = { 'home.html': 'new home', 'config.json': 'new config' };
    await run.resume();
    expect(world.files).toEqual({ 'home.html': 'new home', 'config.json': 'new config' });
  });

  it('works on prod only', () => {
    expect([STACK, WEB_STACK, STATE]).toEqual([
      'jobdeputy-prod-iad',
      'jobdeputy-prod-web',
      '/jobdeputy/jobdeputy-prod-iad/paused',
    ]);
  });
});
