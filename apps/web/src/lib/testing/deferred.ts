/** A promise a test settles by hand, to look at a component while its action is still running. */
export function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  const holder: { resolve?: (value: T) => void } = {};
  // oxlint-disable-next-line promise/avoid-new -- the one way to hold a promise open from outside
  const promise = new Promise<T>((resolve) => {
    holder.resolve = resolve;
  });
  return {
    promise,
    resolve: (value) => {
      holder.resolve?.(value);
    },
  };
}
