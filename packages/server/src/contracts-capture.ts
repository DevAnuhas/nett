/** What a signed-in owner can see about their own Bank SMS setup. No message text or device token. */
export interface CaptureDeviceHealth {
  id: string;
  name: string;
  status: 'awaiting_first_capture' | 'received' | 'revoked';
  lastCaptureAt: string | null;
  lastTestAt: string | null;
  unrecognisedCount: number;
  /**
   * Messages from a sender the person bound that this phone sent and Nett dropped unstored as
   * security messages (D-132): counted so a bank whose alerts trip the filter is never lost silently.
   * Codes are not counted. Additive: older app builds ignore it.
   */
  securityDroppedCount: number;
}

export interface BankSmsCapture {
  devices: CaptureDeviceHealth[];
  lastCaptureAt: string | null;
  lastTestAt: string | null;
}
