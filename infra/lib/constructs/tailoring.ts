import { DERIVED_PREFIX, platformModelArn } from '@jobdeputy/shared';
import { Duration, type RemovalPolicy, Stack } from 'aws-cdk-lib';
import type { Table } from 'aws-cdk-lib/aws-dynamodb';
import { PolicyStatement } from 'aws-cdk-lib/aws-iam';
import type { Bucket } from 'aws-cdk-lib/aws-s3';
import type { StringParameter } from 'aws-cdk-lib/aws-ssm';
import { Construct } from 'constructs';
import type { StageName } from '../../config/stages.js';
import type { AiKeys } from './ai-keys.js';
import { AsyncPipeline } from './async-pipeline.js';
import { llmMetricsEnvironment } from './llm-monitoring.js';
import { AppFunction, RENDERS_RESUMES } from './node-function.js';
import type { QueueHealth } from './queue-health.js';

export interface TailoringProps {
  readonly namePrefix: string;
  readonly stage: StageName;
  readonly tables: {
    /** Needs a NEW_IMAGE stream: a generated version inserted `queued` starts the worker. */
    readonly documents: Table;
    readonly jobs: Table;
    readonly usage: Table;
    readonly audit: Table;
    readonly users: Table;
    readonly preferences: Table;
  };
  readonly documentsBucket: Bucket;
  readonly aiKeys: AiKeys;
  /** The admin's crawl limits: the jobs shown per company (the API tailors for those). */
  readonly limitsParameter: StringParameter;
  readonly removalPolicy: RemovalPolicy;
  readonly maxReceives: number;
  readonly health?: QueueHealth | undefined;
}

/**
 * One attempt's total time limit (#550). Room for the three calls every run needs and one repair,
 * each at its own timeout (structure 120 s, keywords 90 s, two drafts of 120 s), plus rendering
 * (SAFETY_MARGIN_MS). The worker starts no call without the time to finish it; a second repair
 * runs only in what is left (decision 0002). A typical call takes seconds.
 */
export const TAILORING_WORKER_TIMEOUT = Duration.minutes(8);

/**
 * #51 (decision 0015): tailored résumés, and (PR D) cover letters, the same way. POST /me/tailorings puts a generated version
 * `queued` in documents → stream → Pipe (generated `queued` inserts only) → queue →
 * TailoringWorker, which writes its files under derived/ and ends it ready or failed.
 */
/** #287: the jobs' attributes the use of a draft writes or checks (the infra test pins them). */
export const DRAFT_USE_JOB_ATTRIBUTES = [
  'userId',
  'jobId',
  'materials',
  'match',
  'updatedAt',
  'closedAt',
] as const;

export class Tailoring extends Construct {
  readonly api: AppFunction;
  /** A tailored version's own files (its résumé JSON, PDF and DOCX), for reads elsewhere (#122). */
  readonly versionFiles: string[];
  /** Its résumé JSON alone, for the in-app chat (#857), which gives no downloads. */
  readonly versionText: string;
  /**
   * #273: a cover letter's files, for the MCP server: its two downloads (PDF and DOCX) for the
   * application packet and get_cover_letter, and its JSON (the letter's text) for
   * get_cover_letter.
   */
  readonly letterFiles: string[];
  readonly worker: AppFunction;

