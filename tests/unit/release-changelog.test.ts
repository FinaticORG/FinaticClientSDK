// eslint-disable-next-line @typescript-eslint/no-require-imports
const changelog = require('../../scripts/release-changelog.cjs');

describe('release changelog generator', () => {
  it('groups conventional commits and skips release/merge/sync commits', () => {
    const grouped = changelog.classifyCommits([
      { subject: 'feat(v1): add iterator (#12)', body: '' },
      { subject: 'fix: handle 503 (#13)', body: '' },
      { subject: 'perf(transport): reuse headers', body: '' },
      { subject: 'refactor!: drop legacy route', body: '' },
      { subject: 'chore(deps): bump axios', body: 'BREAKING CHANGE: needs node 20' },
      { subject: 'docs: readme', body: '' },
      { subject: 'chore(release): v1.2.3', body: '' },
      { subject: 'chore(release): sync staging → develop (linearity)', body: '' },
      { subject: 'Merge pull request #9 from FinaticORG/develop', body: '' },
      { subject: 'plain message', body: '' },
    ]);
    expect(grouped.feat).toEqual(['**v1:** add iterator (#12)']);
    expect(grouped.fix).toEqual(['handle 503 (#13)']);
    expect(grouped.perf).toEqual(['**transport:** reuse headers']);
    expect(grouped.breaking).toEqual(['drop legacy route', '**deps:** bump axios']);
    expect(grouped.other).toEqual(['readme', 'plain message']);
  });

  it('expands lane promotion squash bodies and dedupes', () => {
    const grouped = changelog.classifyCommits([
      {
        subject: 'chore(release): promote develop → staging (#20)',
        body: '* feat(v1): risk status (#18)\n\n* chore: tidy\n\n---------\nCo-authored-by: x',
      },
      { subject: 'feat(v1): risk status (#18)', body: '' },
    ]);
    expect(grouped.feat).toEqual(['**v1:** risk status (#18)']);
    expect(grouped.other).toEqual(['tidy']);
  });

  it('picks the highest v* semver tag below the release', () => {
    const tags = ['v1.1.5', 'v1.1.7', 'v1.1.6', 'archive/x', 'v1.10.0', 'v2.0.0'];
    expect(changelog.previousTag(tags, '1.1.8')).toBe('v1.1.7');
    expect(changelog.previousTag(tags, '1.11.0')).toBe('v1.10.0');
    expect(changelog.previousTag(['archive/x'], '1.0.0')).toBeNull();
  });

  it('folds a top Unreleased section into Notes and inserts the entry', () => {
    const before = '# Changelog\n\n## Unreleased\n\n- hand note\n\n## 1.0.0\n\n- old\n';
    const { notes, rest } = changelog.takeUnreleased(before);
    expect(notes).toBe('- hand note');
    const entry = changelog.renderEntry(
      '1.1.0',
      changelog.classifyCommits([{ subject: 'feat: x (#1)', body: '' }]),
      notes,
      '2026-12-12'
    );
    const after = changelog.insertEntry(rest, '1.1.0', entry);
    expect(after).toBe(
      '# Changelog\n\n## 1.1.0 (2026-12-12)\n\n### Features\n\n- x (#1)\n\n' +
        '### Notes\n\n- hand note\n\n## 1.0.0\n\n- old\n'
    );
    expect(changelog.insertEntry(after, '1.1.0', 'dup')).toBe(after);
  });

  it('leaves a later Unreleased section alone and notes empty releases', () => {
    const text = '# Changelog\n\n## 1.0.0\n\n- a\n\n## Unreleased\n\n- older\n';
    expect(changelog.takeUnreleased(text)).toEqual({ notes: '', rest: text });
    expect(changelog.renderEntry('1.0.1', changelog.classifyCommits([]), '', '')).toBe(
      '## 1.0.1\n\n- No user-facing changes.\n'
    );
  });
});
