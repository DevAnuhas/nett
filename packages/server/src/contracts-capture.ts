/** What a signed-in owner can see about their own Bank SMS setup. No message text or device token. */
export interface CaptureDeviceHealth {
  id: string;
  name: string;
  status: 'awaiting_first_capture' | 'received' | 'revoked';
  lastCaptureAt: string | null;
  lastTestAt: string | null;
  unrecognisedCount: number;
}

export interface BankSmsCapture {
  devices: CaptureDeviceHealth[];
  lastCaptureAt: string | null;
  lastTestAt: string | null;
}
