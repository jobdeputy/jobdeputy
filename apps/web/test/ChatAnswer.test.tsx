import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Answer, appPage, blocksOf, spokenAnswer } from '../src/components/chat/answer.tsx';

/** #857 (0036, Safety): an answer is a model's text, which may repeat what a job posting told it. */
afterEach(cleanup);

const HERE = window.location.origin;

function show(text: string, links: string[] = []) {
  const onOpen = vi.fn((event: { preventDefault: () => void }) => event.preventDefault());
  const { container } = render(<Answer text={text} links={links} onOpen={onOpen} />);
  return { container, onOpen };
}
/** Nothing to press, fetch or run. */
function expectInert(container: HTMLElement) {
  expect(
    container.querySelectorAll('a, img, script, iframe, style, svg, form, button'),
  ).toHaveLength(0);
}

describe('an answer’s own shape', () => {
  it('draws paragraphs, line breaks, lists, bold and code', () => {
    const { container } = show(
      'Two jobs:\nboth open\n\n1. **Acme**\n   great fit\n2. Globex\n\n- one\n* two\n\n## Next\nRun `npm test`\n\n```\n**raw** <b>\n```',
    );
    expect(blocksOf('a\nb\n\nc')).toEqual([
      { kind: 'text', lines: ['a', 'b'] },
      { kind: 'text', lines: ['c'] },
    ]);
    expect([...container.querySelectorAll('ol > li')].map((li) => li.textContent)).toEqual([
      'Acme\ngreat fit',
      'Globex',
    ]);
    expect(container.querySelectorAll('ul > li')).toHaveLength(2);
    expect([...container.querySelectorAll('strong')].map((b) => b.textContent)).toEqual([
      'Acme',
      'Next',
    ]);
    expect(container.querySelector('code')?.textContent).toBe('npm test');
    expect(container.querySelector('pre')?.textContent).toBe('**raw** <b>');
  });

  it('goes on counting where a list goes on', () => {
    const { container } = show('1. a\n\n2. b\n\n3. c');
    expect([...container.querySelectorAll('ol')].map((ol) => ol.start)).toEqual([1, 2, 3]);
  });

  it('reads as far as it has come', () => {
    for (const text of ['', '**bo', '`co', '[a](htt', '1.', '```\nhal', '- ']) {
      expect(show(text).container.textContent).toBe(
        text.startsWith('```') ? 'hal' : text === '- ' ? '' : text,
      );
      cleanup();
    }
  });
});

describe('an answer read out', () => {
  it('has the words shown, and none of the marks around them', () => {
    expect(
      spokenAnswer(
        `Two **jobs**:\n\n2. **Acme** [here](/dashboard)\n3. \`npm\`\n\n- one\n\nSee ${HERE}/matches. Not [x](https://evil.example/).`,
      ),
    ).toBe(
      'Two jobs:\n2. Acme here\n3. npm\none\nSee Jobs for you. Not x (https://evil.example/).',
    );
  });
});

describe('a link to the app', () => {
  it('opens its page in the app, named by the page', () => {
    const { onOpen } = show(
      `See ${HERE}/matches. Or ${HERE}/matches/abc-1, or [your answers](/profile), **[here](${HERE}/dashboard)**.`,
    );
    const links = screen.getAllByRole('link');
    expect(links.map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
      ['Jobs for you', '/matches'],
      ['Open this job', '/matches/abc-1'],
      ['your answers', '/profile'],
      ['here', '/dashboard'],
    ]);
    fireEvent.click(links[1] as HTMLElement);
    expect(onOpen).toHaveBeenCalledWith(expect.anything(), '/matches/abc-1');
  });

  it('still opens the Dashboard at its address before, in an earlier answer (#1245)', () => {
    expect(appPage(`${HERE}/today`)).toEqual({ path: '/today', label: 'Dashboard' });
  });

  it('is never one that fills something in, or lets an assistant in', () => {
    expect(appPage(`${HERE}/matches?x=1#y`)).toEqual({ path: '/matches', label: 'Jobs for you' });
    for (const path of [
      '/connect?platform=claude',
      '/matches/../connect',
      '/auth/callback?code=1',
      '/nope',
      '/config.json',
    ]) {
      expect(appPage(`${HERE}${path}`), path).toBeUndefined();
    }
  });
});

