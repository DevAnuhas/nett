/**
 * The owner's rule (4 Dec 2026): no AI attribution and no AI co-author trailers in commits, PR
 * titles or PR bodies, enforced in CI (scripts/ci/ai-attribution.ts, the pr-hygiene job). Human
 * co-authors stay, and prose that merely mentions Claude, MCP or an agent token stays.
 */
// oxlint-disable-next-line import/no-nodejs-modules -- runs git and the script in child processes, as the workflow does
import { spawnSync } from 'node:child_process';
// oxlint-disable-next-line import/no-nodejs-modules -- a throwaway git repository for the script tests
import { mkdtemp, rm } from 'node:fs/promises';
// oxlint-disable-next-line import/no-nodejs-modules -- see above
import { tmpdir } from 'node:os';
// oxlint-disable-next-line import/no-nodejs-modules -- see above
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Commit } from '../../../../scripts/ci/ai-attribution.ts';
import {
  GIT_LOG_FORMAT,
  checkPullRequest,
  findAiAttribution,
  namesAiAgent,
  parseGitLog,
} from '../../../../scripts/ci/ai-attribution.ts';
import { errorAnnotation } from '../../../../scripts/ci/annotations.ts';
import { repoText } from '../../../../scripts/ci/e2e-settings.ts';

const CLAUDE = 'Claude Opus 5.5 <noreply@anthropic.com>';

/** One commit as `git log -z --format=GIT_LOG_FORMAT` prints it. */
function record(sha: string, author: string, committer: string, message: string): string {
  return `${sha}\u001F${author}\u001F${committer}\u001F${message}\u0000`;
}

describe('namesAiAgent', () => {
  it.each([
    'Claude',
    'Claude <noreply@anthropic.com>',
    CLAUDE,
    'Claude Sonnet 4 <noreply@anthropic.com>',
    'Claude Code <noreply@anthropic.com>',
    'claude',
    'Anthropic <support@anthropic.com>',
    'noreply@anthropic.com',
    '<noreply@anthropic.com>',
    'OpenAI <noreply@openai.com>',
    'Someone <someone@openai.com>',
    'ChatGPT',
    'GPT-4o <gpt@example.com>',
    'gpt5',
    'Copilot <198982749+Copilot@users.noreply.github.com>',
    'GitHub Copilot',
    'copilot-swe-agent[bot] <198982749+copilot-swe-agent[bot]@users.noreply.github.com>',
    'Gemini <gemini@example.com>',
    'gemini-code-assist[bot] <176961590+gemini-code-assist[bot]@users.noreply.github.com>',
    'Codex <codex@openai.com>',
    'chatgpt-codex-connector[bot]',
    'Cursor Agent <cursoragent@cursor.com>',
    'Devin',
    'Devin AI <devin-ai-integration[bot]@users.noreply.github.com>',
    'Someone <someone@devin.ai>',
    'Jules',
    'google-labs-jules[bot] <161369871+google-labs-jules[bot]@users.noreply.github.com>',
    'aider (gpt-4o) <noreply@aider.chat>',
    'Jane Doe (aider) <jane@example.com>',
    'Windsurf <windsurf@codeium.com>',
    'AI',
    'AI Assistant <assistant@example.com>',
    'Coding Agent <coding@example.com>',
    'agent@example.com',
    'release-bot[bot] <1+release-bot[bot]@users.noreply.github.com>',
    'Bot <bot@example.com>',
    'Anthropic',
    'claude@example.com',
    'someone@cognition.ai',
    'Someone <someone@app.devin.ai>',
    'opencode <noreply@opencode.ai>',
    'Someone <someone@opencode.ai>',
    'Amp <amp@ampcode.com>',
    'Someone <someone@ampcode.com>',
    'Crush <crush@charm.land>',
    'Qwen-Coder <qwen-coder@alibabacloud.com>',
    'Mistral Vibe <vibe@mistral.ai>',
    'Grok',
    'Amp',
    'Helper <noreply@example.dev>',
    'Helper <no-reply@example.dev>',
    'noreply@example.dev',
  ])('names an agent: %j', (identity) => {
    expect(namesAiAgent(identity)).toBe(true);
  });

  it.each([
    'Jane Doe <jane@example.com>',
    'Claude Dupont <claude.dupont@example.com>',
    'Monet, Claude <c.monet@example.com>',
    'Devin Perera <devin.perera@example.com>',
    'Jules Fernando <jules@example.com>',
    'Ai Nakamura <ai.nakamura@example.com>',
    'Abbott Nilsson <abbott@example.com>',
    'Agnes Botha <agnes.botha@example.com>',
    'Kasun Silva <kasun@example.com>',
    'Amp Silva <amp.silva@example.com>',
    'GitHub <noreply@github.com>',
    '12345+someone@users.noreply.github.com',
    'Jane Doe <12345+jane@users.noreply.github.com>',
    'Jane Doe <noreply.jane@example.com>',
    '',
  ])('is a person or a platform: %j', (identity) => {
    expect(namesAiAgent(identity)).toBe(false);
  });
});

