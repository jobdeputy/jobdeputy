import {
  CRAWL_PAGE_RETENTION_DAYS,
  CRAWL_PAGE_RETENTION_TAG,
  DERIVED_PREFIX,
  SCANNED_PREFIX,
  TEST_BOARD_PREFIX,
} from '@jobdeputy/shared';
import { Duration, RemovalPolicy, Stack } from 'aws-cdk-lib';
import type { Table } from 'aws-cdk-lib/aws-dynamodb';
import { Rule } from 'aws-cdk-lib/aws-events';
import { LambdaFunction, SqsQueue } from 'aws-cdk-lib/aws-events-targets';
import { CfnMalwareProtectionPlan } from 'aws-cdk-lib/aws-guardduty';
import { Effect, type IRole, PolicyStatement, Role, ServicePrincipal } from 'aws-cdk-lib/aws-iam';
import {
  BlockPublicAccess,
  Bucket,
  BucketEncryption,
  HttpMethods,
  ObjectOwnership,
} from 'aws-cdk-lib/aws-s3';
import type { Queue } from 'aws-cdk-lib/aws-sqs';
import { Construct } from 'constructs';
import { AppFunction } from './node-function.js';
import type { QueueHealth } from './queue-health.js';
import { addQueueWorker } from './queue-worker.js';

export interface DocumentsProps {
  readonly namePrefix: string;
  readonly table: Table;
  /** The user's audit history: the worker records each outcome there (T06d). */
  readonly auditTable: Table;
  readonly removalPolicy: RemovalPolicy;
  /** Shared stacks only (see addQueueWorker). */
  readonly health?: QueueHealth | undefined;
  /** The site's origin: the only one whose browsers may post uploads here (#33). */
  readonly siteOrigin?: string;
  /**
   * #1228 (decision 0037): a small function in GuardDuty's place, for a contributor's test stack
   * (AWS's free plan has no GuardDuty). It protects no one: never in a shared stack.
   */
  readonly scanStandIn?: boolean;
}

const WORKER_TIMEOUT = Duration.seconds(60);
/** Matches the worker's MAX_RECEIVES: 3 tries, then the dead-letter queue. */
export const DOCUMENT_MAX_RECEIVES = 3;

/**
 * Résumé storage (T05c): a private per-cell bucket, GuardDuty malware scanning of
 * every upload, and a worker that extracts text from clean files only.
 *
 * upload (presigned POST) → GuardDuty scan → EventBridge → SQS (+ DLQ) → worker
 */
export class Documents extends Construct {
  readonly bucket: Bucket;
  readonly worker: AppFunction;
  /** Absent with the scan stand-in. */
  readonly malwarePlan?: CfnMalwareProtectionPlan;

