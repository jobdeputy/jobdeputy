# Search engines: Google and Bing

Where to see how jobdeputy.com stands in search, and what keeps our access working (#606). Set up on 2026-12-22.

| | Google Search Console | Bing Webmaster Tools |
|---|---|---|
| **Where** | <https://search.google.com/search-console> | <https://www.bing.com/webmasters> |
| **Owner** | the maintainer's Google account | the same Google account |
| **Property** | the domain `jobdeputy.com`, with its subdomains | `https://jobdeputy.com/`, imported from Google |
| **Proof of ownership** | a DNS TXT record (below) | view-only access to Search Console, which Bing checks from time to time |
| **Sitemap** | `https://jobdeputy.com/sitemap.xml` | the same, submitted by hand: the import didn't bring it |

Only the maintainer signs in. The account's address is not written here, as the repository is public.

## Keep the TXT record

`google-site-verification=…` at the top of the jobdeputy.com zone, in **prod's account** ([0032](../decisions/0032-jobdeputy-com-is-prods-zone.md)). Google checks it again from time to time: without it we lose access, and Bing may too. It was added by hand, so no stack holds it: **copy it along if the zone ever moves.**

A name has one TXT record set, so another service's TXT value is added to this one, never put in its place.

## A page is missing from Google

1. In Search Console, paste its address in the box at the top (*URL inspection*). It says whether the page is indexed, when Google last read it, and why not if it isn't.
2. *Test live URL* shows the page as Google sees it now.
3. After a fix is live on prod, *Request indexing*. Asking again doesn't move it up the queue. A new read can take days to weeks.

What a crawler gets is decided in the code: the public pages' own files (`apps/web/prerender.ts`), the sitemap and robots.txt (`apps/web/search-files.ts`). dev is kept out of search on purpose (`noindex`, `infra/lib/web-stack.ts`).
