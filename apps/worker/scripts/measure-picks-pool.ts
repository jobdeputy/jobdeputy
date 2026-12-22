/**
 * #699: memory and time a person of the daily top 3 costs a worker container, on a made-up
 * catalog (no AWS, no real data). Compares reading a country's whole field (before #699) with
 * reading only a US software role's files. The numbers are in docs/flows/daily-picks.md.
 *
 *   node --expose-gc --import tsx apps/worker/scripts/measure-picks-pool.ts 100000 1000000
 */
import { manifestKey, rankPool, type SnapshotLine, shardKey, shardText } from '@jobdeputy/catalog';
import { poolParts } from '../src/daily-picks.js';
import { poolReader, roleFamilies } from '../src/daily-picks-pool.js';

const gc = (globalThis as { gc?: () => void }).gc;
if (!gc) throw new Error('Run with node --expose-gc');
const heapMb = () => {
  gc();
  gc();
  return process.memoryUsage().heapUsed / 1e6;
};

/** The made-up catalog's share of jobs by country and by family of `it`. */
const COUNTRIES = { us: 0.5, gb: 0.25, in: 0.25 };
const FAMILIES: Record<string, { share: number; titles: string[] }> = {
  software: { share: 0.35, titles: ['Backend Engineer', 'Frontend Engineer', 'Software Engineer'] },
  data: { share: 0.15, titles: ['Data Engineer', 'Data Scientist'] },
  cloud: { share: 0.1, titles: ['DevOps Engineer', 'Site Reliability Engineer'] },
  security: { share: 0.05, titles: ['Security Engineer'] },
  qa: { share: 0.05, titles: ['QA Engineer'] },
  'it-support': { share: 0.1, titles: ['IT Support Specialist'] },
  product: { share: 0.08, titles: ['Product Manager'] },
  design: { share: 0.05, titles: ['Product Designer'] },
  tpm: { share: 0.07, titles: ['Technical Program Manager'] },
};
/** A family is split past about 50,000 jobs a file, as the publisher does. */
const SHARD_JOBS = 50_000;
const NOW = Date.parse('2026-12-21T12:00:00Z');
const CITY = {
  us: ['Seattle', 'WA', 'US'],
  gb: ['London', 'England', 'GB'],
  in: ['Bengaluru', 'KA', 'IN'],
};

function line(country: keyof typeof COUNTRIES, family: string, i: number): SnapshotLine {
  const [city, region, code] = CITY[country] as [string, string, string];
  const titles = FAMILIES[family]?.titles as string[];
  const slug = `co${i % 5000}`;
  const seen = new Date(NOW - (i % 40) * 86_400_000).toISOString();
  return {
    boardKey: `greenhouse:${slug}`,
    jobId: `${country}${family}${i}`.padEnd(26, '0'),
    title: `${i % 3 === 0 ? 'Senior ' : ''}${titles[i % titles.length]}`,
    jobUrl: `https://boards.greenhouse.io/${slug}/jobs/${i}`,
    companyName: slug,
    locations: [{ text: `${city}, ${region}`, city, region, country: code }],
    countries: [code],
    field: 'it',
    family,
    occ: { method: 'rule', confidence: 0.9 },
    classifierVersion: 6,
    firstSeenAt: seen,
    changedAt: seen,
    rev: 1,
    dupKey: `${slug}|job ${i}|${city.toLowerCase()}`,
    hasDescription: false,
    source: { adapter: 'greenhouse' },
    seq: 1,
    ...(i % 4 === 0
      ? { salary: { min: 150_000, max: 200_000, currency: 'USD', period: 'year' } }
      : {}),
  } as unknown as SnapshotLine;
}