describe('findAiAttribution: trailers', () => {
  it.each([
    `Co-Authored-By: ${CLAUDE}`,
    `Co-authored-by: ${CLAUDE}`,
    `co-authored-by: ${CLAUDE}`,
    `CO-AUTHORED-BY: ${CLAUDE}`,
    'Co-authored-by:Claude <noreply@anthropic.com>',
    'Co-authored-by :  Claude <noreply@anthropic.com>',
    '   Co-Authored-By: Claude <noreply@anthropic.com>',
    'Co-Authored By: Claude <noreply@anthropic.com>',
    'Coauthored-by: Claude',
    'co authored by: Claude',
    'Co-authored-by: noreply@anthropic.com',
    'Co-authored-by: <noreply@anthropic.com>',
    'Co-authored-by: Copilot <198982749+Copilot@users.noreply.github.com>',
    'Co-authored-by: Cursor Agent <cursoragent@cursor.com>',
    'Co-authored-by: aider (gpt-4o) <noreply@aider.chat>',
    'Co-authored-by: AI <ai@example.com>',
    'Signed-off-by: Claude <noreply@anthropic.com>',
    'Assisted-by: ChatGPT',
    'Generated-by: GitHub Copilot',
    'Reviewed-by: Gemini <gemini@example.com>',
    'Co-developed-by: Devin AI <devin@devin.ai>',
    '> Co-Authored-By: Claude <noreply@anthropic.com>',
    '- Co-authored-by: Claude Opus 5.5 <noreply@anthropic.com>',
    '* Signed-off-by: Claude <noreply@anthropic.com>',
    '`Co-authored-by: Someone <someone@devin.ai>`',
    '**Co-authored-by:** Copilot <198982749+Copilot@users.noreply.github.com>',
    'Co-Authored-By: opencode <noreply@opencode.ai>',
    'Co-authored-by: Amp <amp@ampcode.com>',
    'Co-Authored-By: Crush <crush@charm.land>',
    'Co-authored-by: Qwen-Coder <qwen-coder@alibabacloud.com>',
    'Co-authored-by: Helper <noreply@example.dev>',
  ])('flags %j', (line) => {
    expect(findAiAttribution(line)).toStrictEqual([line.trim()]);
  });

  it.each([
    'Co-authored-by: Jane Doe <jane@example.com>',
    'Co-authored-by: Claude Dupont <claude.dupont@example.com>',
    'Co-authored-by: Devin Perera <devin.perera@example.com>',
    'Co-authored-by: Ai Nakamura <ai.nakamura@example.com>',
    'Co-authored-by: Agnes Botha <agnes.botha@example.com>',
    'Signed-off-by: Jane Doe <jane@example.com>',
    'Reviewed-by: Kasun Silva <kasun@example.com>',
    'Refs: #12',
    'Co-authored-by:',
    '> Co-authored-by: Jane Doe <jane@example.com>',
    '- Signed-off-by: Kasun Silva <kasun@example.com>',
    '`Co-authored-by: Claude Dupont <claude.dupont@example.com>`',
  ])('keeps %j', (line) => {
    expect(findAiAttribution(line)).toStrictEqual([]);
  });
});

