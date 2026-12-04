/**
 * GitHub workflow commands for the CI checks in scripts/ci. Text that came from a PR (a title, a
 * body line, a commit message) goes only into the message, escaped, so it can never end the
 * command early or start one of its own.
 */

function escapeData(value: string): string {
  return value.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
}

function escapeProperty(value: string): string {
  return escapeData(value).replaceAll(':', '%3A').replaceAll(',', '%2C');
}

/** Where an annotation points: a repo-relative file, and optionally a 1-based line and column in it. */
export interface AnnotationLocation {
  readonly file: string;
  readonly line?: number;
  readonly column?: number;
}

function locationProperties(at: AnnotationLocation): string {
  const line = at.line === undefined ? '' : `line=${at.line},`;
  const column = at.column === undefined ? '' : `col=${at.column},`;
  return `file=${escapeProperty(at.file)},${line}${column}`;
}

/**
 * An error annotation with a title, as the PR checks page and the job log show it. With a location,
 * GitHub also pins it to that file and line in the PR's diff.
 */
export function errorAnnotation(title: string, message: string, at?: AnnotationLocation): string {
  const location = at === undefined ? '' : locationProperties(at);
  return `::error ${location}title=${escapeProperty(title)}::${escapeData(message)}`;
}
