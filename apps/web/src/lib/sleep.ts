/** Resolves after `ms`. Used for simulated latency in dev fixture mode only. */
export async function sleep(ms: number): Promise<void> {
  // oxlint-disable-next-line promise/avoid-new -- setTimeout has no promise form among Web APIs; this is the one wrapper
  await new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}
