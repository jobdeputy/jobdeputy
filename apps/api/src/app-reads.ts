import { S3Client } from '@aws-sdk/client-s3';
import {
  CatalogSnapshotStore,
  type ProfileRepository,
  type SkillAnswersRepository,
  ssmCatalogSwitchesOrThrow,
} from '@jobdeputy/db';
import type { HttpResponse } from '@jobdeputy/shared';
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import { catalogSearcher } from './catalog-search.js';
import { READ_ROUTES, type ReadToolContext } from './read-tools.js';

/**
 * #857: how the MCP server and the in-app chat run the app's own routes in-process, for the shared
 * read tools (read-tools.ts).
 */

/** One of the app's APIs: its `route`, with its dependencies. */
export type ApiRoute = (event: APIGatewayProxyEventV2WithJWTAuthorizer) => Promise<HttpResponse>;

/** The APIs `READ_ROUTES` names. */
export type ReadApis = Record<(typeof READ_ROUTES)[keyof typeof READ_ROUTES], ApiRoute>;

/** An API Gateway event for one of the app's routes, carrying the caller's claims. */
export function apiEvent(
  routeKey: string,
  claims: Record<string, unknown>,
  requestId: string,
  query?: Record<string, string>,
  path?: Record<string, string>,
): APIGatewayProxyEventV2WithJWTAuthorizer {
  return {
    routeKey,
    ...(query ? { queryStringParameters: query } : {}),
    ...(path ? { pathParameters: path } : {}),
    headers: {},
    requestContext: { requestId, authorizer: { jwt: { claims, scopes: [] } } },
  } as unknown as APIGatewayProxyEventV2WithJWTAuthorizer;
}

/**
 * `ReadToolContext.read` for the caller these claims name. Only the GET routes of `READ_ROUTES`:
 * any other is refused here too, whatever a caller's types say.
 */
export function readAs(
  apis: ReadApis,
  claims: Record<string, unknown>,
  requestId: string,
): ReadToolContext['read'] {
  return async (routeKey, query, path) => {
    if (!Object.hasOwn(READ_ROUTES, routeKey)) throw new Error('Not a route a read tool may use');
    return apis[READ_ROUTES[routeKey]](apiEvent(routeKey, claims, requestId, query, path));
  };
}

/** #614: `ReadToolContext.skillContext` for a person, from their own items. */
export function skillContextFrom(deps: {
  skillAnswers: Pick<SkillAnswersRepository, 'get'>;
  profiles: Pick<ProfileRepository, 'get'>;
}) {
  return async (userId: string) => {
    const [kept, profile] = await Promise.all([
      deps.skillAnswers.get(userId),
      deps.profiles.get(userId),
    ]);
    return { answers: kept?.entries ?? [], held: profile?.skills ?? [] };
  };
}

/** #608: the search of the catalog's published jobs, where the stack names its settings. */
export function catalogSearchFromEnv(): Pick<ReadToolContext, 'searchCatalog'> {
  const { CATALOG_SWITCHES_PARAMETER, DOCUMENTS_BUCKET_NAME } = process.env;
  if (!CATALOG_SWITCHES_PARAMETER || !DOCUMENTS_BUCKET_NAME) return {};
  return {
    searchCatalog: catalogSearcher({
      switches: ssmCatalogSwitchesOrThrow(CATALOG_SWITCHES_PARAMETER),
      store: new CatalogSnapshotStore(new S3Client({}), DOCUMENTS_BUCKET_NAME),
      now: () => Date.now(),
    }),
  };
}