  constructor(scope: Construct, id: string, props: DocumentsProps) {
    super(scope, id);
    const isProd = props.removalPolicy === RemovalPolicy.RETAIN;

    this.bucket = new Bucket(this, 'Bucket', {
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
      objectOwnership: ObjectOwnership.BUCKET_OWNER_ENFORCED,
      encryption: BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      ...(props.scanStandIn ? { eventBridgeEnabled: true } : {}),
      // No notifications configured here otherwise: the GuardDuty plan turns on the bucket's
      // EventBridge notifications itself (s3:PutBucketNotification in its role).
      lifecycleRules: [
        { abortIncompleteMultipartUploadAfter: Duration.days(1) },
        // Fetched pages (T06b) are working copies: gone after 30 days. By tag, because
        // their keys are per user (derived/users/<id>/crawls/…) and filters are prefixes.
        {
          id: 'ExpireCrawlPages',
          tagFilters: { [CRAWL_PAGE_RETENTION_TAG.key]: CRAWL_PAGE_RETENTION_TAG.value },
          expiration: Duration.days(CRAWL_PAGE_RETENTION_DAYS),
        },
        // #369 (0034): a long catalog visit's place is a working copy, gone after 2 days. The
        // rest of `catalog/` (descriptions, snapshots, archive, pending closes) has no expiry,
        // but the page memory below.
        { id: 'ExpireCatalogVisits', prefix: 'catalog/visits/', expiration: Duration.days(2) },
        // #463: a sitemap board's page memory, written again by every complete read: one no read
        // has written for 60 days is a board no longer read (removed, opted out).
        { id: 'ExpireCatalogPages', prefix: 'catalog/pages/', expiration: Duration.days(60) },
        // #382: a weekly repair leg's claim (by its request ID), so a twice-delivered event runs
        // once: Lambda gives up on an async event after 15 minutes, so a day is plenty.
        {
          id: 'ExpireCatalogRepairLegs',
          prefix: 'catalog/repair/legs/',
          expiration: Duration.days(1),
        },
        // #372, never prod: a pending-close file the dev test route left behind (it removes its
        // own; this is for a run that died first). Real ones stay until their close is settled.
        ...(isProd
          ? []
          : [
              {
                id: 'ExpireCatalogTestPending',
                prefix: `catalog/pending/${TEST_BOARD_PREFIX}`,
                expiration: Duration.days(1),
              },
              // #381: the descriptions a test board's visit stored.
              {
                id: 'ExpireCatalogTestDescriptions',
                prefix: `catalog/descriptions/${TEST_BOARD_PREFIX}`,
                expiration: Duration.days(1),
              },
            ]),
      ],
      // Résumé uploads come straight from the browser (a presigned POST), from the site only.
      ...(props.siteOrigin
        ? {
            cors: [
              {
                allowedOrigins: [props.siteOrigin],
                // A form POST with no headers of its own. The site follows its progress, which
                // makes the browser ask first (a preflight for POST); this rule answers both.
                allowedMethods: [HttpMethods.POST],
                maxAge: 3600,
              },
            ],
          }
        : {}),
      removalPolicy: props.removalPolicy,
      // Dev and PR stacks must delete cleanly; prod keeps user files.
      autoDeleteObjects: !isProd,
    });

    if (!props.scanStandIn) this.malwarePlan = this.guardDutyPlan();

    this.worker = new AppFunction(this, 'Worker', {
      entry: 'apps/worker/src/document-worker.ts',
      timeout: WORKER_TIMEOUT,
      memorySize: 1024,
      removalPolicy: props.removalPolicy,
      environment: {
        DOCUMENTS_TABLE_NAME: props.table.tableName,
        DOCUMENTS_BUCKET_NAME: this.bucket.bucketName,
        AUDIT_TABLE_NAME: props.auditTable.tableName,
      },
    });
    props.table.grant(this.worker.fn, 'dynamodb:GetItem', 'dynamodb:UpdateItem');
    props.auditTable.grant(this.worker.fn, 'dynamodb:PutItem');
    // Reads uploads; writes only derived files (outside the scanned prefix); deletes both.
    // #227: GetObject on uploads only. Not CDK's grantRead, which adds s3:List* on the whole bucket
    // (every user's file keys); a missing upload then answers AccessDenied, not NoSuchKey.
    this.worker.fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['s3:GetObject'],
        resources: [this.bucket.arnForObjects(`${SCANNED_PREFIX}*`)],
      }),
    );
    this.bucket.grantPut(this.worker.fn, `${DERIVED_PREFIX}*`);
    this.bucket.grantDelete(this.worker.fn, `${SCANNED_PREFIX}*`);
    this.bucket.grantDelete(this.worker.fn, `${DERIVED_PREFIX}*`);

    const { queue, deadLetterQueue } = addQueueWorker(this, {
      queueName: `${props.namePrefix}-document-scans`,
      worker: this.worker.fn,
      workerTimeout: WORKER_TIMEOUT,
      maxReceives: DOCUMENT_MAX_RECEIVES,
      maxConcurrency: 2,
      health: props.health,
      // Normal worst case: 3 attempts, each after a 6-minute visibility timeout.
      backlogAfter: Duration.minutes(30),
    });

    if (props.scanStandIn) {
      this.addScanStandIn(queue, props.removalPolicy);
      return;
    }
    // Only scan results for this bucket; the message is GuardDuty's event (bucket, key, ETag, result).
    new Rule(this, 'ScanResults', {
      eventPattern: {
        source: ['aws.guardduty'],
        detailType: ['GuardDuty Malware Protection Object Scan Result'],
        detail: { s3ObjectDetails: { bucketName: [this.bucket.bucketName] } },
      },
      targets: [new SqsQueue(queue, { deadLetterQueue })],
    });
  }

  /** GuardDuty's scan of every upload. */
  private guardDutyPlan(): CfnMalwareProtectionPlan {
    const { account, region } = Stack.of(this);
    // The role GuardDuty uses to scan and tag objects (AWS's documented policy).
    const scanRole = new Role(this, 'MalwareScanRole', {
      assumedBy: new ServicePrincipal('malware-protection-plan.guardduty.amazonaws.com'),
    });
    const managedRule = `arn:aws:events:${region}:${account}:rule/DO-NOT-DELETE-AmazonGuardDutyMalwareProtectionS3*`;
    for (const statement of [
      new PolicyStatement({
        actions: [
          'events:PutRule',
          'events:DeleteRule',
          'events:PutTargets',
          'events:RemoveTargets',
        ],
        resources: [managedRule],
        conditions: {
          StringLike: { 'events:ManagedBy': 'malware-protection-plan.guardduty.amazonaws.com' },
        },
      }),
      new PolicyStatement({
        actions: ['events:DescribeRule', 'events:ListTargetsByRule'],
        resources: [managedRule],
      }),
      new PolicyStatement({
        actions: [
          's3:PutObjectTagging',
          's3:GetObjectTagging',
          's3:PutObjectVersionTagging',
          's3:GetObjectVersionTagging',
          's3:GetObject',
          's3:GetObjectVersion',
        ],
        resources: [this.bucket.arnForObjects('*')],
      }),
      new PolicyStatement({
        actions: ['s3:PutBucketNotification', 's3:GetBucketNotification', 's3:ListBucket'],
        resources: [this.bucket.bucketArn],
      }),
      new PolicyStatement({
        actions: ['s3:PutObject'],
        resources: [this.bucket.arnForObjects('malware-protection-resource-validation-object')],
      }),
    ]) {
      scanRole.addToPolicy(statement);
    }

    // Pay per use, $0 idle; approved in T05 under decision 0005.
    const plan = new CfnMalwareProtectionPlan(this, 'MalwareScan', {
      role: scanRole.roleArn,
      protectedResource: {
        s3Bucket: { bucketName: this.bucket.bucketName, objectPrefixes: [SCANNED_PREFIX] },
      },
      actions: { tagging: { status: 'ENABLED' } },
    });
    // GuardDuty validates the role's permissions when the plan is created.
    plan.node.addDependency(scanRole);
    return plan;
  }

  /** #1228: upload → EventBridge → the stand-in, which tags the file and reports to the queue. */
  private addScanStandIn(queue: Queue, removalPolicy: RemovalPolicy): void {
    const standIn = new AppFunction(this, 'ScanStandIn', {
      entry: 'apps/worker/src/scan-stand-in.ts',
      timeout: Duration.seconds(30),
      removalPolicy,
      environment: { SCAN_RESULTS_QUEUE_URL: queue.queueUrl },
    });
    standIn.fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['s3:GetObject', 's3:PutObjectTagging'],
        resources: [this.bucket.arnForObjects(`${SCANNED_PREFIX}*`)],
      }),
    );
    queue.grantSendMessages(standIn.fn);
    new Rule(this, 'Uploads', {
      eventPattern: {
        source: ['aws.s3'],
        detailType: ['Object Created'],
        detail: {
          bucket: { name: [this.bucket.bucketName] },
          object: { key: [{ prefix: SCANNED_PREFIX }] },
        },
      },
      targets: [new LambdaFunction(standIn.fn)],
    });
  }

  /**
   * Defence in depth: this principal (the API that signs download links) can never
   * read an original upload unless GuardDuty tagged it clean.
   */
  denyUnscannedDownloads(principal: IRole): void {
    this.bucket.addToResourcePolicy(
      new PolicyStatement({
        effect: Effect.DENY,
        principals: [principal],
        actions: ['s3:GetObject'],
        resources: [this.bucket.arnForObjects(`${SCANNED_PREFIX}*/documents/*/original`)],
        conditions: {
          StringNotEquals: {
            's3:ExistingObjectTag/GuardDutyMalwareScanStatus': 'NO_THREATS_FOUND',
          },
        },
      }),
    );
  }
}
