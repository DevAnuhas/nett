/**
 * PR titles become the squash commit subjects on main (docs/workflows/pull-requests.md), so the
 * check in scripts/ci/pr-title.ts holds every title to `type(scope): description`. Its types and
 * scopes come from scripts/ci/commit-scopes.ts, the one list.
 */
import { describe, expect, it } from 'vitest';
import { COMMIT_SCOPES, COMMIT_TYPES } from '../../../../scripts/ci/commit-scopes.ts';
import {
  MAX_TITLE_LENGTH,
  characterCount,
  errorAnnotation,
  validatePrTitle,
} from '../../../../scripts/ci/pr-title.ts';
import { repoText } from '../../../../scripts/ci/e2e-settings.ts';

function reasonFor(title: string): string {
  const result = validatePrTitle(title);
  if (result.ok) throw new Error(`expected ${JSON.stringify(title)} to fail`);
  return result.reason;
}

describe('the commit types and scopes', () => {
  it('are unique, lowercase words or kebab-case', () => {
    for (const list of [COMMIT_TYPES, COMMIT_SCOPES]) {
      expect(new Set(list).size).toBe(list.length);
      for (const name of list) expect(name).toMatch(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u);
    }
  });

  it('include the scopes this repo already needs', () => {
    for (const scope of ['money', 'parsers', 'web', 'ios', 'app-api', 'aasa', 'workflows', 'github']) {
      expect(COMMIT_SCOPES).toContain(scope);
    }
  });
});