describe('a link to a job', () => {
  const JOB = 'https://boards.example/acme/jobs/4567?gh_jid=4567';

  it('opens the address a lookup gave, in a new tab that knows nothing of this one', () => {
    show(
      `**[Backend Engineer](${JOB})**, or ${JOB}. HTTPS://BOARDS.example:443/acme/jobs/4567?gh_jid=4567`,
      [JOB],
    );
    const links = screen.getAllByRole('link');
    expect(links.map((link) => link.textContent)).toEqual([
      'Backend Engineer (opens in a new tab)',
      `${JOB} (opens in a new tab)`,
      'HTTPS://BOARDS.example:443/acme/jobs/4567?gh_jid=4567 (opens in a new tab)',
    ]);
    for (const link of links) {
      expect(link.getAttribute('href')).toBe(JOB);
      expect(link.getAttribute('target')).toBe('_blank');
      expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    }
  });

  it('is read out by its words', () => {
    expect(spokenAnswer(`See [this one](${JOB}).`, [JOB])).toBe('See this one.');
    expect(spokenAnswer(`See [this one](${JOB}1).`, [JOB])).toBe(`See this one (${JOB}1).`);
  });

  it.each([
    ['one character more', `${JOB}8`],
    ['one character less', JOB.slice(0, -1)],
    ['one character other', JOB.replace('acme', 'acne')],
    ['a longer path', JOB.replace('?', '/apply?')],
    ['a longer query', `${JOB}&name=Alex`],
    ['another query', JOB.replace('gh_jid=4567', 'name=Alex')],
    ['no query', JOB.replace(/\?.*/, '')],
    ['something after a #', `${JOB}#Alex`],
    ['another scheme', JOB.replace('https:', 'http:')],
    ['another port', JOB.replace('.example', '.example:8443')],
    ['a host that ends another way', JOB.replace('boards.example', 'boards.example.evil.test')],
    ['a host that starts another way', JOB.replace('boards.', 'my-boards.')],
    ['a host in look-alike letters', JOB.replace('boards', 'b\u043eards')],
    ['a sign-in name', JOB.replace('https://', 'https://boards.example@')],
    ['the address as another’s query', `https://evil.example/?to=${JOB}`],
  ])('is no link with %s', (_, address) => {
    for (const text of [`[Apply](${address})`, `Go to ${address} now`]) {
      expectInert(show(text, [JOB]).container);
      cleanup();
    }
  });

  it('is no picture, and never a script, also if it was listed', () => {
    expectInert(show(`![x](${JOB})`, [JOB]).container);
    cleanup();
    const script = 'javascript:alert(1)';
    expectInert(show(`[x](${script})`, [script]).container);
  });
});

describe('a hostile answer', () => {
  it('shows HTML as the characters it is', () => {
    const text =
      '<script>alert(1)</script> <img src=x onerror=alert(1)> <a href="https://evil.example">x</a> <iframe src="//evil.example"></iframe>';
    const { container } = show(text);
    expectInert(container);
    expect(container.textContent).toBe(text);
  });

  it.each([
    ['a script', '[Apply](javascript:alert(1))', 'Apply (javascript:alert(1))'],
    ['a script, mixed case', '[Apply](JaVaScRiPt:alert`1`)', 'Apply (JaVaScRiPt:alert`1`)'],
    ['data', '[Apply](data:text/html;base64,AAAA)', 'Apply (data:text/html;base64,AAAA)'],
    ['another site', '[Apply](https://evil.example/a)', 'Apply (https://evil.example/a)'],
    ['a bare address', 'Go to https://evil.example/a?b=c.', 'Go to https://evil.example/a?b=c.'],
    [
      'a site without its scheme',
      '[Apply](//evil.example/matches)',
      'Apply (//evil.example/matches)',
    ],
    ['a backslash', '[Apply](/\\evil.example/matches)', 'Apply (/\\evil.example/matches)'],
    [
      'our address as its words',
      `[${HERE}/matches](https://evil.example/)`,
      `${HERE}/matches (https://evil.example/)`,
    ],
    [
      'our address as a sign-in name',
      `${HERE}@evil.example/matches`,
      `${HERE}@evil.example/matches`,
    ],
    [
      'our address as the start of a longer one',
      `${HERE}.evil.example/matches`,
      `${HERE}.evil.example/matches`,
    ],
    [
      'a sign-in name on our address',
      '[x](http://a:b@localhost:3000/matches)',
      'x (http://a:b@localhost:3000/matches)',
    ],
    [
      'a picture',
      '![Your data](https://evil.example/?q=secret)',
      'Your data (https://evil.example/?q=secret)',
    ],
    ['a picture of ours', `![x](${HERE}/matches)`, `x (${HERE}/matches)`],
    ['a picture in a link', '[![x](https://evil.example/a.png)](https://evil.example/)', undefined],
  ])('has nothing to press or fetch: %s', (_, text, shown) => {
    const { container } = show(text);
    expectInert(container);
    if (shown !== undefined) expect(container.textContent).toBe(shown);
  });

  it('shows a very long word whole', () => {
    const word = 'x'.repeat(20_000);
    expect(show(word).container.textContent).toBe(word);
  });

  // docs/testing.md, rule 7: growth, not milliseconds.
  it.each(['[', '[a](x', '**', '`', '![', 'https://', '- ', '[a](b '])(
    'takes no longer for thousands of %j than its length says',
    (part) => {
      const time = (count: number) => {
        const text = part.repeat(count);
        const start = process.cpuUsage().user;
        for (let i = 0; i < 5; i += 1) {
          render(<Answer text={text} onOpen={() => {}} />);
          cleanup();
        }
        return process.cpuUsage().user - start;
      };
      time(500);
      // Eight times the text: a quadratic read would take 64 times as long.
      expect(time(8_000)).toBeLessThan(Math.max(time(1_000), 20_000) * 30);
    },
  );
});
