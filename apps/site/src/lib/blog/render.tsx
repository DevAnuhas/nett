/**
 * Turns a post's MDX into React, on the server. Posts are files in this repo, written and reviewed
 * like code, so compiling them is running our own code: nothing a visitor sends ever reaches here.
 */
import { evaluate } from '@mdx-js/mdx';
import type { ReactElement } from 'react';
import { Fragment, jsx, jsxs } from 'react/jsx-runtime';

type Content = Awaited<ReturnType<typeof evaluate>>['default'];

/** A post never changes while the server runs, so each is compiled once and kept, by its text. */
const compiled = new Map<string, Promise<Content>>();

async function compile(body: string): Promise<Content> {
  const { default: content } = await evaluate(body, { Fragment, jsx, jsxs });
  return content;
}

/** The post's body as an element. Styled by <Prose>, which wraps it. */
export async function renderPost(body: string): Promise<ReactElement> {
  let pending = compiled.get(body);
  if (pending === undefined) {
    pending = compile(body);
    compiled.set(body, pending);
  }
  const PostContent = await pending;
  return <PostContent />;
}
