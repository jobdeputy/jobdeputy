#!/usr/bin/env node
// Pauses prod before launch, and turns it back on (docs/runbooks/pause-prod.md). Nothing is deleted:
// the tables, files, sign-ins and stacks stay. What stops is what runs, and so costs, by itself.
//
//   node scripts/stage-pause.mjs status --profile jobdeputy-prod-iad
//   node scripts/stage-pause.mjs pause  --profile jobdeputy-prod-iad
//   node scripts/stage-pause.mjs resume --profile jobdeputy-prod-iad
//
// pause:  the API refuses every call (limit 0), the schedules stop, the queues empty, then the pipes
//         and the queue readers stop, and the site's home page becomes apps/web/launching-soon.
// resume: the same, backwards, to exactly what was on before.
//
// What was on is saved in SSM (/jobdeputy/<stack>/paused) before the first change, so either command
// can be run again after a failure. Any AWS error stops it. Maintainers only.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const STACK = 'jobdeputy-prod-iad';
export const WEB_STACK = 'jobdeputy-prod-web';
export const STATE = `/jobdeputy/${STACK}/paused`;
const PAGE_DIR = fileURLToPath(new URL('../apps/web/launching-soon/', import.meta.url));
/** The site's own files that change while paused; kept under BACKUP in the same bucket. */
const SITE_FILES = ['home.html', 'config.json'];
const BACKUP = 'paused/';
const CSS = 'launching-soon.css';