describe('findAiAttribution: attribution lines', () => {
  it.each([
    'Generated with Claude Code',
    '🤖 Generated with [Claude Code](https://claude.com/claude-code)',
    'Generated with [Claude Code](https://claude.ai/code)',
    'Generated by ChatGPT',
    'generated by chatgpt.',
    'GENERATED WITH CLAUDE CODE',
    '> Generated with Claude Code',
    '- Generated with Claude Code',
    '*Generated with Claude Code*',
    '_Generated by Copilot_',
    '**Generated by Copilot**',
    'Written with the help of Claude',
    'Created using GitHub Copilot',
    'Made with Cursor',
    'Built with Windsurf',
    'Authored by Devin',
    'Co-written with Gemini',
    'Drafted by an AI assistant',
    'Generated with AI',
    'This PR was generated by Codex',
    'This commit was written with Aider',
    'Generated with Claude and checked by hand',
    '🤖 Claude Code',
    'chore(repo): generated with Claude Code',
    '🤖 [Generated with Claude Code](https://claude.com/claude-code)',
    'Generated with Claude Code - checked by Jane Doe',
    '<sub>🤖 Generated with [Claude Code](https://claude.com/claude-code)</sub>',
    '<!-- Generated with Claude Code -->',
    '<p align="center">Generated by ChatGPT</p>',
    '<sub>🤖 Claude Code</sub>',
    '🤖 Generated with [opencode](https://opencode.ai)',
    '💘 Generated with Crush',
    '🤖 Generated with [Some New Tool](https://example.com/tool)',
    '🤖 This PR was generated by Some Tool',
  ])('flags %j', (line) => {
    expect(findAiAttribution(line)).toStrictEqual([line.trim()]);
  });

  it.each([
    'Revoke the Claude Code agent token from Settings.',
    'the Claude Code agent token',
    'Connect Claude or ChatGPT through MCP: the agent reads balances with get_balances.',
    'Statements generated by the bank are parsed as before.',
    'Questions generated by rules now group by merchant.',
    'MCP tool results are generated by the server, not by Claude.',
    'Written by Jane Doe',
    'Generated by Claude Dupont for the 2025 tax year',
    '🤖 Robots are not involved here',
    'feat(mcp): let an agent token read Safe to spend',
    'Copilot and Cursor users can connect through MCP too.',
    'Generated by the server, not by Claude.',
    '<!-- Generated by the bank export -->',
    '<details><summary>Generated by the bank</summary>',
    'Generated with [Some New Tool](https://example.com/tool)',
  ])('keeps the prose %j', (line) => {
    expect(findAiAttribution(line)).toStrictEqual([]);
  });
});

describe('findAiAttribution: whole texts', () => {
  it('returns each offending line in order, trimmed, and ignores the rest', () => {
    const text = [
      'fix(parsers): read alerts that carry two amounts',
      '',
      'The Claude Code agent token can now read both amounts.',
      '',
      '🤖 Generated with [Claude Code](https://claude.com/claude-code)  ',
      '',
      'Co-authored-by: Jane Doe <jane@example.com>\r',
      `Co-Authored-By: ${CLAUDE}\r`,
    ].join('\n');
    expect(findAiAttribution(text)).toStrictEqual([
      '🤖 Generated with [Claude Code](https://claude.com/claude-code)',
      `Co-Authored-By: ${CLAUDE}`,
    ]);
  });

  it('passes a filled PR template body that mentions Claude, agents and MCP', () => {
    const body = [
      '## Summary',
      '',
      'Agent tokens for Claude Code and other MCP clients can now read Safe to spend. Generated',
      'questions still group by merchant.',
      '',
      '## Size',
      '',
      'Medium.',
      '',
      '## Owner decisions',
      '',
      'None.',
      '',
      '## Test evidence',
      '',
      '- `bun run test --sequence.seed=9`: passed',
      '- `bun run test:db --sequence.seed=99`: passed',
      '',
      '## Not verified',
      '',
      'The Claude desktop app against production.',
      '',
      '## Rollback',
      '',
      'Revert the PR; no migration.',
      '',
      '## Decisions',
      '',
      'Follows D-015.',
      '',
      'Co-authored-by: Kasun Silva <kasun@example.com>',
    ].join('\n');
    expect(findAiAttribution(body)).toStrictEqual([]);
  });

  it('passes empty text', () => {
    expect(findAiAttribution('')).toStrictEqual([]);
  });
});