/** A store that writes each file as it is read, so it holds none itself. */
function madeUpStore(total: number) {
  const families = new Map<string, Record<string, { count: number; shards: number }>>();
  for (const [country, cShare] of Object.entries(COUNTRIES)) {
    const of: Record<string, { count: number; shards: number }> = {};
    for (const [family, { share }] of Object.entries(FAMILIES)) {
      const count = Math.round(total * cShare * share);
      of[family] = { count, shards: Math.max(1, Math.ceil(count / SHARD_JOBS)) };
    }
    families.set(country, of);
  }
  const files = new Map<string, () => string>();
  for (const [country, of] of families) {
    const manifest: Record<string, unknown> = {};
    for (const [family, { count, shards }] of Object.entries(of)) {
      const shardFiles: Record<string, { seq: number; jobs: number }> = {};
      for (let s = 0; s < shards; s++) {
        const name = `${shards}-${s}`;
        const from = Math.floor((count * s) / shards);
        const to = Math.floor((count * (s + 1)) / shards);
        shardFiles[name] = { seq: 1, jobs: to - from };
        files.set(shardKey({ country, field: 'it', family }, name), () => {
          const lines: SnapshotLine[] = [];
          for (let i = from; i < to; i++) lines.push(line(country as 'us', family, i));
          return shardText({ seq: 1, lines, gone: [] });
        });
      }
      manifest[family] = { seq: 1, shards, files: shardFiles, jobs: count, updatedAt: '' };
    }
    const text = JSON.stringify({ v: 1, country, field: 'it', updatedAt: '', families: manifest });
    files.set(manifestKey(country, 'it'), () => text);
  }
  return {
    get: async (key: string) => {
      const make = files.get(key);
      return make ? { text: make(), version: 'v' } : undefined;
    },
  };
}

const profile = {
  roles: [
    {
      roleId: 'R1',
      title: 'Backend Engineer',
      altTitles: [],
      seniority: [],
      exclude: [],
      priority: 50,
    },
  ],
  search: {
    locations: [{ country: 'US' }],
    workplace: [],
    employmentTypes: [],
    seniority: [],
    excludeKeywords: [],
  },
  skills: [],
} as never;
const options = { now: new Date(NOW), adapters: new Set(['greenhouse']) };
const PEOPLE = 5;

async function measure(total: number, families: 'all' | 'role') {
  const familyOf = roleFamilies();
  const base = heapMb();
  const store = madeUpStore(total);
  const pool = poolReader(store, () => NOW);
  const parts =
    families === 'all'
      ? [{ country: 'US', field: 'it', families: undefined }]
      : poolParts(profile, { countries: ['US', 'GB', 'IN'], fields: ['it'] }, familyOf);
  const read = async () => {
    const pools = [];
    for (const part of parts)
      pools.push((await pool(part.country, part.field, part.families)) ?? []);
    return pools.flat();
  };
  let at = performance.now();
  const first = await read();
  rankPool(first, profile, options);
  const firstMs = performance.now() - at;
  const held = heapMb() - base;
  at = performance.now();
  for (let p = 0; p < PEOPLE; p++) rankPool(await read(), profile, options);
  const nextMs = (performance.now() - at) / PEOPLE;
  return { jobs: first.length, held, firstMs, nextMs };
}

// First, while nothing else is held: what the classifier itself keeps.
const before = heapMb();
const made = performance.now();
roleFamilies()('Backend Engineer');
console.log(
  `The classifier: ${Math.round(heapMb() - before)} MB and ${Math.round(performance.now() - made)} ms, once a container`,
);
const sizes = process.argv.slice(2).map(Number);
for (const total of sizes.length > 0 ? sizes : [100_000, 1_000_000]) {
  for (const families of ['all', 'role'] as const) {
    const r = await measure(total, families);
    console.log(
      `${total.toLocaleString('en')} jobs, ${families === 'all' ? 'US, all of it' : 'US software role'}: ` +
        `${r.jobs.toLocaleString('en')} read, ${Math.round(r.held)} MB held, ` +
        `first person ${Math.round(r.firstMs)} ms, next ${Math.round(r.nextMs)} ms`,
    );
  }
}