  constructor(scope: Construct, id: string, props: TailoringProps) {
    super(scope, id);
    const { tables, documentsBucket: bucket } = props;
    const derived = (file: string) =>
      bucket.arnForObjects(`${DERIVED_PREFIX}*/documents/*/${file}`);
    const versionFiles = ['resume.json', 'resume.pdf', 'resume.docx'].map(derived);
    this.versionFiles = versionFiles;
    this.versionText = derived('resume.json');
    // PR D: a cover letter's files.
    const letterFiles = ['letter.json', 'letter.pdf', 'letter.docx'].map(derived);
    this.letterFiles = letterFiles;

    this.worker = new AppFunction(this, 'TailoringWorker', {
      entry: 'apps/worker/src/tailoring-worker.ts',
      timeout: TAILORING_WORKER_TIMEOUT,
      // Rendering a PDF with an embedded font, and the model calls.
      memorySize: 512,
      removalPolicy: props.removalPolicy,
      ...RENDERS_RESUMES,
      environment: {
        DOCUMENTS_TABLE_NAME: tables.documents.tableName,
        JOBS_TABLE_NAME: tables.jobs.tableName,
        USAGE_TABLE_NAME: tables.usage.tableName,
        AUDIT_TABLE_NAME: tables.audit.tableName,
        USERS_TABLE_NAME: tables.users.tableName,
        PREFERENCES_TABLE_NAME: tables.preferences.tableName,
        DOCUMENTS_BUCKET_NAME: bucket.bucketName,
        ...props.aiKeys.env,
        ...llmMetricsEnvironment(props.stage),
      },
    });
    const fn = this.worker.fn;
    // The version: claim, each call, the end (UpdateItem); the base résumé (GetItem) and its
    // structured copy recorded (UpdateItem); the company's versions (Query); old ones (DeleteItem,
    // one at a time, each only if not applied with: #125).
    tables.documents.grant(
      fn,
      'dynamodb:GetItem',
      'dynamodb:UpdateItem',
      'dynamodb:Query',
      'dynamodb:DeleteItem',
    );
    // The jobs (BatchGetItem); their keywords, score, and version link (UpdateItem).
    tables.jobs.grant(fn, 'dynamodb:BatchGetItem', 'dynamodb:UpdateItem');
    // AI# token use, the company's lock, a free run given back.
    tables.usage.grant(fn, 'dynamodb:UpdateItem');
    tables.audit.grant(fn, 'dynamodb:PutItem');
    // The deletion record, and the profile's name and skills.
    tables.users.grant(fn, 'dynamodb:GetItem');
    // Reads the résumé's text and a cached structured copy; writes that copy and the version's
    // files; deletes the files of versions past the company's limit. Nothing else in the bucket.
    fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['s3:GetObject'],
        // A letter is written from the company's tailored résumé (resume.json) when it has one.
        resources: [derived('text.txt'), derived('structured-*.json'), derived('resume.json')],
      }),
    );
    fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['s3:PutObject'],
        resources: [derived('structured-*.json'), ...versionFiles, ...letterFiles],
      }),
    );
    // A structured copy is deleted when its résumé was replaced or deleted while it was made.
    fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['s3:DeleteObject'],
        resources: [derived('structured-*.json'), ...versionFiles, ...letterFiles],
      }),
    );
    // The user's own key (GetItem), decrypted only with this user and provider as context.
    props.aiKeys.table.grant(fn, 'dynamodb:GetItem');
    props.aiKeys.grantDecrypt(fn);
    // The platform model (decision 0010), in this Region only, and nothing else in Bedrock.
    fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['bedrock:InvokeModel'],
        resources: [platformModelArn(Stack.of(this).region)],
      }),
    );

    new AsyncPipeline(this, 'TailoringPipeline', {
      table: tables.documents,
      idAttribute: 'documentId',
      messageKeys: ['userId', 'documentId'],
      // Only generated versions: uploads are never `queued` (they start `pending`), and this
      // keeps any future queued upload kind out of this worker.
      newImageFilter: { origin: { S: ['generated'] } },
      worker: fn,
      workerTimeout: TAILORING_WORKER_TIMEOUT,
      maxReceives: props.maxReceives,
      maxConcurrency: 2,
      health: props.health,
      // Normal worst case: about 27 minutes (3 attempts of up to 8 minutes, the worker's
      // 1 and 2 minute waits between them).
      backlogAfter: Duration.minutes(30),
      queueName: `${props.namePrefix}-tailoring`,
    });

    // #479: an uploaded résumé read once as it becomes ready (no structured copy yet), with the
    // platform model, so the set-up can show what it says. The same worker and its cache:
    // tailoring then reuses the copy. One call at most a message, never retried by the worker.
    new AsyncPipeline(this, 'ResumeReadingPipeline', {
      table: tables.documents,
      idAttribute: 'documentId',
      messageKeys: ['userId', 'documentId'],
      startWhen: { eventNames: ['INSERT', 'MODIFY'], status: 'ready' },
      newImageFilter: { origin: { S: ['uploaded'] }, structured: [{ exists: false }] },
      worker: fn,
      workerTimeout: TAILORING_WORKER_TIMEOUT,
      maxReceives: props.maxReceives,
      maxConcurrency: 2,
      health: props.health,
      backlogAfter: Duration.minutes(15),
      // The worker tells these messages apart by this name's end (READING_QUEUE_SUFFIX).
      queueName: `${props.namePrefix}-resume-reading`,
    });

    this.api = new AppFunction(this, 'TailoringApi', {
      entry: 'apps/api/src/tailoring.ts',
      timeout: Duration.seconds(10),
      removalPolicy: props.removalPolicy,
      environment: {
        DOCUMENTS_TABLE_NAME: tables.documents.tableName,
        DOCUMENTS_BUCKET_NAME: bucket.bucketName,
        USERS_TABLE_NAME: tables.users.tableName,
        AUDIT_TABLE_NAME: tables.audit.tableName,
        USAGE_TABLE_NAME: tables.usage.tableName,
        JOBS_TABLE_NAME: tables.jobs.tableName,
        PREFERENCES_TABLE_NAME: tables.preferences.tableName,
        CRAWL_LIMITS_PARAMETER: props.limitsParameter.parameterName,
        ...props.aiKeys.env,
      },
    });
    const api = this.api.fn;
    // The admin's jobs-per-company limit (with the user's own, from preferences).
    api.addToRolePolicy(
      new PolicyStatement({
        actions: ['ssm:GetParameter'],
        resources: [props.limitsParameter.parameterArn],
      }),
    );
    // The default résumé and the versions (Query), one version (GetItem), a new one (PutItem,
    // in the request transaction); #287: an assistant's draft marked used (UpdateItem, in the
    // use transaction).
    tables.documents.grant(
      api,
      'dynamodb:Query',
      'dynamodb:GetItem',
      'dynamodb:PutItem',
      'dynamodb:UpdateItem',
    );
    // The company's shown jobs and the month's free runs (GetItem); the allowance and the lock
    // (UpdateItem, in the request transaction).
    tables.usage.grant(api, 'dynamodb:GetItem', 'dynamodb:UpdateItem');
    // The jobs (BatchGetItem).
    tables.jobs.grant(api, 'dynamodb:BatchGetItem');
    // #287: a used draft linked as the jobs' résumé or letter (UpdateItem, in the use
    // transaction): only what a finished run links (`materials`, `match`, `updatedAt`), and
    // `closedAt` only in its condition (never a closed job), returning nothing. Never a job's
    // stage, notes or anything else.
    api.addToRolePolicy(
      new PolicyStatement({
        actions: ['dynamodb:UpdateItem'],
        resources: [tables.jobs.tableArn],
        conditions: {
          'ForAllValues:StringEquals': {
            'dynamodb:Attributes': [...DRAFT_USE_JOB_ATTRIBUTES],
          },
          StringEqualsIfExists: { 'dynamodb:ReturnValues': 'NONE' },
        },
      }),
    );
    tables.audit.grant(api, 'dynamodb:PutItem');
    // The deletion record (writes refused while it exists).
    tables.users.grant(api, 'dynamodb:GetItem');
    // The user's AI setting and jobs per company, and whether their key works: its status only
    // (#122: the same read as the MCP server's, which shares this code), never decrypted here.
    tables.preferences.grant(api, 'dynamodb:GetItem');
    props.aiKeys.grantStatusRead(api);
    // A ready version's résumé (to preview) and its two downloads (presigned GET).
    api.addToRolePolicy(
      new PolicyStatement({
        actions: ['s3:GetObject'],
        resources: [...versionFiles, ...letterFiles],
      }),
    );
  }
}
