#!/usr/bin/env node
/**
 * Write a real CHANGELOG.md entry for a release from conventional commits.
 *
 *   node scripts/release-changelog.cjs <version> [--since <ref>] [--to <ref>] [--file CHANGELOG.md] [--dry-run]
 *
 * Commits come from `git log --no-merges <since>..<to>`; <since> defaults to the
 * highest `v*` semver tag below <version>. Sections: Breaking changes, Features,
 * Fixes, Performance, Other changes. Release/merge/branch-sync commits are
 * skipped. A top `## Unreleased` section is folded into the entry under Notes.
 * No dependencies (CommonJS so jest can unit-test it).
 */
'use strict';

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');

const SECTIONS = [
  ['breaking', 'Breaking changes'],
  ['feat', 'Features'],
  ['fix', 'Fixes'],
  ['perf', 'Performance'],
  ['other', 'Other changes'],
];

const SKIP_PATTERNS = [
  /^chore\(release\)/i,
  /^Merge (pull request|branch|remote-tracking)/i,
  /\bsync (staging|main|develop)\b/i,
  /^Revert "chore\(release\)/i,
];

const CONVENTIONAL = /^(\w+)(?:\(([^)]*)\))?(!)?:\s*(.+)$/;

// Lane promotions are squash commits whose body lists the promoted commits as
// `* type(scope): description` bullets; expand those instead of skipping them.
const PROMOTION = /^chore\(release\): promote\b/i;

function expandCommits(commits) {
  const out = [];
  for (const commit of commits) {
    if (PROMOTION.test(commit.subject.trim())) {
      for (const line of (commit.body || '').split('\n')) {
        const bullet = /^\s*\* (.+)$/.exec(line);
        if (bullet && CONVENTIONAL.test(bullet[1].trim())) {
          out.push({ subject: bullet[1].trim(), body: '' });
        }
      }
    } else {
      out.push(commit);
    }
  }
  return out;
}

function parseSemver(text) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(text).trim());
  return match ? match.slice(1, 4).map(Number) : null;
}

function compareSemver(a, b) {
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

/** Highest `vX.Y.Z` tag strictly below `version`, or null. */
function previousTag(tags, version) {
  const target = parseSemver(version);
  let best = null;
  for (const tag of tags) {
    const parsed = parseSemver(tag);
    if (!parsed || !/^v/.test(tag)) continue;
    if (target && compareSemver(parsed, target) >= 0) continue;
    if (!best || compareSemver(parsed, best.parsed) > 0) best = { tag, parsed };
  }
  return best ? best.tag : null;
}

/** commits: [{ subject, body }] -> { breaking: [...], feat: [...], ... } */
function classifyCommits(commits) {
  const grouped = Object.fromEntries(SECTIONS.map(([key]) => [key, []]));
  const seen = new Set();
  for (const { subject, body = '' } of expandCommits(commits)) {
    const line = subject.trim();
    if (!line || SKIP_PATTERNS.some((re) => re.test(line))) continue;
    const match = CONVENTIONAL.exec(line);
    let type = 'other';
    let scope = '';
    let description = line;
    let breaking = /^BREAKING[ -]CHANGE:/m.test(body);
    if (match) {
      type = match[1].toLowerCase();
      scope = (match[2] || '').trim();
      breaking = breaking || match[3] === '!';
      description = match[4].trim();
    }
    const text = scope ? `**${scope}:** ${description}` : description;
    if (seen.has(text)) continue;
    seen.add(text);
    const key = breaking ? 'breaking' : ['feat', 'fix', 'perf'].includes(type) ? type : 'other';
    grouped[key].push(text);
  }
  return grouped;
}

/** Split a top `## Unreleased` section (before any version heading) out of the changelog. */
function takeUnreleased(changelog) {
  const lines = changelog.split('\n');
  const start = lines.findIndex((l) => /^## /.test(l));
  if (start === -1 || !/^## Unreleased\b/i.test(lines[start])) {
    return { notes: '', rest: changelog };
  }
  let end = lines.findIndex((l, i) => i > start && /^## /.test(l));
  if (end === -1) end = lines.length;
  const notes = lines
    .slice(start + 1, end)
    .join('\n')
    .trim();
  const rest = [...lines.slice(0, start), ...lines.slice(end)].join('\n');
  return { notes, rest };
}

function renderEntry(version, grouped, notes, date) {
  const out = [`## ${version}${date ? ` (${date})` : ''}`, ''];
  let any = false;
  for (const [key, title] of SECTIONS) {
    if (!grouped[key].length) continue;
    any = true;
    out.push(`### ${title}`, '', ...grouped[key].map((t) => `- ${t}`), '');
  }
  if (notes) {
    any = true;
    out.push('### Notes', '', notes.replace(/^### /gm, '#### '), '');
  }
  if (!any) out.push('- No user-facing changes.', '');
  return out.join('\n');
}

function insertEntry(changelog, version, entry) {
  if (hasEntry(changelog, version)) {
    return changelog;
  }
  const body = changelog.replace(/^# Changelog\s*\n*/, '').replace(/^\n+/, '');
  return `# Changelog\n\n${entry}\n${body}`.replace(/\n{3,}/g, '\n\n').replace(/\n*$/, '\n');
}

function gitCommits(range) {
  const raw = execFileSync('git', ['log', '--no-merges', '--format=%s%x1f%b%x1e', range], {
    encoding: 'utf8',
  });
  return raw
    .split('\x1e')
    .map((chunk) => chunk.replace(/^\n+/, ''))
    .filter(Boolean)
    .map((chunk) => {
      const [subject, body = ''] = chunk.split('\x1f');
      return { subject, body };
    });
}

function hasEntry(changelog, version) {
  return new RegExp(`^## ${version.replace(/\./g, '\\.')}\\b`, 'm').test(changelog);
}

function main(argv) {
  const args = argv.slice(2);
  const version = args[0];
  const opt = (name, fallback) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 ? args[i + 1] : fallback;
  };
  if (!version || !parseSemver(version)) {
    console.error(
      'usage: release-changelog.cjs <version> [--since ref] [--to ref] [--file path] [--dry-run]'
    );
    process.exit(2);
  }
  const file = opt('file', 'CHANGELOG.md');
  const existing = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '# Changelog\n';
  if (hasEntry(existing, version)) {
    console.log(`CHANGELOG.md already has ${version}; unchanged.`);
    return;
  }
  const to = opt('to', 'HEAD');
  const tags = execFileSync('git', ['tag', '--list', 'v*'], { encoding: 'utf8' }).split('\n');
  const since = opt('since', previousTag(tags, version));
  const range = since ? `${since}..${to}` : to;
  const { notes, rest } = takeUnreleased(existing);
  const date = new Date().toISOString().slice(0, 10);
  const entry = renderEntry(version, classifyCommits(gitCommits(range)), notes, date);
  if (args.includes('--dry-run')) {
    process.stdout.write(entry);
    return;
  }
  fs.writeFileSync(file, insertEntry(rest, version, entry));
  console.log(`CHANGELOG.md: ${version} from ${range}`);
}

module.exports = {
  classifyCommits,
  hasEntry,
  insertEntry,
  previousTag,
  renderEntry,
  takeUnreleased,
};

if (require.main === module) {
  main(process.argv);
}