/** `aws` with its JSON answer; throws with AWS's own words on any failure. */
export function awsCli(profile) {
  return (...args) => {
    const all = [...args, '--region', 'us-east-1', '--output', 'json', '--no-cli-pager'];
    if (profile) all.push('--profile', profile);
    try {
      const out = execFileSync('aws', all, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      return out.trim().startsWith('{') || out.trim().startsWith('[') ? JSON.parse(out) : out;
    } catch (error) {
      throw new Error(`aws ${args.slice(0, 2).join(' ')}: ${error.stderr || error.message}`);
    }
  };
}

const sleepFor = (ms) => new Promise((done) => setTimeout(done, ms));

/** The value, or undefined when AWS says it isn't there; any other error is thrown. */
function unlessMissing(read) {
  try {
    return read();
  } catch (error) {
    if (/ParameterNotFound|NoSuchKey|Not Found|\(404\)/.test(error.message)) return undefined;
    throw error;
  }
}

export function stagePause(aws, { log = console.log, sleep = sleepFor, drainMinutes = 10 } = {}) {
  const resources = (stack) =>
    aws('cloudformation', 'list-stack-resources', '--stack-name', stack).StackResourceSummaries;
  const ids = (all, type) =>
    all.filter((r) => r.ResourceType === type).map((r) => r.PhysicalResourceId);
  const one = (all, type) => {
    const found = ids(all, type);
    if (found.length !== 1) throw new Error(`Expected one ${type}, found ${found.length}.`);
    return found[0];
  };
  const saved = () => {
    const answer = unlessMissing(() => aws('ssm', 'get-parameter', '--name', STATE));
    return answer && JSON.parse(answer.Parameter.Value);
  };
  const setLimits = (api, limits) =>
    aws(
      'apigatewayv2',
      'update-stage',
      '--api-id',
      api,
      '--stage-name',
      '$default',
      '--default-route-settings',
      JSON.stringify(limits.defaults),
      '--route-settings',
      JSON.stringify(limits.routes),
    );
  const pipe = (name) => aws('pipes', 'describe-pipe', '--name', name);
  const mapping = (uuid) => aws('lambda', 'get-event-source-mapping', '--uuid', uuid);

  /** Repeats `check` until it is true; `what` names what never happened. */
  async function until(check, what, tries = 60, wait = 5000) {
    for (let n = 0; n < tries; n++) {
      if (check()) return;
      await sleep(wait);
    }
    throw new Error(`${what} Run the same command again to continue.`);
  }

  function site() {
    const all = resources(WEB_STACK);
    const bucket = one(all, 'AWS::S3::Bucket');
    const key = (name) => `s3://${bucket}/${name}`;
    return {
      has: (name) =>
        unlessMissing(() => aws('s3api', 'head-object', '--bucket', bucket, '--key', name)) !==
        undefined,
      copy: (from, to) => aws('s3', 'cp', key(from), key(to), '--only-show-errors'),
      upload: (file, to, type) =>
        aws(
          's3',
          'cp',
          `${PAGE_DIR}${file}`,
          key(to),
          '--content-type',
          type,
          '--only-show-errors',
        ),
      remove: (name) => aws('s3', 'rm', key(name), '--only-show-errors'),
      refresh: () =>
        aws(
          'cloudfront',
          'create-invalidation',
          '--distribution-id',
          one(all, 'AWS::CloudFront::Distribution'),
          '--paths',
          '/*',
        ),
    };
  }

  /** What is on now: only this is turned on again by resume. */
  function readState() {
    const all = resources(STACK);
    const api = one(all, 'AWS::ApiGatewayV2::Api');
    const stage = aws('apigatewayv2', 'get-stage', '--api-id', api, '--stage-name', '$default');
    const rules = ids(all, 'AWS::Events::Rule').filter((name) => {
      const rule = aws('events', 'describe-rule', '--name', name);
      return rule.ScheduleExpression && rule.State === 'ENABLED';
    });
    const pipes = ids(all, 'AWS::Pipes::Pipe').filter((n) => pipe(n).DesiredState === 'RUNNING');
    // Only the readers of queues: each asks SQS for work all day, which is what costs. The catalog's
    // publisher reads a table's stream, at no charge, and stays on: a stream keeps a change for 24
    // hours only, so jobs that expire during a longer pause would stay in the search files for good.
    const mappings = ids(all, 'AWS::Lambda::EventSourceMapping').filter((uuid) => {
      const { State, EventSourceArn } = mapping(uuid);
      return State === 'Enabled' && EventSourceArn.includes(':sqs:');
    });
    const limits = { defaults: stage.DefaultRouteSettings, routes: stage.RouteSettings ?? {} };
    return { api, limits, rules, pipes, mappings };
  }

  async function pause() {
    let state = saved();
    if (state) log('A pause was started before: continuing it.');
    else {
      state = readState();
      const { rate, on } = {
        rate: state.limits.defaults?.ThrottlingRateLimit,
        on: Math.min(state.rules.length, state.pipes.length, state.mappings.length),
      };
      if (!rate || on === 0) {
        throw new Error('Prod is already partly off, and nothing says what was on. Stopping.');
      }
      aws(
        'ssm',
        'put-parameter',
        '--name',
        STATE,
        '--type',
        'String',
        '--value',
        JSON.stringify(state),
      );
      log(`Saved what is on now in ${STATE}.`);
    }

    // The page first: from here on a visitor is told, rather than shown a sign-in that fails.
    const web = site();
    for (const name of SITE_FILES) {
      if (!web.has(BACKUP + name)) web.copy(name, BACKUP + name);
    }
    web.upload(CSS, CSS, 'text/css');
    web.upload('index.html', 'home.html', 'text/html');
    web.remove('config.json');
    web.refresh();
    log('Site: the launching-soon page is up, and sign-in is closed.');

    const closed = (limits) => ({ ...limits, ThrottlingBurstLimit: 0, ThrottlingRateLimit: 0 });
    setLimits(state.api, {
      defaults: closed(state.limits.defaults),
      routes: Object.fromEntries(
        Object.entries(state.limits.routes).map(([route, limits]) => [route, closed(limits)]),
      ),
    });
    log('API: refuses every call.');
    for (const name of state.rules) aws('events', 'disable-rule', '--name', name);
    log(`Schedules: ${state.rules.length} off.`);

    // Work already accepted finishes before its readers stop: three empty reads in a row, because a
    // pipe can still be carrying a change from a table to its queue.
    const queues = ids(resources(STACK), 'AWS::SQS::Queue').filter(
      (url) => !/dlq|failures/.test(url),
    );
    const waiting = () =>
      queues.reduce((sum, url) => {
        const { Attributes: a } = aws(
          'sqs',
          'get-queue-attributes',
          '--queue-url',
          url,
          '--attribute-names',
          'ApproximateNumberOfMessages',
          'ApproximateNumberOfMessagesNotVisible',
          'ApproximateNumberOfMessagesDelayed',
        );
        return sum + Object.values(a).reduce((x, y) => x + Number(y), 0);
      }, 0);
    let empty = 0;
    await until(
      () => {
        empty = waiting() === 0 ? empty + 1 : 0;
        return empty >= 3;
      },
      'The queues still hold work.',
      drainMinutes * 4,
      15000,
    );
    log(`Queues: ${queues.length} empty.`);

    for (const name of state.pipes) {
      if (pipe(name).DesiredState === 'RUNNING') aws('pipes', 'stop-pipe', '--name', name);
    }
    for (const uuid of state.mappings) {
      if (mapping(uuid).State === 'Enabled') {
        aws('lambda', 'update-event-source-mapping', '--uuid', uuid, '--no-enabled');
      }
    }
    await until(
      () =>
        state.pipes.every((name) => pipe(name).CurrentState === 'STOPPED') &&
        state.mappings.every((uuid) => mapping(uuid).State === 'Disabled'),
      'Some pipes or queue readers have not stopped.',
    );
    log(`Pipes: ${state.pipes.length} stopped. Queue readers: ${state.mappings.length} off.`);
    log('Prod is paused. Nothing was deleted.');
  }

  async function resume() {
    const state = saved();
    if (!state) {
      log('Prod is not paused: nothing to turn on.');
      return;
    }
    for (const uuid of state.mappings) {
      if (mapping(uuid).State !== 'Enabled') {
        aws('lambda', 'update-event-source-mapping', '--uuid', uuid, '--enabled');
      }
    }
    for (const name of state.pipes) {
      if (pipe(name).DesiredState !== 'RUNNING') aws('pipes', 'start-pipe', '--name', name);
    }
    await until(
      () =>
        state.pipes.every((name) => pipe(name).CurrentState === 'RUNNING') &&
        state.mappings.every((uuid) => mapping(uuid).State === 'Enabled'),
      'Some pipes or queue readers have not started.',
    );
    log(`Pipes: ${state.pipes.length} running. Queue readers: ${state.mappings.length} on.`);
    for (const name of state.rules) aws('events', 'enable-rule', '--name', name);
    log(`Schedules: ${state.rules.length} on.`);
    setLimits(state.api, state.limits);
    log('API: open.');

    // A deploy while paused puts the site's own files back and drops the copies: then none is here.
    const web = site();
    for (const name of SITE_FILES) {
      if (web.has(BACKUP + name)) web.copy(BACKUP + name, name);
      else if (!web.has(name)) throw new Error(`The site has no ${name}. Deploy prod, then retry.`);
    }
    web.refresh();
    for (const name of [...SITE_FILES.map((file) => BACKUP + file), CSS]) web.remove(name);
    log('Site: the home page and sign-in are back.');
    aws('ssm', 'delete-parameter', '--name', STATE);
    log('Prod is on.');
  }

  function status() {
    const now = readState();
    log(saved() ? `Paused (${STATE} is set).` : 'Not paused.');
    log(`API limit: ${now.limits.defaults?.ThrottlingRateLimit ?? 'none'} calls a second`);
    log(
      `On now: ${now.rules.length} schedules, ${now.pipes.length} pipes, ${now.mappings.length} queue readers`,
    );
    log(`Site: ${site().has(CSS) ? 'launching-soon page' : 'the app'}`);
  }

  return { pause, resume, status };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [command, ...rest] = process.argv.slice(2);
  const at = rest.indexOf('--profile');
  const run = stagePause(awsCli(at >= 0 ? rest[at + 1] : undefined))[command];
  if (!run) {
    console.error('Usage: node scripts/stage-pause.mjs <status|pause|resume> [--profile <name>]');
    process.exit(2);
  }
  try {
    await run();
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
