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

/** An error annotation with a title, as the PR checks page and the job log show it. */
export function errorAnnotation(title: string, message: string): string {
  return `::error title=${escapeProperty(title)}::${escapeData(message)}`;
}
