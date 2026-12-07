import { Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../lib/build-app.js';

/**
 * #369 (0034): the shared job catalog's two tables. They hold public postings only: no user ID,
 * not on the account-deletion list, and no role that can touch them can touch user data.
 */
const app = buildApp({ stage: 'dev', env: {} });
const t = Template.fromStack(app.node.findChild('jobdeputy-dev-iad') as never);

type Resource = { Properties: Record<string, unknown> };
const tables = t.findResources('AWS::DynamoDB::Table') as Record<string, Resource>;
const keysOf = (r: Resource) =>
  r.Properties.KeySchema as { AttributeName: string; KeyType: 'HASH' | 'RANGE' }[];
const catalogIds = Object.keys(tables).filter((id) => id.startsWith('Catalog'));
const userIds = Object.entries(tables)
  .filter(([, r]) => keysOf(r).some((k) => k.KeyType === 'HASH' && k.AttributeName === 'userId'))
  .map(([id]) => id);

describe('the catalog tables (#369)', () => {
  it('are the two tables 0034 describes, with their keys, streams and time to live', () => {
    expect(catalogIds.sort()).toEqual([
      expect.stringMatching(/^CatalogBoardsTable/),
      expect.stringMatching(/^CatalogJobsTable/),
    ]);
    t.hasResourceProperties('AWS::DynamoDB::Table', {
      TableName: 'jobdeputy-dev-iad-catalog-boards',
      KeySchema: [{ AttributeName: 'boardKey', KeyType: 'HASH' }],
      BillingMode: 'PAY_PER_REQUEST',
      StreamSpecification: { StreamViewType: 'NEW_IMAGE' },
      TimeToLiveSpecification: { AttributeName: 'ttl', Enabled: true },
    });
    t.hasResourceProperties('AWS::DynamoDB::Table', {
      TableName: 'jobdeputy-dev-iad-catalog-jobs',
      KeySchema: [
        { AttributeName: 'boardKey', KeyType: 'HASH' },
        { AttributeName: 'jobId', KeyType: 'RANGE' },
      ],
      BillingMode: 'PAY_PER_REQUEST',
      StreamSpecification: { StreamViewType: 'NEW_AND_OLD_IMAGES' },
      TimeToLiveSpecification: { AttributeName: 'ttl', Enabled: true },
    });
  });

  it('have no user ID, no index, no backups and no key of their own (AWS-owned encryption)', () => {
    for (const id of catalogIds) {
      const props = tables[id]?.Properties ?? {};
      expect(keysOf(tables[id] as Resource).map((k) => k.AttributeName)).not.toContain('userId');
      expect(props.GlobalSecondaryIndexes).toBeUndefined();
      expect(props.LocalSecondaryIndexes).toBeUndefined();
      expect(props.PointInTimeRecoverySpecification).toBeUndefined();
      expect(props.SSESpecification).toBeUndefined();
    }
  });

  it('are not on the account-deletion list', () => {
    const worker = Object.values(t.findResources('AWS::Lambda::Function')).find((f) =>
      JSON.stringify(f.Properties.Environment ?? {}).includes('USER_TABLES'),
    );
    const listed = JSON.stringify(worker?.Properties.Environment.Variables.USER_TABLES);
    expect(listed).toBeTruthy();
    for (const id of catalogIds) expect(listed).not.toContain(id);
  });

  it('share no role with user data, and no role may touch them yet', () => {
    const policies = Object.entries(t.findResources('AWS::IAM::Policy')).map(([id, p]) => ({
      id,
      text: JSON.stringify(p.Properties.PolicyDocument),
    }));
    const touching = policies.filter((p) => catalogIds.some((id) => p.text.includes(id)));
    for (const policy of touching) {
      for (const id of userIds) expect(policy.text, `${policy.id} reaches ${id}`).not.toContain(id);
    }
    // Nothing reads or writes the catalog yet (#371, #372 add the first roles).
    expect(touching.map((p) => p.id)).toEqual([]);
  });
});