describe('validatePrTitle', () => {
  it.each([
    'feat(app-api): versioned app API for the iPhone app',
    'feat(web): serve the Apple app site association for the iPhone app',
    'docs(workflows): add pull request guide',
    'ci(workflows): validate PR titles',
    'fix(parsers): read ComBank alerts that carry two amounts',
    'revert(ledger): restore the deferred balance check',
    'feat(app-api)!: drop the unversioned endpoints',
    'test(e2e): J14 covers a fresh browser',
    'fix(ui): show රු amounts with tabular numerals',
  ])('passes %j', (title) => {
    expect(validatePrTitle(title)).toStrictEqual({ ok: true });
  });

  it('passes every type with every scope', () => {
    for (const type of COMMIT_TYPES) {
      for (const scope of COMMIT_SCOPES) {
        expect(validatePrTitle(`${type}(${scope}): change one thing`)).toStrictEqual({ ok: true });
      }
    }
  });

  it(`allows ${MAX_TITLE_LENGTH} characters and refuses one more`, () => {
    const prefix = 'docs(workflows): ';
    const exact = `${prefix}${'a'.repeat(MAX_TITLE_LENGTH - prefix.length)}`;
    expect(exact).toHaveLength(72);
    expect(validatePrTitle(exact)).toStrictEqual({ ok: true });
    expect(reasonFor(`${exact}b`)).toBe('the title is 73 characters; keep it to 72 or fewer');
  });

  it('counts characters as a reader sees them, not UTF-16 code units', () => {
    const prefix = 'fix(ui): ';
    for (const character of ['🙂', 'රු', '🇱🇰', '👍🏽']) {
      const title = `${prefix}${character.repeat(MAX_TITLE_LENGTH - prefix.length)}`;
      expect(title.length).toBeGreaterThan(MAX_TITLE_LENGTH);
      expect(characterCount(title)).toBe(72);
      expect(validatePrTitle(title)).toStrictEqual({ ok: true });
      expect(reasonFor(`${title}${character}`)).toBe('the title is 73 characters; keep it to 72 or fewer');
    }
  });

  it.each([
    ['', /empty/u],
    ['   ', /empty/u],
    [' feat(web): add a thing', /whitespace/u],
    ['feat(web): add a thing ', /whitespace/u],
    ['feat(web): add\na thing', /control character/u],
    ['feat(web): add\ta thing', /control character/u],
  ])('refuses %j', (title, reason) => {
    expect(reasonFor(title)).toMatch(reason);
  });

  it('refuses a missing scope', () => {
    expect(reasonFor('feat: add a thing')).toMatch(/^missing scope/u);
    expect(reasonFor('docs!: rewrite everything')).toMatch(/^missing scope/u);
  });

  it('refuses an empty scope', () => {
    expect(reasonFor('feat(): add a thing')).toBe('the scope is empty');
    expect(reasonFor('feat( ): add a thing')).toBe('the scope is empty');
  });

  it('refuses an unknown scope and says where the list is', () => {
    const reason = reasonFor('feat(website): add a thing');
    expect(reason).toMatch(/^unknown scope "website"/u);
    expect(reason).toContain('scripts/ci/commit-scopes.ts');
    for (const scope of COMMIT_SCOPES) expect(reason).toContain(scope);
  });

  it('refuses two scopes, however they are written', () => {
    for (const title of [
      'feat(web,ui): add a thing',
      'feat(web, ui): add a thing',
      'feat(web/ui): add a thing',
      'feat(web|ui): add a thing',
      'feat(web+ui): add a thing',
      'feat(web ui): add a thing',
      'feat(web)(ui): add a thing',
    ]) {
      expect(reasonFor(title)).toMatch(/^one scope only/u);
    }
  });

  it('refuses spaces inside the parentheses', () => {
    expect(reasonFor('feat( web ): add a thing')).toMatch(/no spaces inside the parentheses/u);
  });

  it('refuses an uppercase type or scope, naming the lowercase form', () => {
    expect(reasonFor('Feat(web): add a thing')).toBe('the type must be lowercase: "feat", not "Feat"');
    expect(reasonFor('FIX(web): add a thing')).toBe('the type must be lowercase: "fix", not "FIX"');
    expect(reasonFor('feat(Web): add a thing')).toBe('the scope must be lowercase: "web", not "Web"');
  });

  it('refuses an unknown type and lists the types', () => {
    const reason = reasonFor('feature(web): add a thing');
    expect(reason).toMatch(/^unknown type "feature"/u);
    for (const type of COMMIT_TYPES) expect(reason).toContain(type);
    expect(reasonFor('README: NettKit entry points')).toMatch(/^unknown type "README"/u);
  });

  it('refuses a ! before the scope', () => {
    expect(reasonFor('feat!(web): drop a thing')).toMatch(/type\(scope\)!: description/u);
  });

  it('refuses a malformed separator', () => {
    for (const title of [
      'feat(web):add a thing',
      'feat(web) : add a thing',
      'feat(web):  add a thing',
      'feat(web) :add a thing',
    ]) {
      expect(reasonFor(title)).toMatch(/one space after the colon/u);
    }
  });

  it('refuses an empty description', () => {
    expect(reasonFor('feat(web):')).toBe('the description is empty');
  });

  it('refuses a trailing period', () => {
    expect(reasonFor('feat(web): add a thing.')).toMatch(/trailing period/u);
    expect(reasonFor('feat(web): add a thing...')).toMatch(/trailing period/u);
  });

  it('refuses the PR number GitHub adds on squash', () => {
    expect(reasonFor('feat(web): add a thing (#26)')).toMatch(/\(#N\)/u);
  });

  it.each([
    'Merge pull request #16 from example/integrate/onboarding-resume',
    "Merge branch 'main' into build/ui-3",
    "Merge remote-tracking branch 'origin/main' into build/ui-3",
  ])('refuses the merge subject %j', (title) => {
    expect(reasonFor(title)).toMatch(/^a merge commit subject is not a PR title/u);
  });

  it("refuses GitHub's default revert title", () => {
    expect(reasonFor('Revert "feat(web): serve the Apple app site association"')).toMatch(
      /^write a revert as revert\(scope\): description/u,
    );
  });

  it.each([
    'Email sign-in links work in any browser; logos served without the sign-in proxy',
    'Grouped questions: one answer files a merchant’s whole group, with a rule and Undo',
    'App API: unit tests for APNs and the handler',
    'WIP',
    '[WIP] feat(web): add a thing',
    'fixup! feat(web): add a thing',
    'feat(web(ui)): add a thing',
  ])('refuses %j for its shape', (title) => {
    expect(reasonFor(title)).toMatch(/type\(scope\): description/u);
  });

  it('formats a long title that is wrong in shape by its shape, not its length', () => {
    const title = `Rewrite ${'everything '.repeat(10)}`.trim();
    expect(reasonFor(title)).toMatch(/^the title must read type\(scope\): description/u);
  });
});

describe('characterCount', () => {
  it.each([
    ['', 0],
    ['abc', 3],
    ['රු', 1],
    ['👨‍👩‍👧', 1],
    ['é', 1],
  ])('counts %j as %i', (text, count) => {
    expect(characterCount(text)).toBe(count);
  });
});

describe('errorAnnotation', () => {
  it('escapes the message as GitHub workflow commands require', () => {
    expect(errorAnnotation('50% done\r\nnext')).toBe('::error title=PR title::50%25 done%0D%0Anext');
  });

  it('keeps title text inside the message, after the command', () => {
    const line = errorAnnotation(reasonFor('feat(::warning::x): add a thing'));
    expect(line.startsWith('::error title=PR title::unknown scope "::warning::x"')).toBe(true);
  });
});

describe('the PR title workflow', () => {
  const WORKFLOW = '.github/workflows/pr-title.yml';

  it('runs on every change to a PR title or head, with read-only contents', async () => {
    const workflow = await repoText(WORKFLOW);
    expect(workflow).toMatch(/^ {2}pull_request:\n {4}types: \[opened, edited, synchronize, reopened\]$/mu);
    expect(workflow).toMatch(/^permissions:\n {2}contents: read$/mu);
    expect(workflow).toMatch(/^ {2}pr-title:\n {4}name: pr-title$/mu);
  });

  it('hands the title to the script through env only, never through the shell', async () => {
    const workflow = await repoText(WORKFLOW);
    const uses = workflow.split('\n').filter((line) => line.includes('github.event.pull_request.title'));
    expect(uses).toHaveLength(1);
    expect(uses[0]).toMatch(/^ {10}PR_TITLE: \$\{\{ github\.event\.pull_request\.title \}\}$/u);
    const runs = workflow.split('\n').filter((line) => /^\s+(?:- )?run: /u.test(line));
    for (const run of runs) expect(run).not.toMatch(/\$\{\{\s*github\.(?:event|head_ref)/u);
    expect(workflow).toContain('run: bun scripts/ci/pr-title.ts');
  });

  it('fails the job when it exceeds its budget (D-019)', async () => {
    const workflow = await repoText(WORKFLOW);
    expect(workflow).toMatch(/- name: Budget \((?<seconds>\d+) s\)\n\s+run: .*test "\$e" -le \k<seconds>$/mu);
  });
});
