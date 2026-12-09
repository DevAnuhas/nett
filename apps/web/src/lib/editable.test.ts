// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { isEditableTarget } from './editable';

function element(html: string): Element | null {
  document.body.innerHTML = html;
  return document.body.firstElementChild;
}

describe('isEditableTarget', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('is true where the person types: text fields, text areas, content they edit', () => {
    for (const html of [
      '<input />',
      '<input type="text" />',
      '<input type="search" />',
      '<input type="email" />',
      '<input type="number" />',
      '<input type="password" />',
      '<textarea></textarea>',
      '<div contenteditable="true"></div>',
    ]) {
      expect(isEditableTarget(element(html))).toBe(true);
    }
  });

  it('is false for controls that take no typing, and for anything else', () => {
    for (const html of [
      '<input type="checkbox" />',
      '<input type="radio" />',
      '<input type="range" />',
      '<input type="button" />',
      '<input type="file" />',
      '<button type="button">Add</button>',
      '<a href="/plan">Plan</a>',
      '<div></div>',
    ]) {
      expect(isEditableTarget(element(html))).toBe(false);
    }
    expect(isEditableTarget(null)).toBe(false);
  });
});
