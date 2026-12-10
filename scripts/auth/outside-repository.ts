/**
 * Where a script may read or write a private key: never inside this repository or any other git
 * work tree, where one `git add` would publish it (the repository is public). Links are followed, so
 * a link that leads back into a repository is refused too.
 */
import { execFileSync } from 'node:child_process';
import { realpath } from 'node:fs/promises';
import path from 'node:path';

function isInside(target: string, root: string): boolean {
  const relative = path.relative(root, target);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

function insideGitWorkTree(dir: string): boolean {
  try {
    // No shell: the folder is one argument.
    // oxlint-disable-next-line node/no-sync -- one git call in a CLI entry point
    const answer = execFileSync('git', ['-C', dir, 'rev-parse', '--is-inside-work-tree'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return answer.trim() === 'true';
  } catch {
    // Not a work tree: git exits non-zero there.
    return false;
  }
}

/**
 * Refuses a key path inside `repoRoot` or any git work tree, following links: the folder must
 * exist, and a file already there must not lead back into a repository either.
 */
export async function assertOutsideRepository(target: string, repoRoot: string): Promise<void> {
  const absolute = path.resolve(target);
  const dir = await realpath(path.dirname(absolute)).catch(() => null);
  if (dir === null) throw new Error('key path: the key file’s folder does not exist');
  const root = await realpath(repoRoot);
  const linked = await realpath(absolute).catch(() => null);
  const places = [path.join(dir, path.basename(absolute)), ...(linked === null ? [] : [linked])];
  const inside = places.some((place) => isInside(place, root));
  if (inside || insideGitWorkTree(dir)) {
    throw new Error(
      'key path: refusing a key path inside a repository; keep keys outside it, such as in ~/.config/…',
    );
  }
}
