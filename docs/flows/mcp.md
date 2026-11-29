# MCP server: JobDeputy in Claude (#122)

Decision: [0023](../decisions/0023-mcp-server-sign-in-through-cognito.md).

## Connecting (once)

```mermaid
sequenceDiagram
  autonumber
  participant C as Claude (claude.ai, Desktop, Code)
  participant M as MCP Lambda (POST /mcp)
  participant L as Managed login (auth.<site>, Cognito)
  participant B as The person's browser
  C->>M: POST /mcp (no token)
  M-->>C: 401, WWW-Authenticate: Bearer resource_metadata=".../.well-known/oauth-protected-resource/mcp"
  C->>M: GET /.well-known/oauth-protected-resource/mcp
  M-->>C: resource, authorization_servers: [the pool's issuer]
  C->>L: the issuer's OpenID discovery (Cognito has no RFC 8414 document)
  C->>B: open /oauth2/authorize (MCP client ID, PKCE S256, resource)
  B->>L: sign in, or reuse the shared session (0022): no password
  L-->>C: code to claude.ai (or claude.com)/api/mcp/auth_callback, or localhost:47823/callback (Claude Code)
  C->>L: POST /oauth2/token (code + PKCE verifier, resource)
  Note over L: resource is a registered resource server (the MCP URL), else invalid_grant
  L-->>C: access token (1 h, aud = the MCP URL), refresh token (30 days)
```

## Each tool call

```mermaid
sequenceDiagram
  autonumber
  participant C as Claude
  participant M as MCP Lambda
  participant A as The app's own route() (profile, jobs, documents, crawls), in-process
  participant D as DynamoDB (reads only)
  C->>M: POST /mcp, Bearer token, JSON-RPC tools/call
  M->>M: aws-jwt-verify: this pool, an access token, client_id = MCP client
  M->>A: the route (e.g. GET /me/matches) with the caller's claims
  A->>D: the caller's own items
  A-->>M: the API's JSON (or a problem)
  M-->>C: the tool's text, then "Open in JobDeputy: <its page>" (a problem: isError)
  Note over M,A: get_overview reads profile, matches, applications (newest 50),<br/>résumés and searches at once, and answers with counts, next steps and page links
  M->>M: log: userId, tool, outcome, ms (never values)
```

## Stored

Nothing new: the tokens live in Claude, and the tools read what the app already stores.