describe('parseGitLog', () => {
  it('reads every commit, keeping multi-line messages whole', () => {
    const output =
      record('a'.repeat(40), 'Jane Doe <jane@example.com>', 'GitHub <noreply@github.com>', 'one\n\nbody\n') +
      record('b'.repeat(40), CLAUDE, CLAUDE, `two\n\nCo-Authored-By: ${CLAUDE}\n`);
    expect(parseGitLog(output)).toStrictEqual([
      {
        sha: 'a'.repeat(40),
        author: 'Jane Doe <jane@example.com>',
        committer: 'GitHub <noreply@github.com>',
        message: 'one\n\nbody\n',
      },
      {
        sha: 'b'.repeat(40),
        author: CLAUDE,
        committer: CLAUDE,
        message: `two\n\nCo-Authored-By: ${CLAUDE}\n`,
      },
    ]);
  });

  it('keeps a unit separator inside a message', () => {
    const message = `fix(parsers): one\u001Ftwo\n\nCo-Authored-By: ${CLAUDE}\n`;
    expect(parseGitLog(record('a'.repeat(40), CLAUDE, CLAUDE, message))[0]?.message).toBe(message);
  });

  it('reads nothing from empty output, and refuses a malformed record', () => {
    expect(parseGitLog('')).toStrictEqual([]);
    expect(() => parseGitLog('not a record\u0000')).toThrow(/malformed/u);
  });

  it('asks git for the fields it reads, NUL-terminated', () => {
    expect(GIT_LOG_FORMAT).toBe('%H%x1f%an <%ae>%x1f%cn <%ce>%x1f%B');
  });
});

describe('checkPullRequest', () => {
  const human = 'Jane Doe <jane@example.com>';
  const commit = (overrides: Partial<Commit>): Commit => ({
    sha: 'c0ffee1234567890c0ffee1234567890c0ffee12',
    author: human,
    committer: human,
    message: 'fix(parsers): read alerts that carry two amounts\n',
    ...overrides,
  });

  it('passes a clean PR', () => {
    expect(
      checkPullRequest({
        title: 'fix(parsers): read alerts that carry two amounts',
        body: 'Mentions the Claude Code agent token.\n\nCo-authored-by: Kasun Silva <kasun@example.com>',
        commits: [commit({}), commit({ message: `wip\n\nCo-authored-by: ${human}\n` })],
      }),
    ).toStrictEqual([]);
  });

  it('names the place and the line of each finding', () => {
    expect(
      checkPullRequest({
        title: 'chore(repo): generated with Claude Code',
        body: 'Summary.\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)\n',
        commits: [
          commit({ message: `fix(parsers): two amounts\n\nCo-Authored-By: ${CLAUDE}\n` }),
          commit({ sha: 'd'.repeat(40), author: 'Copilot <198982749+Copilot@users.noreply.github.com>' }),
          commit({ sha: 'e'.repeat(40), committer: 'Jane Doe (aider) <jane@example.com>' }),
        ],
      }),
    ).toStrictEqual([
      { where: 'PR title', line: 'chore(repo): generated with Claude Code' },
      { where: 'PR body', line: '🤖 Generated with [Claude Code](https://claude.com/claude-code)' },
      { where: 'commit c0ffee1', line: `Co-Authored-By: ${CLAUDE}` },
      { where: 'commit ddddddd', line: 'Author: Copilot <198982749+Copilot@users.noreply.github.com>' },
      { where: 'commit eeeeeee', line: 'Committer: Jane Doe (aider) <jane@example.com>' },
    ]);
  });
});

