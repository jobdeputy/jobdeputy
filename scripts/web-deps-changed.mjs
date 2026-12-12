#!/usr/bin/env node
// Whether a PR's lockfile change reaches the web app (the Web workflow's "does the change touch
// the web app?" check): only then do its browser tests need to run for it. Compares every package
// the web app installs (its own dependencies, the workspace packages it links, and everything
// they pull in) before and after. Another app's new dependency leaves the web app's set as it was.
//
//   node scripts/web-deps-changed.mjs <base pnpm-lock.yaml> <head pnpm-lock.yaml>
//
// Prints "changed" or "same". Fails safe: a lockfile it can't read counts as changed.

import { readFileSync } from 'node:fs';

/** The importer whose packages the browser tests exercise. */
export const WEB_IMPORTER = 'apps/web';

/** The project's document of the lockfile (pnpm 10 writes its own one first). */
function projectDocument(text) {
  const docs = text.replace(/\r\n/g, '\n').split(/^---$/m);
  return docs[docs.length - 1] ?? '';
}

/** The lines of a top-level section (`importers:`, `snapshots:`), up to the next one. */
function section(text, name) {
  const lines = text.split('\n');
  const start = lines.indexOf(`${name}:`);
  if (start < 0) return [];
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^\S/.test(line));
  return end < 0 ? rest : rest.slice(0, end);
}

const unquote = (key) =>
  key
    .trim()
    .replace(/:$/, '')
    .replace(/^'(.*)'$/, '$1');

/** Each importer's dependencies, as `name@version` (or `link:<path>` for a workspace package). */
export function importers(text) {
  const out = new Map();
  let importer;
  let name;
  for (const line of section(projectDocument(text), 'importers')) {
    if (/^ {2}\S/.test(line)) {
      importer = unquote(line);
      out.set(importer, []);
    } else if (/^ {6}\S/.test(line)) {
      name = unquote(line);
    } else if (importer && name && /^ {8}version: /.test(line)) {
      const version = line.trim().slice('version: '.length);
      out.get(importer).push(version.startsWith('link:') ? version : `${name}@${version}`);
    }
  }
  return out;
}

/** Each snapshot (`name@version(peers)`) and the snapshots it depends on. */
export function snapshots(text) {
  const out = new Map();
  let key;
  for (const line of section(projectDocument(text), 'snapshots')) {
    if (/^ {2}\S/.test(line)) {
      key = unquote(line);
      out.set(key, []);
    } else if (key && /^ {6}\S/.test(line)) {
      const [name, ...version] = line.trim().split(': ');
      if (version.length > 0) out.get(key).push(`${unquote(name)}@${version.join(': ')}`);
    }
  }
  return out;
}

/** Every package the web app installs: a sorted list of snapshot keys. */
export function webPackages(text) {
  const byImporter = importers(text);
  const graph = snapshots(text);
  if (!byImporter.has(WEB_IMPORTER)) throw new Error(`No ${WEB_IMPORTER} in the lockfile`);
  const seen = new Set();
  const queue = [];
  const importersSeen = new Set();
  const join = (from, relative) => {
    const parts = from.split('/');
    for (const part of relative.split('/')) {
      if (part === '..') parts.pop();
      else if (part !== '.') parts.push(part);
    }
    return parts.join('/');
  };
  const visit = (path) => {
    if (importersSeen.has(path)) return;
    importersSeen.add(path);
    for (const dep of byImporter.get(path) ?? []) {
      if (dep.startsWith('link:')) visit(join(path, dep.slice('link:'.length)));
      else queue.push(dep);
    }
  };
  visit(WEB_IMPORTER);
  while (queue.length > 0) {
    const key = queue.pop();
    if (seen.has(key)) continue;
    seen.add(key);
    for (const dep of graph.get(key) ?? []) queue.push(dep);
  }
  return [...seen].sort();
}

/** Whether the web app's packages differ between two lockfiles (unreadable: changed). */
export function webDepsChanged(baseText, headText) {
  try {
    const base = webPackages(baseText);
    const head = webPackages(headText);
    return base.length !== head.length || base.some((key, i) => key !== head[i]);
  } catch {
    return true;
  }
}

if (process.argv[1]?.endsWith('web-deps-changed.mjs')) {
  const [base, head] = process.argv.slice(2);
  if (!base || !head) {
    console.error('Usage: node scripts/web-deps-changed.mjs <base lockfile> <head lockfile>');
    process.exit(2);
  }
  let changed = true;
  try {
    changed = webDepsChanged(readFileSync(base, 'utf8'), readFileSync(head, 'utf8'));
  } catch {
    changed = true;
  }
  console.log(changed ? 'changed' : 'same');
}
