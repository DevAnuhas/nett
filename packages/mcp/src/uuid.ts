/**
 * The one id schema every input uses (MCP tools, set_plan, the app API). Ids are lower-case
 * everywhere in Nett and places are found by their lower-case id, so an upper-case UUID (Swift's
 * `uuidString`) is lower-cased here and finds the same row (review-20, review-21).
 */
import { z } from 'zod';

export const uuid = z.uuid().transform((value) => value.toLowerCase());
