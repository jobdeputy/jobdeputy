import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CRAWLER_PAGE_URL, CRAWLER_USER_AGENT } from '@jobdeputy/shared/crawler';
import { MCP_PATH, PROD_MCP_URL } from '@jobdeputy/shared/mcp';
import { APP_ONLY_PATHS } from '@jobdeputy/shared/web-paths';
import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { apiDomainName, WEB_SITES } from '../config/web.js';
import { buildApp } from '../lib/build-app.js';
import { CellStack, webConnectParameter, webSignInParameter } from '../lib/cell-stack.js';
import { checkGuards } from '../lib/guards.js';
import { WebDnsStack } from '../lib/web-dns-stack.js';
import { UNLISTED_ROBOTS_TXT, viewerRequestCode, WebStack, webCsp } from '../lib/web-stack.js';

function stack(name: string, webContentDir?: string): Template {
  const app = buildApp({ stage: 'dev', env: {}, ...(webContentDir ? { webContentDir } : {}) });
  return Template.fromStack(app.node.findChild(name) as never);
}

describe('web app hosting (decision 0011)', () => {
  const web = stack('jobdeputy-dev-web');
  const dns = stack('jobdeputy-dev-web-dns');

  it('serves dev at dev.jobdeputy.com and prod at jobdeputy.com (#305, decision 0032)', () => {
    expect(WEB_SITES.dev?.domain).toBe('dev.jobdeputy.com');
    expect(WEB_SITES.prod?.domain).toBe('jobdeputy.com');
    const prod = buildApp({ stage: 'prod', env: {} }).node.children.map((c) => c.node.id);
    expect(prod.filter((id) => id.includes('web')).sort()).toEqual([
      'jobdeputy-prod-web',
      'jobdeputy-prod-web-apex-dns',
      'jobdeputy-prod-web-dns',
    ]);
  });

  it('serves the page the crawler’s user agent links to on prod’s own site (#384)', () => {
    // A move of prod's address must move the user agent's link with it.
    const page = new URL(CRAWLER_PAGE_URL);
    expect(page.protocol).toBe('https:');
    expect(page.hostname).toBe(WEB_SITES.prod?.domain);
    expect(CRAWLER_USER_AGENT).toContain(`(+${CRAWLER_PAGE_URL})`);
  });

  it('names prod’s own MCP server in the pages the build renders (#603)', () => {
    if (!WEB_SITES.prod) throw new Error('No prod site');
    expect(PROD_MCP_URL).toBe(`https://${apiDomainName(WEB_SITES.prod)}${MCP_PATH}`);
  });

  it('redirects app.jobdeputy.com and www to jobdeputy.com, on one certificate (decision 0032)', () => {
    const app = buildApp({ stage: 'prod', env: {} });
    const zone = (id: string) =>
      Template.fromStack(app.node.findChild(id) as never).findResources('AWS::Route53::HostedZone');
    // app.jobdeputy.com keeps its own zone (its first stack); jobdeputy.com has a new one.
    expect(Object.values(zone('jobdeputy-prod-web-dns'))[0]?.Properties.Name).toBe(
      'app.jobdeputy.com.',
    );
    expect(Object.values(zone('jobdeputy-prod-web-apex-dns'))[0]?.Properties.Name).toBe(
      'jobdeputy.com.',
    );
    const prodWeb = Template.fromStack(app.node.findChild('jobdeputy-prod-web') as never);
    prodWeb.hasResourceProperties('AWS::CertificateManager::Certificate', {
      DomainName: 'jobdeputy.com',
      SubjectAlternativeNames: ['app.jobdeputy.com', 'www.jobdeputy.com'],
    });
    prodWeb.hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: Match.objectLike({
        Aliases: ['jobdeputy.com', 'app.jobdeputy.com', 'www.jobdeputy.com'],
        DefaultCacheBehavior: Match.objectLike({
          FunctionAssociations: [Match.objectLike({ EventType: 'viewer-request' })],
        }),
      }),
    });
    // The app.jobdeputy.com records keep their ids (SiteA, SiteAaaa), so the deploy never makes a
    // second record of the same name; jobdeputy.com's and www's are new.
    const records = Object.keys(prodWeb.findResources('AWS::Route53::RecordSet'));
    for (const id of ['SiteA', 'SiteAaaa', 'ApexA', 'ApexAaaa', 'WwwA', 'WwwAaaa']) {
      expect(records.some((r) => new RegExp(`^${id}[0-9A-F]{8}$`).test(r))).toBe(true);
    }
    expect(Object.keys(prodWeb.findResources('AWS::CloudFront::Function'))).toHaveLength(1);
    // Prod's function keeps its id, so a deploy changes its code and never replaces it.
    expect(Object.keys(prodWeb.findResources('AWS::CloudFront::Function'))[0]).toMatch(/^Redirect/);
  });

  it('the redirect keeps the path and query, and lets the site itself through', () => {
    // biome-ignore lint/security/noGlobalEval: the function's own source, run as CloudFront would.
    const handler = new Function(`${viewerRequestCode('jobdeputy.com')}; return handler;`)() as (
      e: unknown,
    ) => { statusCode?: number; headers?: { location?: { value: string } } };
    const request = (host: string, uri: string, querystring = {}) => ({
      request: { uri, querystring, headers: { host: { value: host } } },
    });
    expect(handler(request('jobdeputy.com', '/help')).statusCode).toBeUndefined();
    const moved = handler(
      request('app.jobdeputy.com', '/auth/callback', {
        code: { value: 'x1' },
        state: { value: 'y', multiValue: [{ value: 'y' }, { value: 'z' }] },
      }),
    );
    expect(moved.statusCode).toBe(301);
    expect(moved.headers?.location?.value).toBe(
      'https://jobdeputy.com/auth/callback?code=x1&state=y&state=z',
    );
    expect(handler(request('www.jobdeputy.com', '/')).headers?.location?.value).toBe(
      'https://jobdeputy.com/',
    );
  });

  it('asks for the page the build rendered at a path without an extension (#603)', () => {
    for (const [stage, domain] of [
      ['dev', 'dev.jobdeputy.com'],
      ['prod', 'jobdeputy.com'],
    ] as const) {
      const app = buildApp({ stage, env: {} });
      const site = Template.fromStack(app.node.findChild(`jobdeputy-${stage}-web`) as never);
      const [fn] = Object.values(site.findResources('AWS::CloudFront::Function'));
      site.hasResourceProperties('AWS::CloudFront::Distribution', {
        DistributionConfig: Match.objectLike({
          DefaultCacheBehavior: Match.objectLike({
            FunctionAssociations: [Match.objectLike({ EventType: 'viewer-request' })],
          }),
        }),
      });
      // The deployed source itself, run as CloudFront would.
      const handler = new Function(`${fn?.Properties.FunctionCode}; return handler;`)() as (
        e: unknown,
      ) => { uri: string };
      const asked = (uri: string) =>
        handler({ request: { uri, querystring: {}, headers: { host: { value: domain } } } }).uri;
      expect(asked('/')).toBe('/home.html');
      expect(asked('/ats-checker')).toBe('/ats-checker.html');
      expect(asked('/help/')).toBe('/help.html');
      // The signed-in app's addresses, and what lies under them, are the app itself: a 200. A
      // job's ID may hold a dot, which must not make it a file.
      // #1245: the Dashboard at its address now, and at the one before (the app sends it on).
      expect(APP_ONLY_PATHS).toEqual(expect.arrayContaining(['/dashboard', '/today']));
      for (const path of APP_ONLY_PATHS) {
        const bare = path.replace(/\/$/, '');
        for (const uri of [bare, `${bare}/`, `${bare}/abc`, `${bare}/a.b`]) {
          expect(asked(uri)).toBe('/index.html');
        }
      }
      // Anything else has no file, so the 403 and 404 rule below answers: a page of the domain's
      // earlier site, and an address that only starts like one of the app's.
      expect(asked('/fulfillment-centre-manager-at-omnibiz-africa/')).toBe(
        '/fulfillment-centre-manager-at-omnibiz-africa.html',
      );
      expect(asked('/matches-old')).toBe('/matches-old.html');
      for (const file of ['/index.html', '/config.json', '/robots.txt', '/assets/app-1a.js']) {
        expect(asked(file)).toBe(file);
      }
    }
  });

  it('leaves managed login’s own address out of prod’s first deploy (#305, decision 0021)', () => {
    const cell = (signInDomain: boolean) =>
      JSON.stringify(
        Template.fromStack(
          buildApp({ stage: 'prod', env: {}, signInDomain }).node.findChild(
            'jobdeputy-prod-iad',
          ) as never,
        ).toJSON(),
      );
    expect(cell(true)).toContain('auth.jobdeputy.com');
    expect(cell(false)).not.toContain('auth.jobdeputy.com');
  });

  it('keeps the delegated zone when its stack is deleted', () => {
    dns.hasResource('AWS::Route53::HostedZone', {
      DeletionPolicy: 'Retain',
      Properties: { Name: 'dev.jobdeputy.com.' },
    });
  });

  it('keeps the site in a private, encrypted, HTTPS-only bucket that only CloudFront reads', () => {
    web.hasResourceProperties('AWS::S3::Bucket', {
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
    });
    web.hasResourceProperties('AWS::S3::BucketPolicy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Effect: 'Deny',
            Condition: { Bool: { 'aws:SecureTransport': 'false' } },
          }),
          Match.objectLike({
            Effect: 'Allow',
            Action: 's3:GetObject',
            Principal: { Service: 'cloudfront.amazonaws.com' },
          }),
        ]),
      },
    });
    web.resourceCountIs('AWS::CloudFront::OriginAccessControl', 1);
  });

  it('answers only on its domain, over HTTPS (TLS 1.2+), from the cheapest edge set', () => {
    web.hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: Match.objectLike({
        Aliases: ['dev.jobdeputy.com'],
        DefaultRootObject: 'index.html',
        PriceClass: 'PriceClass_100',
        ViewerCertificate: Match.objectLike({ MinimumProtocolVersion: 'TLSv1.2_2021' }),
        DefaultCacheBehavior: Match.objectLike({
          ViewerProtocolPolicy: 'redirect-to-https',
          AllowedMethods: ['GET', 'HEAD'],
        }),
      }),
    });
    web.hasResourceProperties('AWS::CertificateManager::Certificate', {
      DomainName: 'dev.jobdeputy.com',
      ValidationMethod: 'DNS',
    });
  });

  it('answers a path with no file with a real 404, the app as its page', () => {
    web.hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: Match.objectLike({
        CustomErrorResponses: [403, 404].map((code) => ({
          ErrorCode: code,
          ResponseCode: 404,
          ResponsePagePath: '/index.html',
          ErrorCachingMinTTL: 0,
        })),
      }),
    });
  });

  it('sends a same-origin CSP, HSTS, and no-framing headers', () => {
    const csp = webCsp('us-east-1');
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain('unsafe-');
    // Sign-in talks to the US cell's Cognito, and nothing else beyond this origin; a site
    // without sign-in talks to itself only.
    expect(csp).toContain("connect-src 'self' https://cognito-idp.us-east-1.amazonaws.com;");
    expect(webCsp()).toContain("connect-src 'self';");
    // The cell's own origins (its API and documents bucket) follow Cognito.
    expect(webCsp('us-east-1', 'https://a.example https://b.example')).toContain(
      "connect-src 'self' https://cognito-idp.us-east-1.amazonaws.com https://a.example https://b.example;",
    );
    web.hasResourceProperties('AWS::CloudFront::ResponseHeadersPolicy', {
      ResponseHeadersPolicyConfig: Match.objectLike({
        SecurityHeadersConfig: Match.objectLike({
          // Joined at deploy time with the cell's origins, read from its SSM parameter.
          ContentSecurityPolicy: {
            ContentSecurityPolicy: {
              'Fn::Join': [
                '',
                [
                  Match.stringLikeRegexp(
                    "connect-src 'self' https://cognito-idp\\.us-east-1\\.amazonaws\\.com $",
                  ),
                  { Ref: Match.stringLikeRegexp('webconnectsrc') },
                  Match.stringLikeRegexp("^; object-src 'none'"),
                ],
              ],
            },
            Override: true,
          },
          StrictTransportSecurity: Match.objectLike({ AccessControlMaxAgeSec: 31536000 }),
          FrameOptions: { FrameOption: 'DENY', Override: true },
        }),
        // #167 (ZAP baseline): unused features off, the site's own window and files, no Server.
        CustomHeadersConfig: {
          Items: [
            {
              Header: 'Permissions-Policy',
              // The app writes to the clipboard: never turned off here.
              Value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
              Override: true,
            },
            { Header: 'Cross-Origin-Opener-Policy', Value: 'same-origin', Override: true },
            { Header: 'Cross-Origin-Resource-Policy', Value: 'same-origin', Override: true },
            // #734: dev is not for search engines.
            { Header: 'X-Robots-Tag', Value: 'noindex', Override: true },
          ],
        },
        RemoveHeadersConfig: { Items: [{ Header: 'Server' }] },
      }),
    });
  });

  it('points the domain at CloudFront over IPv4 and IPv6', () => {
    for (const Type of ['A', 'AAAA']) {
      web.hasResourceProperties('AWS::Route53::RecordSet', {
        Name: 'dev.jobdeputy.com.',
        Type,
        AliasTarget: Match.objectLike({ HostedZoneId: Match.anyValue() }),
      });
    }
  });

  it('uploads the built app and refreshes CloudFront only when given the build', () => {
    web.resourceCountIs('Custom::CDKBucketDeployment', 0);
    const dist = mkdtempSync(join(tmpdir(), 'web-dist-'));
    writeFileSync(join(dist, 'index.html'), '<!doctype html><title>t</title>');
    const withContent = stack('jobdeputy-dev-web', dist);
    withContent.hasResourceProperties('Custom::CDKBucketDeployment', {
      DistributionPaths: ['/*'],
      Prune: true,
    });
    withContent.hasResourceProperties('AWS::Logs::LogGroup', { RetentionInDays: 14 });
  });

  it('uploads the scripts before the pages, and keeps the earlier releases’ for open tabs', () => {
    const uploads = stack('jobdeputy-dev-web', builtApp()).findResources(
      'Custom::CDKBucketDeployment',
    );
    const pick = (prune: boolean) => {
      const found = Object.entries(uploads).filter(([, each]) => each.Properties.Prune === prune);
      expect(found).toHaveLength(1);
      return found[0] as [string, (typeof uploads)[string]];
    };
    const [assetsId, assets] = pick(false);
    const [, content] = pick(true);
    expect(assets.Properties).toMatchObject({
      Exclude: ['*'],
      Include: ['assets/*'],
      SystemMetadata: { 'cache-control': 'public, max-age=31536000, immutable' },
    });
    // The upload that deletes what the build no longer has never touches them.
    expect(content.Properties.Exclude).toEqual(['assets/*']);
    expect(content.DependsOn).toContain(assetsId);
    // Both read the one build.
    expect(content.Properties.SourceObjectKeys).toContain(assets.Properties.SourceObjectKeys[0]);
  });

  it('expires none of the site’s files: the current release’s may be as old as any', () => {
    for (const site of Object.values(
      stack('jobdeputy-dev-web', builtApp()).findResources('AWS::S3::Bucket'),
    )) {
      expect(site.Properties.LifecycleConfiguration).toBeUndefined();
    }
  });

  it('lets search engines list prod only: any other site says noindex, where crawlers can read it (#604, #734)', () => {
    // Dev and prod upload the same build, whose robots.txt is prod's.
    const dist = builtApp();
    writeFileSync(join(dist, 'robots.txt'), 'the build’s');
    writeFileSync(join(dist, 'sitemap.xml'), '<urlset/>');
    const uploaded = (stage: 'dev' | 'prod', file: string) => {
      const app = buildApp({ stage, env: {}, webContentDir: dist });
      const outDir = app.synth().directory;
      const web = Template.fromStack(app.node.findChild(`jobdeputy-${stage}-web`) as never);
      const [deployment] = Object.values(
        web.findResources('Custom::CDKBucketDeployment', { Properties: { Prune: true } }),
      ) as {
        Properties: { SourceObjectKeys: string[] };
      }[];
      // Every copy of the file among the sources: two would leave the winner to their order.
      return (deployment?.Properties.SourceObjectKeys ?? [])
        .map((key) => join(outDir, `asset.${key.replace(/\.zip$/, '')}`, file))
        .filter((path) => existsSync(path))
        .map((path) => readFileSync(path, 'utf8'));
    };
    expect(uploaded('prod', 'robots.txt')).toEqual(['the build’s']);
    expect(uploaded('dev', 'robots.txt')).toEqual([UNLISTED_ROBOTS_TXT]);
    // An empty Disallow blocks nothing: a blocked crawler would never see the header below.
    expect(UNLISTED_ROBOTS_TXT).toBe('User-agent: *\nDisallow:\n');
    const robotsHeaders = (stage: 'dev' | 'prod') => {
      const app = buildApp({ stage, env: {} });
      const site = Template.fromStack(app.node.findChild(`jobdeputy-${stage}-web`) as never);
      return Object.values(site.findResources('AWS::CloudFront::ResponseHeadersPolicy')).flatMap(
        (policy) =>
          policy.Properties.ResponseHeadersPolicyConfig.CustomHeadersConfig.Items.filter(
            (item: { Header: string }) => item.Header.toLowerCase() === 'x-robots-tag',
          ).map((item: { Value: string }) => item.Value),
      );
    };
    expect(robotsHeaders('dev')).toEqual(['noindex']);
    // On prod it would take the whole site out of search.
    expect(robotsHeaders('prod')).toEqual([]);
    expect(uploaded('prod', 'sitemap.xml')).toEqual(['<urlset/>']);
    expect(Object.entries(WEB_SITES).filter(([, site]) => site?.searchable)).toHaveLength(1);
  });

  it("writes the US cell's sign-in config to the site's config.json, through SSM", () => {
    const app = buildApp({ stage: 'dev', env: {}, webContentDir: builtApp() });
    const parameter = webSignInParameter('dev', 'iad');
    // The cell writes it: JSON naming its pool and web client (joined in at deploy time).
    const cell = Template.fromStack(app.node.findChild('jobdeputy-dev-iad') as never);
    const written = Object.values(cell.findResources('AWS::SSM::Parameter')).find(
      (r) => r.Properties.Name === parameter,
    );
    const value = JSON.stringify(written?.Properties.Value);
    expect(value).toMatch(/userPoolId.*Ref.*AuthUserPool/);
    expect(value).toMatch(/userPoolClientId.*Ref.*AuthUserPoolWebClient/);
    // #359: the API's own address (api.<site>).
    expect(value).toMatch(/apiUrl.{0,10}https:\/\/api\.dev\.jobdeputy\.com\\"/);
    // #111: managed login on the site's own sign-in domain.
    // A bare host name (Amplify's oauth.domain): the third part of https://auth.<site>.
    expect(value).toMatch(
      /authDomain.*Fn::Select.*2.*Fn::Split.*\/.*https:\/\/.*Ref.*AuthUserPoolSignInDomain/,
    );
    // And the origins the site may call there: exactly its API, its documents bucket, and
    // managed login (Amplify calls its token and revoke endpoints, #111).
    const origins = JSON.stringify(
      Object.values(cell.findResources('AWS::SSM::Parameter')).find(
        (r) => r.Properties.Name === webConnectParameter('dev', 'iad'),
      )?.Properties.Value,
    );
    expect(origins).toMatch(
      /https:\/\/api\.dev\.jobdeputy\.com .*https:\/\/.*DocumentsBucket.*RegionalDomainName.*https:\/\/.*AuthUserPoolSignInDomain/,
    );
    // …and the site reads it at deploy time, after the cell: no stack export, so the pool and
    // client can still be replaced.
    const webStack = app.node.findChild('jobdeputy-dev-web') as never;
    const web = Template.fromStack(webStack);
    expect(JSON.stringify(web.toJSON())).not.toContain('"Fn::ImportValue":"jobdeputy-dev-iad:');
    expect(Object.values(web.findParameters('*')).map((p) => p.Default)).toContain(parameter);
    const [deployment] = Object.values(
      web.findResources('Custom::CDKBucketDeployment', { Properties: { Prune: true } }),
    ) as {
      Properties: { SourceObjectKeys: unknown[] };
    }[];
    // The build, dev's own robots.txt (#604), and config.json.
    expect(deployment?.Properties.SourceObjectKeys).toHaveLength(3);
    expect(
      (webStack as { dependencies: { stackName: string }[] }).dependencies.map((d) => d.stackName),
    ).toContain('jobdeputy-dev-iad');
  });

  it('will not sign people in to a cell in another Region or account, or an unknown one (0004)', () => {
    const app = new App();
    const india = new CellStack(app, 'jobdeputy-dev-bom', {
      stage: 'dev',
      cell: 'bom',
      env: { region: 'ap-south-1' },
    });
    const personal = new CellStack(app, 'jobdeputy-dev-alice-iad', {
      stage: 'dev',
      cell: 'iad',
      owner: 'alice',
      env: { region: 'us-east-1' },
    });
    const zone = new WebDnsStack(app, 'dns', { domain: 'x.example', env: { region: 'us-east-1' } });
    const site = (id: string, signIn: CellStack, region?: string) =>
      new WebStack(app, id, {
        domain: 'x.example',
        zone: zone.zone,
        ...(region ? { env: { region } } : {}),
        signIn,
      });
    expect(() => site('a', india, 'us-east-1')).toThrow(
      'cannot sign people in to a cell in ap-south-1',
    );
    expect(() => site('b', india)).toThrow('need a known Region');
    expect(() => site('c', personal, 'us-east-1')).toThrow('writes no web config');
    // Same Region, another account: the parameter could not be read there.
    const elsewhere = new CellStack(app, 'jobdeputy-dev-iad', {
      stage: 'dev',
      cell: 'iad',
      env: { region: 'us-east-1', account: '111111111111' },
    });
    expect(
      () =>
        new WebStack(app, 'd', {
          domain: 'x.example',
          zone: zone.zone,
          env: { region: 'us-east-1', account: '222222222222' },
          signIn: elsewhere,
        }),
    ).toThrow('must be in the same account');
  });

  it('writes no sign-in parameter from personal or PR stacks (they have no site)', () => {
    const personal = buildApp({ stage: 'dev', env: {}, owner: 'alice' });
    const cell = personal.node.children.find((c) => c.node.id.endsWith('-iad'));
    const parameters = Template.fromStack(cell as never).findResources('AWS::SSM::Parameter');
    expect(JSON.stringify(parameters)).not.toContain('web-sign-in');
  });

  it('refuses to build when the web app has not been built', () => {
    expect(() =>
      buildApp({ stage: 'dev', env: {}, webContentDir: join(tmpdir(), 'no-such-web-dist') }),
    ).toThrow(/web app is not built/);
  });

  it('gives personal and PR stacks no web app', () => {
    const ids = buildApp({ stage: 'dev', owner: 'pr42', env: {} }).node.children.map(
      (c) => c.node.id,
    );
    expect(ids).toEqual(['jobdeputy-dev-pr42-iad']);
  });

  it('passes every guard with the upload included', () => {
    const dist = mkdtempSync(join(tmpdir(), 'web-dist-'));
    writeFileSync(join(dist, 'index.html'), '<!doctype html><title>t</title>');
    expect(checkGuards(buildApp({ stage: 'dev', env: {}, webContentDir: dist }))).toEqual([]);
  });
  it("lets only the site's origin call the site cell's API and post its uploads (#33)", () => {
    const app = buildApp({ stage: 'dev', env: {} });
    const cell = Template.fromStack(app.node.findChild('jobdeputy-dev-iad') as never);
    cell.hasResourceProperties('AWS::ApiGatewayV2::Api', {
      Name: 'jobdeputy-dev-iad',
      CorsConfiguration: {
        AllowOrigins: ['https://dev.jobdeputy.com'],
        AllowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
        AllowHeaders: ['authorization', 'content-type'],
        // #164: each call's requestId, which a report of a problem attaches.
        ExposeHeaders: ['retry-after', 'apigw-requestid'],
        MaxAge: 3600,
      },
    });
    cell.hasResourceProperties('AWS::S3::Bucket', {
      CorsConfiguration: {
        CorsRules: [
          {
            AllowedOrigins: ['https://dev.jobdeputy.com'],
            AllowedMethods: ['POST'],
            MaxAge: 3600,
          },
        ],
      },
    });
    // Personal and PR stacks: no browser may call them.
    const personal = buildApp({ stage: 'dev', env: {}, owner: 'alice' });
    const own = Template.fromStack(
      personal.node.children.find((c) => c.node.id.endsWith('-iad')) as never,
    );
    expect(JSON.stringify(own.findResources('AWS::ApiGatewayV2::Api'))).not.toContain('Cors');
    expect(JSON.stringify(own.findResources('AWS::S3::Bucket'))).not.toContain('CorsConfiguration');
  });
});

function builtApp(): string {
  const dist = mkdtempSync(join(tmpdir(), 'web-dist-'));
  writeFileSync(join(dist, 'index.html'), '<!doctype html><title>t</title>');
  return dist;
}