describe('errorAnnotation', () => {
  it('escapes the title property and the message as GitHub workflow commands require', () => {
    expect(errorAnnotation('AI attribution: commit, 1', '50% done\r\nnext')).toBe(
      '::error title=AI attribution%3A commit%2C 1::50%25 done%0D%0Anext',
    );
  });
});

describe('the PR hygiene workflow', () => {
  const WORKFLOW = '.github/workflows/pr-hygiene.yml';

  it('runs on every change to a PR, with read-only contents and a stable job name', async () => {
    const workflow = await repoText(WORKFLOW);
    expect(workflow).toMatch(/^ {2}pull_request:\n {4}types: \[opened, edited, synchronize, reopened\]$/mu);
    expect(workflow).toMatch(/^permissions:\n {2}contents: read$/mu);
    expect(workflow).toMatch(/^ {2}pr-hygiene:\n {4}name: pr-hygiene$/mu);
  });

  it('checks out the whole history so every PR commit can be read', async () => {
    const workflow = await repoText(WORKFLOW);
    expect(workflow).toMatch(/^ {10}fetch-depth: 0$/mu);
  });

  it('drops the checkout token before running code from the PR', async () => {
    const workflow = await repoText(WORKFLOW);
    expect(workflow).toMatch(/^ {10}persist-credentials: false$/mu);
  });

  it('hands the title, body and commit range to the script through env only', async () => {
    const workflow = await repoText(WORKFLOW);
    // Every expression in the file, so none can hide in a multi-line run: block.
    const expressions = workflow
      .split('\n')
      .filter((line) => line.includes('${{'))
      .map((line) => line.trim());
    expect(expressions).toStrictEqual([
      `group: pr-hygiene-\${{ github.event.pull_request.number }}`,
      `runs-on: \${{ vars.CI_RUNNER || 'ubuntu-24.04' }}`,
      `PR_TITLE: \${{ github.event.pull_request.title }}`,
      `PR_BODY: \${{ github.event.pull_request.body }}`,
      `BASE_SHA: \${{ github.event.pull_request.base.sha }}`,
      `HEAD_SHA: \${{ github.event.pull_request.head.sha }}`,
    ]);
    expect(workflow).toContain('run: bun scripts/ci/ai-attribution.ts');
  });

  it('fails the job when it exceeds its budget (D-019)', async () => {
    const workflow = await repoText(WORKFLOW);
    expect(workflow).toMatch(/- name: Budget \((?<seconds>\d+) s\)\n\s+run: .*test "\$e" -le \k<seconds>$/mu);
  });
});

