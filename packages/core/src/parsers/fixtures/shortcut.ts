/**
 * Synthetic texts for the iPhone Shortcut's filter (parsers/shortcut.ts): alerts in forms the
 * builders never print, every family of one-time code, and what else a phone receives. Shared by
 * the pattern sync test and scripts/shortcut/check-icu.ts (the same corpus through real ICU).
 */

export interface LenientAlert {
  source: string;
  bankCode: string;
  text: string;
  receivedAt?: string;
}

/** Alerts the parsers accept in forms the builders never print: no greeting, a/c, Rs., lower case. */
export const SHORTCUT_LENIENT_ALERTS: readonly LenientAlert[] = [
  {
    source: 'combank purchase, no greeting, authorized, credit card, no #',
    bankCode: 'combank',
    text: 'Purchase at SAMPLE CAFE COLOMBO 05 LK for LKR 850.00 on 17/11/26 02:34 PM has been authorized on your credit card ending 9876',
  },
  {
    source: 'combank purchase across lines',
    bankCode: 'combank',
    text: 'Dear  Cardholder,\nPurchase at   SAMPLE CAFE   COLOMBO 05 LK  for LKR  850.00 on 17/11/26  02:34 PM has been\nauthorised on your debit card ending #1234.',
  },
  {
    source: 'combank cash withdrawal, your card ending with',
    bankCode: 'combank',
    text: 'Cash withdrawal at SAMPLE ATM COLOMBO LK for LKR 1,000.00 on 01/12/26 09.05 am from your debit card ending with #1234.',
  },
  {
    source: 'combank credit to a masked A/C',
    bankCode: 'combank',
    text: 'Credit for LKR 1,000.00 to A/C xxxx0001 at 9:05 AM',
    receivedAt: '2026-12-01T09:10:00+05:30',
  },
  {
    source: 'combank cancel, American spelling',
    bankCode: 'combank',
    text: 'Your transaction at SAMPLE SHOP on your credit card ending 1234 has been canceled',
  },
  {
    source: 'combank decline without a reason',
    bankCode: 'combank',
    text: 'Your card was declined. The attempted transaction amount was USD 5.00 at SAMPLE APP US on 01/12/26 09:05 AM.',
  },
  {
    source: 'sampath POS, Rs. and A/C',
    bankCode: 'sampath',
    text: 'Rs. 500.00 debited from A/C xx0001 via POS at SAMPLE CAFE 4000\n01/12/2026 9:05',
  },
  {
    source: 'sampath e-Com',
    bankCode: 'sampath',
    text: 'USD 4.99 debited from AC **0001 for e-Com SAMPLEAPPS.COM 1234\n01/12/2026 09:05:00',
  },
  {
    source: 'sampath fund transfer, singular',
    bankCode: 'sampath',
    text: 'LKR 2,000.00 debited from AC **0001 for Fund Transfer to SAMPLE PERSON\n01/12/2026 09:05:00',
  },
];

/** Every family of one-time code the server drops (parsers/otp.ts). Synthetic codes only. */
export const ONE_TIME_CODE_TEXTS = [
  'Your login code: 000000',
  '000000 is your security code for SAMPLE BANK.',
  'Use authentication code 000000 to approve the payment.',
  'Your sign-in code is 000000',
  'Confirmation code: 000000',
  'TAN 000000 for your transfer to SAMPLE TRADERS.',
  'Never share this code: 000000',
  'Your one time PIN is 000000',
  'One-time code 000000 for SAMPLE BANK',
  'Your passcode is 000000',
  'O.T.P 000000 for login',
  'OTP000000 is valid for 5 minutes',
  'Verification code 000000',
  // Found by the independent review: an alert-like OTP leaves the phone unless every OTP mention stops it.
  '000000 is the OTP for LKR 5,000.00 txn from your card ending 1234',
  'OTP for your purchase of LKR 5,000.00 at SAMPLE STORE with card ending 1234 : 000000',
  'Your O\u200BTP for LKR 5,000.00 from your card ending 1234 is 000000',
  'Your O\u00ADT\u00ADP for LKR 5,000.00 from your card ending 1234 is 000000',
  '\uFEFFOTP 000000 for LKR 5,000.00 txn from your card ending 1234',
  '\uFF2F\uFF34\uFF30 000000 for LKR 5,000.00 txn from your card ending 1234',
  'Enter 000000 to approve the payment of LKR 5,000.00 at SAMPLE STORE.',
  'Use 000000 to confirm your new payee.',
  'Your\nOTP\nis 000000',
  'Use O T P 000000',
  'Your ONE-TIME-PASSCODE is 000000',
  'Your Sampath Vishwa login code is 000000\nGet protected -Do not Share OTP',
  'LKR 4,000.00 debited from AC **0001. Your OTP is 000000. Do not share OTP',
  'LKR 4,000.00 debited from AC **0001 verification code 000000\nGet protected -Do not Share OTP',
  'Dear Cardholder, Purchase at SAMPLE CAFE COLOMBO 05 LK for LKR 850.00 on 17/11/26 02:34 PM has been authorised on your debit card ending #1234. Never share your OTP with anyone.',
] as const;

/**
 * One-time codes only the server catches: the phone has no NFKC, so code words in full-width or
 * other compatibility forms pass its OTP step (the full-width OTP letters themselves are covered).
 * The server's isOtp drops them before anything is stored.
 */
export const PHONE_GAP_TEXTS = [
  'Dear Cardholder, Purchase at SAMPLE STORE COLOMBO 05 LK for LKR 5,000.00 on 01/12/26 10:00 AM has been authorised on your debit card ending #1234. Your \uFF4C\uFF4F\uFF47\uFF49\uFF4E \uFF43\uFF4F\uFF44\uFF45: 000000',
] as const;

/** What a phone also receives: none of it may leave the phone. Synthetic. */
export const PERSONAL_TEXTS = [
  'Hey, are we still on for lunch at 1?',
  'Can you send me Rs 500 for the cake? I paid at the bakery.',
  'I made a withdrawal at the ATM near the office, it was out of cash',
  'lol my card was declined at the shop again',
  'Purchase at the market went fine, see you at 6',
  'Your transaction at the post office is ready for pickup',
  'Credit for the project goes to the whole team!',
  'Paid 2,500.00 for the tickets, transfer me your share',
  'Reminder: dentist appointment tomorrow at 10:30',
  'Call me when you are free',
  // Found by the independent review: personal texts that carry a fragment of an alert template.
  'I took 5000 from your card ending 1234 lol',
  'the card ending 1234 has been cancelled',
  'It has been authorised on your credit card ending 1234 apparently',
  'LKR 500 debited from AC 1234 via POS at the cafe, can you pay me back?',
  'Rs 2000 debited from a/c 0001 for funds, sorry',
  'so the attempted transaction amount was LKR 5,000.00 at the shop',
] as const;

export const PROMO_TEXTS = [
  'SAMPLE TELCO: Get 10GB data for LKR 499 this weekend only. Dial #123# to activate.',
  'SAMPLE MART: Buy 2 get 1 free on all snacks until 31/12. T&C apply.',
  'Your SAMPLE TAXI ride is arriving in 3 minutes. Driver: Kamal, CAB-0000.',
  'SAMPLE BANK: Enjoy 20% off at SAMPLE CAFE with your credit card this December!',
  'Dear Customer, your bill of LKR 1,250.00 for 0770000000 is due on 15/12/2026.',
  'Dear Cardholder, apply for a SAMPLE credit card today and get a welcome gift.',
  'Your parcel SAMPLE-0000 will be delivered today between 10:00 and 14:00.',
] as const;
