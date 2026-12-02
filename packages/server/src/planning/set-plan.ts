/** setPlan dispatch: one validated entry point for every plan section (§5.8, §5.9, MCP set_plan). */
import type { SetPlanInput } from '../contracts.ts';
import type { Ctx } from '../db.ts';
import { NettError } from '../errors.ts';
import { setGoal, setHolding, setHoldingPrice } from './assets-write.ts';
import {
  setCap,
  setIncome,
  setProject,
  setReserved,
  setSavings,
  setSavingsDecision,
  setSharedBill,
} from './plan-write.ts';
import { loadOwner } from './rows.ts';
import { parseInput, setPlanSchema } from './validate.ts';

/** Validates a plan change in depth and applies its section. */
export async function applyPlanChange(ctx: Ctx, input: SetPlanInput): Promise<void> {
  const valid = parseInput(setPlanSchema, input, 'plan change');
  const owner = await loadOwner(ctx);
  switch (valid.section) {
    case 'savings': {
      await setSavings(ctx, valid);
      break;
    }
    case 'reserved': {
      await setReserved(ctx, valid);
      break;
    }
    case 'income': {
      await setIncome(ctx, valid);
      break;
    }
    case 'cap': {
      await setCap(ctx, owner, valid);
      break;
    }
    case 'shared_bill': {
      await setSharedBill(ctx, valid);
      break;
    }
    case 'goal': {
      await setGoal(ctx, owner, valid.goal);
      break;
    }
    case 'holding': {
      await setHolding(ctx, owner, valid.holding);
      break;
    }
    case 'holding_price': {
      await setHoldingPrice(ctx, owner, valid);
      break;
    }
    case 'project': {
      await setProject(ctx, owner, valid);
      break;
    }
    case 'savings_decision': {
      await setSavingsDecision(ctx, valid);
      break;
    }
    default: {
      throw new NettError('invalid_input', 'Unknown plan section');
    }
  }
}