describe('the AI attribution script', () => {
  const SCRIPT = decodeURIComponent(
    new URL('../../../../scripts/ci/ai-attribution.ts', import.meta.url).pathname,
  );
  const isolated = { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  const shas = { base: '', clean: '', trailer: '', agentAuthor: '' };
  let repo = '';

  function git(...args: string[]): string {
    // oxlint-disable-next-line node/no-sync -- a few short git calls to build the fixture
    const result = spawnSync(
      'git',
      [
        '-c',
        'user.name=Jane Doe',
        '-c',
        'user.email=jane@example.com',
        '-c',
        'commit.gpgsign=false',
        ...args,
      ],
      { cwd: repo, encoding: 'utf8', env: { PATH: process.env.PATH ?? '', ...isolated } },
    );
    if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
    return result.stdout.trim();
  }

  function commit(message: string, ...extra: string[]): string {
    git('commit', '-q', '--allow-empty', '-m', message, ...extra);
    return git('rev-parse', 'HEAD');
  }

  /** Runs the script as .github/workflows/pr-hygiene.yml does: bun, inside the checkout, input in env only. */
  function runCheck(env: Record<string, string>): { status: number | null; lines: string[] } {
    // oxlint-disable-next-line node/no-sync -- one short child process per test; the exit code is the point
    const result = spawnSync('bun', [SCRIPT], {
      cwd: repo,
      env: { PATH: process.env.PATH ?? '', ...isolated, ...env },
      encoding: 'utf8',
    });
    return { status: result.status, lines: result.stdout.split('\n').filter((line) => line !== '') };
  }

  beforeAll(async () => {
    repo = await mkdtemp(path.join(tmpdir(), 'nett-ai-attribution-'));
    git('init', '-q', '-b', 'main');
    shas.base = commit('chore(repo): start');
    shas.clean = commit(
      'fix(parsers): read alerts that carry two amounts\n\nCo-authored-by: Kasun Silva <kasun@example.com>',
    );
    shas.trailer = commit(`fix(parsers): one more case\n\nCo-Authored-By: ${CLAUDE}`);
    shas.agentAuthor = commit(
      'docs(workflows): tidy',
      '--author=Copilot <198982749+Copilot@users.noreply.github.com>',
    );
  });

  afterAll(async () => {
    await rm(repo, { recursive: true, force: true });
  });

  it('passes a clean title, body and commit range', () => {
    const { status, lines } = runCheck({
      PR_TITLE: 'fix(parsers): read alerts that carry two amounts',
      PR_BODY: '## Summary\n\nThe Claude Code agent token reads both amounts.',
      BASE_SHA: shas.base,
      HEAD_SHA: shas.clean,
    });
    expect(lines).toStrictEqual(['checked the PR title, the PR body and 1 commit(s): 0 finding(s)']);
    expect(status).toBe(0);
  });

  it('fails a range with an AI co-author trailer or an agent author, naming the commit and the line', () => {
    const { status, lines } = runCheck({
      PR_TITLE: 'fix(parsers): two',
      BASE_SHA: shas.base,
      HEAD_SHA: shas.agentAuthor,
    });
    expect(status).toBe(1);
    expect(lines).toStrictEqual([
      'checked the PR title, the PR body and 3 commit(s): 2 finding(s)',
      `::error title=AI attribution in commit ${shas.agentAuthor.slice(0, 7)}::"Author: Copilot <198982749+Copilot@users.noreply.github.com>": no AI attribution or AI co-author trailers (docs/workflows/pull-requests.md)`,
      `::error title=AI attribution in commit ${shas.trailer.slice(0, 7)}::"Co-Authored-By: ${CLAUDE}": no AI attribution or AI co-author trailers (docs/workflows/pull-requests.md)`,
    ]);
  });

  it('fails an attribution line in the body even when every commit is clean', () => {
    const { status, lines } = runCheck({
      PR_BODY: 'Summary.\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)',
      BASE_SHA: shas.base,
      HEAD_SHA: shas.clean,
    });
    expect(status).toBe(1);
    expect(lines.at(-1)).toMatch(
      /^::error title=AI attribution in PR body::"🤖 Generated with \[Claude Code\]/u,
    );
  });

  it('fails closed without full SHAs, and on an empty range', () => {
    expect(runCheck({}).status).toBe(1);
    expect(runCheck({ BASE_SHA: 'main', HEAD_SHA: 'HEAD' }).lines).toStrictEqual([
      '::error title=AI attribution::BASE_SHA and HEAD_SHA must be full commit SHAs',
    ]);
    const empty = runCheck({ BASE_SHA: shas.clean, HEAD_SHA: shas.clean });
    expect(empty.status).toBe(1);
    expect(empty.lines.at(-1)).toMatch(/^::error title=AI attribution::no commits in /u);
  });

  it('fails closed when git cannot read the range', () => {
    const { status, lines } = runCheck({ BASE_SHA: 'f'.repeat(40), HEAD_SHA: shas.clean });
    expect(status).toBe(1);
    expect(lines.at(-1)).toMatch(/^::error title=AI attribution::could not check the PR: /u);
  });

  it('never lets a crafted body start a workflow command', () => {
    const { status, lines } = runCheck({
      PR_BODY: 'Generated with Claude Code\n::warning::forged\n::add-mask::x',
      BASE_SHA: shas.base,
      HEAD_SHA: shas.clean,
    });
    expect(status).toBe(1);
    for (const line of lines) expect(line).toMatch(/^(?:checked |::error title=AI attribution)/u);
  });
});
