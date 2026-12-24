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

## Guide pages

The site's guides answer what people search for (#788), one page each, listed in the footer's *Guides* column and in the sitemap. So far: `/job-search-with-claude`, `/job-search-with-cursor-vscode-codex` and `/tailor-resume-with-ai`.

**A new guide** needs: its words in `copy.guides` (`apps/web/src/copy/en.ts`), its address in `GUIDE_PATHS` (`apps/web/src/components/public/public-paths.ts`), an entry in `GUIDES` (`guides.ts`), its page in `App.tsx`'s `PublicPage`, and a row in `apps/web/e2e/screens.ts` and `apps/web/e2e/prerender.spec.ts`. The build then writes its file, the sitemap lists it and the footer links it. Keep its claims the same as the privacy policy's and the help page's.

## The repository on GitHub

The repository's topics (#787) are how it shows up in GitHub's topic pages and search: `mcp`, `mcp-server`, `model-context-protocol`, `job-search`, `resume`, `resume-builder`, `cover-letter`, `ats`, `ai-agents`, `claude`, `typescript`, `aws`, `serverless`, `open-source`. Change them on the repository's page (the gear beside *About*) or with `gh repo edit --add-topic` and `--remove-topic`.

## Our pages on other sites

Each of our pages links the others, so a person who finds one finds the rest and a search engine ties them to jobdeputy.com (#765, #782). Only the maintainer signs in to them, and nothing is posted from them without the maintainer asking.

| Page | Address | Where its links to the others are |
|---|---|---|
| Website | <https://jobdeputy.com> | `SOCIAL_PAGES` in `apps/web/src/components/public/public-paths.ts`: the footer's logos and the home page's `sameAs` |
| GitHub | <https://github.com/jobdeputy> | the links line in `README.md`, the same line in the organisation's profile (`profile/README.md` in the `.github` repository), and the organisation's settings (*Social accounts*) |
| LinkedIn | <https://www.linkedin.com/company/jobdeputy> | *Edit page*: the custom button (the website), and the end of the overview (LinkedIn shows those addresses as text, not links) |
| YouTube | <https://www.youtube.com/@jobdeputy> | YouTube Studio, *Customisation*, *Profile*: *Links* |
| Instagram | <https://www.instagram.com/jobdeputy> | *Edit profile*: the bio names the website as text. The profile's link field can only be changed in Instagram's phone app |

**A new page** gets a row here and its address in every place the last column names.

## MCP directories

People look for MCP servers in directories (#789). Ours is remote only (`https://api.jobdeputy.com/mcp`, with sign-in), and accounts are by invitation, so every entry says so.

| Directory | How we are listed |
|---|---|
| [Official MCP Registry](https://registry.modelcontextprotocol.io) | As `io.github.jobdeputy/jobdeputy`, from `server.json` at the repository's root, published by the **MCP Registry** workflow |
| Glama | At <https://glama.ai/mcp/connectors/io.github.jobdeputy/jobdeputy>, read from the official Registry. Claimed with a DNS record (below) |
| PulseMCP | It reads the official Registry; nothing to send. It had not picked the entry up on 2026-12-23 |
| mcpservers.org | At <https://mcpservers.org/servers/jobdeputy-com>, sent with its web form and approved on 2026-12-24 |
| Claude's connector directory | The maintainer's own submission: [claude-directory-listing.md](claude-directory-listing.md) (#244) |

Not used: `punkpeye/awesome-remote-mcp-servers` refuses invitation-only servers (send it once sign-up opens), and mcp.so lists for money only.

**Glama's claim:** prod's cell stack makes a TXT record, `_glama-claim.api.jobdeputy.com`, which proves to Glama that the address is ours. Its value is `GLAMA_CLAIM` in `infra/config/web.ts`. The token is public by design, not a secret. Keep the record: once it is gone, the claim is lost after Glama's 7-day grace period. If Glama gives a new token, change that constant and the value in the test in `infra/test/cell-stack.test.ts`, and release to prod.

**Glama says "Unhealthy"** until a test profile is added on its Admin page (**Test Profile**), because its health check can't sign in without one. Use a dedicated test account, never a real person's and never the monitor account (the same rule as in [claude-directory-listing.md](claude-directory-listing.md)).

**To change the Registry entry:** a published version can never be changed, so edit `server.json` *and* give it a new `version` in the same pull request. Once it is on `main`, start the **MCP Registry** workflow from `main`: first as it is (it only checks the file), then with **Publish** ticked. The workflow signs in with GitHub's own token, which proves the `io.github.jobdeputy` namespace; there is no secret. `infra/test/mcp-registry.test.ts` keeps the entry on prod's address.
