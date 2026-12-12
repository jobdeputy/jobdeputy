import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { MAX_RECEIVES as WORKER_MAX_RECEIVES } from '../../apps/worker/src/document-worker.js';
import { buildApp } from '../lib/build-app.js';
import { DOCUMENT_MAX_RECEIVES } from '../lib/constructs/documents.js';

function template(stage: 'dev' | 'prod' = 'dev', stack = 'jobdeputy-dev-iad'): Template {
  return Template.fromStack(buildApp({ stage, env: {} }).node.findChild(stack) as never);
}

type Statement = {
  Effect: string;
  Action: string | string[];
  Resource: unknown;
  Condition?: unknown;
};

function statementsFor(t: Template, logicalIdPrefix: string): Statement[] {
  return Object.entries(t.findResources('AWS::IAM::Policy'))
    .filter(([id]) => id.startsWith(logicalIdPrefix))
    .flatMap(([, p]) => p.Properties.PolicyDocument.Statement as Statement[]);
}
const actions = (s: Statement[]) => [...new Set(s.flatMap((x) => [x.Action].flat()))].sort();

describe('documents (T05c)', () => {
  const t = template();

  it('stores files in a private, encrypted, HTTPS-only bucket', () => {
    t.hasResourceProperties('AWS::S3::Bucket', {
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true,
        BlockPublicPolicy: true,
        IgnorePublicAcls: true,
        RestrictPublicBuckets: true,
      },
      BucketEncryption: {
        ServerSideEncryptionConfiguration: [
          { ServerSideEncryptionByDefault: { SSEAlgorithm: 'AES256' } },
        ],
      },
      LifecycleConfiguration: {
        Rules: [
          Match.objectLike({ AbortIncompleteMultipartUpload: { DaysAfterInitiation: 1 } }),
          // Fetched pages (T06b) expire after 30 days, selected by the tag the crawl worker sets.
          Match.objectLike({
            Id: 'ExpireCrawlPages',
            ExpirationInDays: 30,
            TagFilters: [{ Key: 'retention', Value: 'crawl-page' }],
            Status: 'Enabled',
          }),
          // #369: a long catalog visit's place expires after 2 days.
          Match.objectLike({
            Id: 'ExpireCatalogVisits',
            ExpirationInDays: 2,
            Prefix: 'catalog/visits/',
            Status: 'Enabled',
          }),
          // #463: a sitemap board's page memory, written again by every complete read: gone
          // 60 days after a board's last one.
          Match.objectLike({
            Id: 'ExpireCatalogPages',
            ExpirationInDays: 60,
            Prefix: 'catalog/pages/',
            Status: 'Enabled',
          }),
          // #382: a repair leg's claim, by its request ID: gone after a day.
          Match.objectLike({
            Id: 'ExpireCatalogRepairLegs',
            ExpirationInDays: 1,
            Prefix: 'catalog/repair/legs/',
            Status: 'Enabled',
          }),
          // #372, dev only: a pending-close file a dead run of the test route left behind.
          Match.objectLike({
            Id: 'ExpireCatalogTestPending',
            ExpirationInDays: 1,
            Prefix: 'catalog/pending/greenhouse:jd-test-',
            Status: 'Enabled',
          }),
          // #381, dev only: a test board's stored descriptions.
          Match.objectLike({
            Id: 'ExpireCatalogTestDescriptions',
            ExpirationInDays: 1,
            Prefix: 'catalog/descriptions/greenhouse:jd-test-',
            Status: 'Enabled',
          }),
        ],
      },
    });
    t.hasResourceProperties('AWS::S3::BucketPolicy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Effect: 'Deny',
            Condition: { Bool: { 'aws:SecureTransport': 'false' } },
          }),
        ]),
      },
    });
  });

  it('leaves bucket notifications to GuardDuty (no second writer)', () => {
    t.resourceCountIs('Custom::S3BucketNotifications', 0);
  });

  it('scans every upload under users/ with GuardDuty and tags the result', () => {
    t.hasResourceProperties('AWS::GuardDuty::MalwareProtectionPlan', {
      ProtectedResource: { S3Bucket: { ObjectPrefixes: ['users/'] } },
      Actions: { Tagging: { Status: 'ENABLED' } },
    });
    t.hasResourceProperties('AWS::IAM::Role', {
      AssumeRolePolicyDocument: {
        Statement: [
          Match.objectLike({
            Principal: { Service: 'malware-protection-plan.guardduty.amazonaws.com' },
          }),
        ],
      },
    });
  });

  it('routes only this bucket’s scan results to the worker queue, with a dead-letter queue', () => {
    t.hasResourceProperties('AWS::Events::Rule', {
      EventPattern: {
        source: ['aws.guardduty'],
        'detail-type': ['GuardDuty Malware Protection Object Scan Result'],
        detail: { s3ObjectDetails: { bucketName: [Match.anyValue()] } },
      },
      Targets: [Match.objectLike({ DeadLetterConfig: { Arn: Match.anyValue() } })],
    });
    expect(DOCUMENT_MAX_RECEIVES).toBe(3);
    expect(WORKER_MAX_RECEIVES).toBe(DOCUMENT_MAX_RECEIVES);
    t.hasResourceProperties('AWS::SQS::Queue', {
      QueueName: 'jobdeputy-dev-iad-document-scans',
      VisibilityTimeout: 360,
      RedrivePolicy: { maxReceiveCount: 3, deadLetterTargetArn: Match.anyValue() },
    });
  });

  it('never lets the API read an original upload that GuardDuty has not tagged clean', () => {
    t.hasResourceProperties('AWS::S3::BucketPolicy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Effect: 'Deny',
            Action: 's3:GetObject',
            Condition: {
              StringNotEquals: {
                's3:ExistingObjectTag/GuardDutyMalwareScanStatus': 'NO_THREATS_FOUND',
              },
            },
          }),
        ]),
      },
    });
  });

  it('gives the documents API and the worker only what they use, on user files only', () => {
    const api = statementsFor(t, 'DocumentsApiFn');
    expect(actions(api).filter((a) => a.startsWith('dynamodb:'))).toEqual([
      'dynamodb:DeleteItem',
      'dynamodb:GetItem',
      'dynamodb:PutItem',
      'dynamodb:Query',
      'dynamodb:UpdateItem',
    ]);
    const worker = statementsFor(t, 'DocumentsWorkerFn');
    expect(actions(worker).filter((a) => a.startsWith('dynamodb:'))).toEqual([
      'dynamodb:GetItem',
      'dynamodb:PutItem',
      'dynamodb:UpdateItem',
    ]);
    // T06d: the worker's only PutItem is its audit entries.
    const puts = worker.filter((x) => [x.Action].flat().includes('dynamodb:PutItem'));
    expect(JSON.stringify(puts.map((x) => x.Resource))).toMatch(/AuditTable/);
    expect(JSON.stringify(puts.map((x) => x.Resource))).not.toMatch(/DocumentsTable/);
    // S3: each role only on the prefixes it uses. The worker writes only derived files,
    // which GuardDuty does not scan, so each upload is scanned exactly once.
    const s3Scope = (statements: Statement[], action: string) =>
      statements
        .filter((x) => [x.Action].flat().includes(action))
        .map((x) => JSON.stringify(x.Resource).match(/\/(derived\/users|users)\/\*/)?.[1])
        .sort();
    expect(s3Scope(worker, 's3:GetObject')).toEqual(['users']);
    expect(s3Scope(worker, 's3:PutObject')).toEqual(['derived/users']);
    expect(s3Scope(worker, 's3:DeleteObject*')).toEqual(['derived/users', 'users']);
    expect(s3Scope(api, 's3:PutObject')).toEqual(['derived/users', 'users']);
    expect(s3Scope(api, 's3:GetObject')).toEqual(['derived/users', 'users']);
    // #227: neither may list the bucket (every user's file keys), nor read bucket settings.
    for (const role of [api, worker]) {
      expect(actions(role).filter((a) => /^s3:(List|GetBucket|GetObject\*)/.test(a))).toEqual([]);
      // Nor a broader wildcard that would bring them back (s3:*, s3:Get*, s3:L*): the only
      // wildcards allowed are CDK's delete and abort helpers.
      const wild = actions(role).filter((a) => a.startsWith('s3:') && a.includes('*'));
      expect(wild.filter((a) => !['s3:DeleteObject*', 's3:Abort*'].includes(a))).toEqual([]);
    }
    // #124: on derived files, the API reads and writes only résumés' structured copies.
    const derived = (action: string) =>
      api
        .filter((x) => [x.Action].flat().includes(action))
        .map((x) => JSON.stringify(x.Resource))
        .filter((r) => r.includes('derived/users'));
    for (const action of ['s3:PutObject', 's3:GetObject']) {
      expect(derived(action)).toHaveLength(1);
      expect(derived(action)[0]).toMatch(/derived\/users\/\*\/documents\/\*\/structured-\*/);
    }
    // It writes only the user's edits, never the worker's own copies.
    expect(derived('s3:PutObject')[0]).toMatch(/structured-\*-edited-\*/);
    expect(s3Scope(api, 's3:DeleteObject*')).toEqual(['derived/users', 'users']);
  });

  it('keeps prod files and pools, and deletes dev files with the stack', () => {
    t.hasResource('AWS::S3::Bucket', { DeletionPolicy: 'Delete' });
    t.resourceCountIs('Custom::S3AutoDeleteObjects', 1);
    const prod = template('prod', 'jobdeputy-prod-bom');
    prod.hasResource('AWS::S3::Bucket', { DeletionPolicy: 'Retain' });
    // #372: the rule that expires a test's left-behind file is for dev stacks only.
    expect(JSON.stringify(prod.findResources('AWS::S3::Bucket'))).not.toContain(
      'ExpireCatalogTestPending',
    );
    expect(JSON.stringify(prod.findResources('AWS::S3::Bucket'))).not.toContain(
      'ExpireCatalogTestDescriptions',
    );
    prod.resourceCountIs('Custom::S3AutoDeleteObjects', 0);
  });
});
