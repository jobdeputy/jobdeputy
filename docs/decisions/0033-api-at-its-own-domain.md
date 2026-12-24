# 0033: The API answers at `api.<site>`, and the MCP server's URL is under it

- **Status:** Accepted
- **Date:** 2026-12-06
- **Task:** #359 (the maintainer chose `api.jobdeputy.com` on 2026-12-06)

## Context

The API was reached only at API Gateway's own address (`https://<id>.execute-api.us-east-1.amazonaws.com`). That address is also the MCP server's URL: the identifier of its Cognito resource server, what its metadata advertises and what every connector points at (decision [0023](0023-mcp-server-sign-in-through-cognito.md)). The Claude directory listing (#244) and the ChatGPT app directory (#307) name one URL for everyone. A raw AWS address looks untrustworthy, and it changes whenever the API is rebuilt, which would break every connector and the listing.

## Options considered

1. **A regional custom domain on the HTTP API at `api.<site>` (chosen).** Free (custom domains for HTTP APIs and ACM public certificates cost nothing), its certificate is checked in the site's zone as `auth.<site>`'s is, and one address serves the web app, the extension, the tests and the MCP server.
2. **`mcp.<site>` for the MCP route only.** The same work, but two addresses for one API.
3. **`<site>/mcp` through the site's CloudFront distribution.** One host, but a second path into the API through CloudFront, with its own caching and header rules to get right for a sign-in flow.

## Decision

- Shared stacks with a site get `api.<site>` (`api.jobdeputy.com` in prod, `api.dev.jobdeputy.com` on dev): an ACM certificate validated in the site's zone, an API Gateway domain name mapped to the `$default` stage, and an A alias record (`infra/lib/cell-stack.ts`, `apiDomainName` in `infra/config/web.ts`).
- Everything the stack hands out uses it: the `ApiUrl` output (tests, the extension's build), the web config's `apiUrl` and `mcp.url`, the CSP's connect-src, and the MCP server's URL (`MCP_RESOURCE` and the resource server's identifier).
- Personal and PR stacks have no site and keep the execute-api address.
- The execute-api address stays enabled. It still answers, but nothing hands it out, and MCP tokens bound to it are no longer accepted.

## Why

- The listed URL outlives the API: a rebuilt API needs only a new mapping and record.
- One address for the whole API, and no new path through CloudFront.

## Consequences

- The resource server's identifier changes, so CloudFormation replaces it on the first deploy. A connector saved with the old execute-api URL can't sign in again (its metadata now names another resource, and Cognito refuses the old `resource`): it must be removed and added again with `https://api.<site>/mcp`. Tell anyone invited before the change. Pre-launch and invite-only, so acceptable.
- `api.<site>` has an A record only: a regional API Gateway domain serves IPv4 unless it is made dual-stack.
- Prod also has a TXT record at `_glama-claim.api.jobdeputy.com`, which claims our entry in the Glama directory (#789, [runbook](../runbooks/search-engines.md#mcp-directories)).
- The first deploy with this change waits for the certificate's DNS check in the site's zone (minutes).
- A change to the user pool's resource server, or to this domain, now touches every connector: treat the URL as permanent.
