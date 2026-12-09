/**
 * SMS ingest's input and result (ARCHITECTURE.md §5.1, §8.2). Split out of contracts.ts only to
 * keep that file under the line limit; contracts.ts exports every name.
 */

export interface IngestSmsInput {
  text: string;
  sender: string;
  receivedAt: string;
  via: 'shortcut' | 'web' | 'seed' | 'test';
  deviceId?: string;
  /**
   * The phone's id for this one message (D-133): a UUID, reused only when it retries the same
   * message. With one, only the same id with the same sender and text within 31 days is a
   * duplicate, so identical texts with different ids are separate messages, and an id reused for
   * another text stores that text too. Without one, the same text within ±15 minutes is.
   */
  deliveryId?: string;
}

/** Deliberately minimal: the device token is write-only and must learn nothing about the ledger. */
export interface IngestSmsResult {
  status: 'accepted' | 'duplicate' | 'dropped';
  /** Server-internal; not returned to devices. */
  detail?: {
    originalId?: string;
    outcome?:
      | 'estimated'
      | 'event'
      | 'joined'
      | 'ignored'
      | 'unrouted'
      | 'failed'
      | 'otp'
      // A bound sender's security message (D-132): dropped unstored, counted on Capture health.
      | 'security'
      | 'sender_not_allowed'
      | 'before_start';
    transactionId?: string;
    questionIds?: string[];
    /** Stored although its delivery id came with another message before: a client bug to see (D-133). */
    deliveryIdReused?: true;
  };
}
