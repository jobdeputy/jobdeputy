# 0032: Prod serves jobdeputy.com, and the jobdeputy.com zone moves into prod's account

- **Status:** Accepted
- **Date:** 2026-12-05
- **Task:** #305 (the maintainer chose jobdeputy.com, with app.jobdeputy.com redirecting to it, and the zone move, on 2026-12-05)

## Context

Prod's first deploy (2026-12-05) served the web app at **app.jobdeputy.com**, a zone in prod's account delegated from the jobdeputy.com zone in the management account (decision [0011](0011-web-hosting.md)). jobdeputy.com itself answered nothing. The maintainer wants the app at **jobdeputy.com**, with app.jobdeputy.com sending people there.

A stage's web stack makes its certificate's DNS checks and the site's alias records in its own zone. The apex of a domain can't be delegated, so the stack can't make records at jobdeputy.com while that zone is in another account. Nobody had an account in prod yet, nothing was listed anywhere, and prod's own sign-in address (`auth.<site>`, decision [0021](0021-one-sign-in-through-managed-login.md)) wasn't made yet, so this was the cheapest moment to change the address.

## Options considered

1. **Move the jobdeputy.com zone into prod's account (chosen).** The web stack works as it does for dev: the site at its zone's apex, the certificate checked in its own zone. One more zone ($0.50 a month) until the old one is deleted, and the zone's other records (mail, the dev delegation) then live in prod's account.
2. **Keep the zone in the management account** and give prod's deploy a role there that may write only the site's names. Nothing moves, but the certificate's DNS checks would need custom resources across accounts, which are harder to deploy and to test.
3. **Keep app.jobdeputy.com and redirect jobdeputy.com to it.** Simplest, but not what the maintainer wants.

## Decision

- **Prod's site is `jobdeputy.com`** (`WEB_SITES.prod` in `infra/config/web.ts`). Its zone is held by the new stack **`jobdeputy-prod-web-apex-dns`**.
- **`app.jobdeputy.com` and `www.jobdeputy.com` answer with a 301 to `https://jobdeputy.com`,** keeping the path and query. It's one CloudFront distribution and one certificate for all three names, and a CloudFront Function on viewer requests sends any other host to the site (within the free tier at our traffic). app.jobdeputy.com keeps its own zone and stack (`jobdeputy-prod-web-dns`, unchanged), still delegated from jobdeputy.com, so its records stay where they are. Swapping that stack's zone in place would change a value the web stack uses, which CloudFormation refuses.
- **The move** is `infra/bootstrap/10-move-apex-zone.sh` (maintainer only):
  1. deploy the new zone;
  2. copy every record of the old one except its own NS and SOA (mail: MX, DKIM, MAIL FROM, DMARC; the dev and app delegations);
  3. check them;
  4. with `MOVE=1`, point the domain's registration (Route 53 Domains, management account) at the new zone.

  Both zones answer alike while resolvers switch, so mail doesn't drop. With `BRIDGE=1` it also puts the site's own records (jobdeputy.com and www, aliases to prod's distribution) in the old zone. Without them, a resolver still on the old name servers finds no site: the first release serving jobdeputy.com failed its checks from GitHub's runners that way and rolled back (2026-12-05). The old zone is deleted by hand after two days (the .com delegation's TTL).
- **Mail stays in the management account** (decision [0031](0031-email-through-ses-in-the-management-account.md)): SES checks DNS wherever the zone is. `08-mail.sh` and `05-delegate-web-zone.sh` now write to the zone through `ZONE_PROFILE` (default `jobdeputy-prod-iad`).
- **Sign-in** becomes `auth.jobdeputy.com` when step 9 of the prod launch runbook turns it on. The web client's callback and CORS origins are `https://jobdeputy.com`.
- **Order:** the zone moves and the switch has spread **before** the release that serves jobdeputy.com is approved, or its certificate can't be checked.

## Why

- The maintainer's call: one short address for people, the brand domain.
- Option 1 keeps prod's web stack the same as dev's (a site at its own zone's apex), with no code across accounts.

## Consequences

- The jobdeputy.com zone, and so the mail records and dev's delegation, are managed from prod's account. Agents are read-only there (#317); the maintainer is the only admin.
- The management account keeps the domain's registration, SES and the old zone until it's deleted.
- The landing page is the app's own (its signed-out home), so jobdeputy.com needs no separate site.
- Old links to app.jobdeputy.com keep working through the redirect.
