import { act } from '@testing-library/react';

/** Lets the next animation frame run, inside act: what a hook decides after the page paints. */
export async function nextFrame(): Promise<void> {
  await act(async () => {
    // oxlint-disable-next-line promise/avoid-new -- the one way to wait for a frame
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => {
        resolve();
      });
    });
  });
}
