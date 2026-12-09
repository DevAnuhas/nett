/**
 * The SMS sender routes' contract (D-132), frozen inline until the iPhone side takes their fixture
 * files: NettKit's tests need a Swift case for every file in packages/app-api/fixtures, so none is
 * added yet. sms-senders.test.ts replays these exchanges in order and compares each full response
 * exactly; contract.test.ts counts their routes as covered and their names as taken.
 *
 * Each entry is a fixture exactly as fixture-files.ts writes one, placeholders included
 * (`<account:combank>` is a ref both seeds have). To promote one: write `fixture` to
 * fixtures/<name>.json, add a contract step with the same name, method, path, body and status
 * (contract-steps.ts, in this order; before post-workspace-reset, which wipes senders), and delete
 * it here.
 */
import type { Fixture } from './contract-kit.ts';

export interface InlineFixture {
  name: string;
  fixture: Fixture;
}

/**
 * In the order they run: a number bound as typed comes back in its one form, is listed so, and is
 * removed by that form.
 */
export const SMS_SENDER_FIXTURES: readonly InlineFixture[] = [
  {
    name: 'post-sms-sender',
    fixture: {
      request: {
        method: 'POST',
        path: '/v1/sms-senders',
        query: {},
        body: { sender: '0771234567', accountId: '<account:combank>' },
      },
      response: { status: 200, body: { sender: '+94771234567', accountId: '<account:combank>' } },
    },
  },
  {
    name: 'get-sms-senders',
    fixture: {
      request: { method: 'GET', path: '/v1/sms-senders', query: {}, body: null },
      response: {
        status: 200,
        body: { senders: [{ sender: '+94771234567', accountId: '<account:combank>' }] },
      },
    },
  },
  {
    // The sender as a path segment, percent-encoded: "+" goes as %2B.
    name: 'delete-sms-sender',
    fixture: {
      request: { method: 'DELETE', path: '/v1/sms-senders/%2B94771234567', query: {}, body: null },
      response: { status: 204, body: null },
    },
  },
];
