// @vitest-environment happy-dom
/**
 * Plan's add buttons name what they add ("Add <name>", names up to 80 characters). At size lg a
 * long name ran off a 320 px sheet, and its start could not be scrolled to: each wraps instead.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { GoalForm } from './goal-form';
import { IncomeForm } from './income-form';
import { ProjectForm } from './project-form';
import { SharedBillForm } from './shared-bill-form';

const TODAY = '2026-12-04';
/** Forty characters, as a person might name a goal or a project. */
const LONG = 'Wickramasinghearachchige family land fund';
const PEOPLE = [{ id: '0b3f1c2e-0004-4000-8000-0000000000d1', name: 'Ama Perera' }];
const CATEGORIES = [{ id: '0b3f1c2e-0005-4000-8000-0000000000e1', name: 'Phone & internet' }];

function typeName(label: string): void {
  fireEvent.change(screen.getByRole('textbox', { name: label }), { target: { value: LONG } });
}

/** How the submit button, named "Add <name>", lays out its label. */
function addButtonLayout(): { wraps: boolean; tall: boolean; label: string | null; breaksWords: boolean } {
  const button = screen.getByRole('button', { name: `Add ${LONG}` });
  const classes = button.className.split(' ');
  const label = button.firstElementChild;
  return {
    wraps: classes.includes('whitespace-normal') && classes.includes('h-auto'),
    tall: classes.includes('min-h-13'),
    label: label?.textContent ?? null,
    breaksWords: label?.className.split(' ').includes('break-words') ?? false,
  };
}

const WRAPS = { wraps: true, tall: true, label: `Add ${LONG}`, breaksWords: true };

describe('plan add buttons with a long name', () => {
  afterEach(() => {
    cleanup();
  });

  it('wraps "Add <goal>"', () => {
    render(<GoalForm today={TODAY} />);
    typeName('Goal name');
    expect(addButtonLayout()).toStrictEqual(WRAPS);
  });

  it('wraps "Add <income>"', () => {
    render(<IncomeForm />);
    typeName('Name');
    expect(addButtonLayout()).toStrictEqual(WRAPS);
  });

  it('wraps "Add <project>"', () => {
    render(<ProjectForm />);
    typeName('Project name');
    expect(addButtonLayout()).toStrictEqual(WRAPS);
  });

  it('wraps "Add <shared bill>"', () => {
    render(<SharedBillForm categories={CATEGORIES} people={PEOPLE} />);
    typeName('Name');
    expect(addButtonLayout()).toStrictEqual(WRAPS);
  });
});
