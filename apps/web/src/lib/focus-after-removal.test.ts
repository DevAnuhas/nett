// @vitest-environment happy-dom
/**
 * Where focus goes when an action removes the list item it was started from (the owner's rule):
 * the next item in the list, else the section's heading.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { focusAfterRemoval, focusAfterRemovalFromTransientList, sectionHeading } from './focus-after-removal';

function page(html: string): void {
  document.body.innerHTML = html;
}

function byId(id: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(`[id="${id}"]`);
  if (found === null) throw new Error(`no #${id}`);
  return found;
}

const LIST = `
  <h1 tabindex="-1" id="page">Settings</h1>
  <section aria-labelledby="devices-title">
    <h2 id="devices-title" tabindex="-1">Devices</h2>
    <ul>
      <li><span>Phone A</span><button id="a">Revoke Phone A</button></li>
      <li><span>Phone B</span><button id="b-rename">Rename Phone B</button><button id="b">Revoke Phone B</button></li>
      <li><span>Phone C</span><button id="c" disabled>Revoke Phone C</button></li>
      <li><span>Phone D</span><button id="d">Revoke Phone D</button></li>
    </ul>
  </section>`;

describe('focusAfterRemoval', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('is the next item’s first control', () => {
    page(LIST);
    expect(focusAfterRemoval(byId('a'))?.id).toBe('b-rename');
  });

  it('passes over a next item with nothing to focus, to the one after it', () => {
    page(LIST);
    expect(focusAfterRemoval(byId('b'))?.id).toBe('d');
  });

  it('is the section’s heading after the last item', () => {
    page(LIST);
    expect(focusAfterRemoval(byId('d'))?.id).toBe('devices-title');
  });

  it('is the section’s heading for a control in no list item', () => {
    page(
      `<section aria-labelledby="t"><h2 id="t" tabindex="-1">This payday</h2><button id="x">Move</button></section>`,
    );
    expect(focusAfterRemoval(byId('x'))?.id).toBe('t');
  });
});

describe('sectionHeading', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('is the heading that names the nearest section', () => {
    page(LIST);
    expect(sectionHeading(byId('a'))?.id).toBe('devices-title');
  });

  it('is the page’s heading outside any named section', () => {
    page(`<h1 id="page" tabindex="-1">Questions</h1><div><button id="x">Void</button></div>`);
    expect(sectionHeading(byId('x'))?.id).toBe('page');
  });

  it('is nothing for an element no longer on the page', () => {
    page(LIST);
    const a = byId('a');
    a.remove();
    expect(sectionHeading(a)).toBeNull();
  });
});

const TRANSIENT = `
  <h1 tabindex="-1" id="page">Questions</h1>
  <section aria-labelledby="recurring-title">
    <h2 id="recurring-title" tabindex="-1">Possible recurring charges</h2>
    <ul>
      <li><button id="one">Confirm recurring</button><button id="one-dismiss">Dismiss</button></li>
      <li><button id="two">Confirm recurring</button></li>
    </ul>
  </section>`;

const LAST_ONE = `
  <h1 tabindex="-1" id="page">Questions</h1>
  <section aria-labelledby="recurring-title">
    <h2 id="recurring-title" tabindex="-1">Possible recurring charges</h2>
    <ul><li><button id="only">Confirm recurring</button></li></ul>
  </section>`;

describe('focusAfterRemovalFromTransientList', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('is the next item’s first control while there is one', () => {
    page(TRANSIENT);
    expect(focusAfterRemovalFromTransientList(byId('one-dismiss'))?.id).toBe('two');
  });

  it('is the section’s heading after the last of several items: the section stays', () => {
    page(TRANSIENT);
    expect(focusAfterRemovalFromTransientList(byId('two'))?.id).toBe('recurring-title');
  });

  it('is the page’s heading when the only item leaves, taking its section with it', () => {
    page(LAST_ONE);
    expect(focusAfterRemovalFromTransientList(byId('only'))?.id).toBe('page');
  });

  it('is nothing for a control no longer on the page', () => {
    page(LAST_ONE);
    const gone = byId('only');
    gone.remove();
    expect(focusAfterRemovalFromTransientList(gone)).toBeNull();
  });
});
