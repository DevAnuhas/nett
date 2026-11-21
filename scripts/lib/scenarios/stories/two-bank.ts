/**
 * One continuous synthetic story, 1 Nov 2026 - 31 Jan 2027, across ComBank (8000000001, card
 * #1234) and Sampath (100000000001, AC **0001). Scenarios two-bank-nov-2026, two-bank-dec-2026,
 * broken-row-nov-2026 and gap-jan-2027 are slices of it, so December opens exactly where
 * November closed. Every merchant, person and number is invented.
 */
import type { LocalStamp, Person, QuestionAnswer } from '../model.ts';
import { EMPLOYER } from '../model.ts';
import {
  atm,
  builtIn,
  cancelledPurchase,
  combankInterestAndTax,
  declineThenRetry,
  moneyIn,
  moneyOut,
  otp,
  ownTransferToSampath,
  purchase,
  refund,
  sampathInterest,
  sampathParticulars,
  sampathServiceCharge,
  sampathSmsAlertFee,
} from '../events.ts';
import { Timeline, minor } from '../timeline.ts';

const at = (date: string, time: string): LocalStamp => ({ date, time });
const groceries = { type: 'categorize', category: 'Groceries' } as const;
const eatingOut = { type: 'categorize', category: 'Eating out' } as const;
const transport = { type: 'categorize', category: 'Transport' } as const;
const shopping = { type: 'categorize', category: 'Shopping' } as const;
const health = { type: 'categorize', category: 'Health' } as const;
const subscriptions = { type: 'categorize', category: 'Subscriptions' } as const;
const entertainment = { type: 'categorize', category: 'Entertainment' } as const;
const gifts = { type: 'categorize', category: 'Gifts & giving' } as const;
const household = { type: 'categorize', category: 'Household' } as const;
const SHARED: Person[] = ['Ama Perera', 'Kamal Silva', 'Nimal Fernando'];
const telcoSplit: QuestionAnswer = {
  type: 'split',
  category: 'Phone & internet',
  people: SHARED,
  equal: true,
};
const salary = { type: 'income', source: 'Salary' } as const;
const rent = { type: 'category_transfer', category: 'Rent' } as const;

/** The shared phone bill: an online card payment with a 3-D Secure OTP and no purchase SMS. */
function telcoBill(t: Timeline, otpAt: LocalStamp, postsOn: string): void {
  otp(t, { at: otpAt, merchant: 'SAMPLE TELCO PLC', amount: '4,000.00' });
  purchase(t, {
    bank: 'combank',
    at: otpAt,
    name: 'SAMPLE TELCO PLC',
    descriptor: 'SAMPLE TELCO PLC COLOMBO 02 LK',
    amount: '4,000.00',
    smsDelay: null,
    posts: { date: postsOn, valueDate: otpAt.date },
    answer: telcoSplit,
    sharedWith: SHARED,
    note: 'shared bill: me + Ama + Kamal + Nimal, equal shares',
  });
}

function rentToKPerera(t: Timeline, date: string): void {
  moneyOut(t, {
    bank: 'combank',
    date,
    description: 'K PERERA',
    counterparty: 'K PERERA',
    amount: '15,000.00',
    answer: rent,
  });
}

function salaryCredit(t: Timeline, date: string, smsTime: string | null): void {
  moneyIn(t, {
    bank: 'combank',
    date,
    description: EMPLOYER,
    counterparty: EMPLOYER,
    amount: '250,000.00',
    answer: salary,
    ...(smsTime === null ? {} : { sms: { time: smsTime, delay: 40 } }),
  });
}

/** 1-12 Nov. Returns the SAMPLE FASHION purchase, refunded on the 14th. */
function novemberEarly(t: Timeline): string {
  sampathServiceCharge(t, '2026-11-02', '2026-10-01', '2026-10-31');
  purchase(t, {
    bank: 'combank',
    at: at('2026-11-02', '08:10:00'),
    name: 'SAMPLE SUPERMARKET',
    descriptor: 'SAMPLE SUPERMARKET NUGEGODA COLK',
    amount: '6,450.75',
    smsDelay: 95,
    posts: { date: '2026-11-03', valueDate: '2026-11-02' },
    answer: groceries,
  });
  sampathSmsAlertFee(t, '2026-11-03', '202610');
  purchase(t, {
    bank: 'combank',
    at: at('2026-11-03', '18:40:00'),
    name: 'SAMPLE PHARMACY',
    descriptor: 'SAMPLE PHARMACY DEHIWALA LK',
    amount: '1,120.00',
    smsDelay: null,
    posts: { date: '2026-11-04', valueDate: '2026-11-03' },
    answer: health,
    note: 'missed SMS',
  });
  purchase(t, {
    bank: 'combank',
    at: at('2026-11-05', '19:30:00'),
    name: 'SAMPLE CAFE',
    descriptor: 'SAMPLE CAFE COLOMBO 05 LK',
    amount: '850.00',
    smsDelay: 60,
    posts: { date: '2026-11-06', valueDate: '2026-11-05' },
    answer: eatingOut,
  });
  purchase(t, {
    bank: 'combank',
    at: at('2026-11-08', '00:20:00'),
    name: 'SAMPLE NIGHT MART STR',
    descriptor: 'SAMPLE NIGHT MART STRCOLOMBO 01 LK',
    amount: '2,315.50',
    smsDelay: 130,
    posts: { date: '2026-11-09', valueDate: '2026-11-08' },
    answer: household,
    note: '12:20 AM purchase; merchant glued to the city',
  });
  const fashion = purchase(t, {
    bank: 'combank',
    at: at('2026-11-08', '15:15:00'),
    name: 'SAMPLE FASHION',
    descriptor: 'SAMPLE FASHION MAHARAGAMA LK',
    amount: '7,800.00',
    smsDelay: 50,
    posts: { date: '2026-11-10', valueDate: '2026-11-08' },
    answer: shopping,
  });
  ownTransferToSampath(t, {
    date: '2026-11-10',
    arrives: '2026-11-11',
    amount: '50,000.00',
    note: 'OWN TFR NOV',
  });
  purchase(t, {
    bank: 'combank',
    at: at('2026-11-12', '11:05:00'),
    name: 'SAMPLE BOOKSHOP',
    descriptor: 'SAMPLE BOOKSHOP COLOMBO 03 LK',
    amount: '1,875.00',
    smsDelay: 70,
    posts: null,
    answer: entertainment,
    note: 'never posts and is never cancelled',
  });
  const paypalVerification = purchase(t, {
    bank: 'sampath',
    at: at('2026-11-12', '10:31:44'),
    name: 'PAYPAL',
    channel: 'ecom',
    ref: '12345678',
    amount: '300.00',
    smsDelay: 20,
    answer: subscriptions,
    note: 'PayPal card verification, reversed the same day',
  });
  refund(t, paypalVerification, {
    bank: 'sampath',
    date: '2026-11-12',
    description: sampathParticulars('eCom/REV', 'PAYPAL', '12345678'),
    amount: '300.00',
  });
  return fashion;
}

/** 12-21 Nov. */
function novemberMid(t: Timeline, fashion: string): void {
  purchase(t, {
    bank: 'combank',
    at: at('2026-11-12', '23:20:00'),
    name: 'SAMPLEGAMES',
    descriptor: 'PAYPAL *SAMPLEGAMES 4029357733 GB',
    statementDescription: 'PAYPAL *SAMPLEGAMES',
    amount: '2,990.00',
    smsDelay: 110,
    posts: { date: '2026-11-14', valueDate: '2026-11-13' },
    answer: entertainment,
    note: 'PayPal-funded purchase',
  });
  purchase(t, {
    bank: 'combank',
    at: at('2026-11-13', '09:10:00'),
    name: 'SAMPLE RIDES',
    descriptor: 'SAMPLE RIDES COLOMBO 07 LK',
    amount: '1,460.00',
    smsDelay: 6900,
    posts: { date: '2026-11-17', valueDate: '2026-11-13' },
    answer: transport,
    note: 'SMS arrives 1 h 55 min late; posts 4 days later',
  });
  refund(t, fashion, {
    bank: 'combank',
    date: '2026-11-14',
    description: 'RETURN SAV SAMPLE FASHION',
    amount: '7,800.00',
  });
  purchase(t, {
    bank: 'sampath',
    at: at('2026-11-14', '19:22:47'),
    name: 'SAMPLE STORE - NUGEGOD',
    terminal: '40000003',
    amount: '3,245.60',
    smsDelay: 15,
    answer: groceries,
    note: 'truncated merchant name',
  });
  telcoBill(t, at('2026-11-15', '20:00:00'), '2026-11-16');
  purchase(t, {
    bank: 'combank',
    at: at('2026-11-16', '06:12:00'),
    name: 'EXAMPLEHOST.COM',
    descriptor: 'EXAMPLEHOST.COM* AB12CD +100****0000 US',
    statementDescription: 'PURCHASE   EXAMPLEHOST.COM* AB12CD',
    amount: '3.50',
    currency: 'USD',
    posted: '1,215.40',
    smsDelay: 40,
    posts: { date: '2026-11-18', valueDate: '2026-11-16' },
    answer: subscriptions,
    note: 'USD 3.50 posts as Rs 1,215.40',
  });
  purchase(t, {
    bank: 'combank',
    at: at('2026-11-17', '14:34:00'),
    name: 'SAMPLE CAFE',
    descriptor: 'SAMPLE CAFE COLOMBO 05 LK',
    amount: '850.00',
    smsDelay: 120,
    posts: { date: '2026-11-18', valueDate: '2026-11-17' },
    answer: eatingOut,
  });
  purchase(t, {
    bank: 'sampath',
    at: at('2026-11-18', '06:00:00'),
    name: 'SAMPLE STREAMING',
    channel: 'ecom',
    ref: '99999999',
    amount: '1,490.00',
    smsDelay: 25,
    answer: subscriptions,
  });
  purchase(t, {
    bank: 'combank',
    at: at('2026-11-19', '07:45:00'),
    name: 'SAMPLE BAKERY',
    descriptor: 'SAMPLE BAKERY NUGEGODA LK',
    amount: '640.00',
    smsDelay: null,
    answer: groceries,
    note: 'missed SMS',
  });
}

/** 21-30 Nov. */
function novemberLate(t: Timeline): void {
  moneyIn(t, {
    bank: 'combank',
    date: '2026-11-21',
    description: 'KAMAL SILVA',
    counterparty: 'KAMAL SILVA',
    amount: '1,000.00',
    answer: { type: 'person', person: 'Kamal Silva', meaning: 'repaid_me' },
    sms: { date: '2026-11-20', time: '23:58:00', delay: 390 },
  });
  cancelledPurchase(
    t,
    {
      bank: 'combank',
      at: at('2026-11-21', '20:05:00'),
      name: 'SAMPLE FOOD DELIVERY',
      descriptor: 'SAMPLE FOOD DELIVERY 852 LK',
      amount: '2,340.00',
      smsDelay: 35,
      answer: eatingOut,
      note: 'authorisation cancelled by the merchant',
    },
    26,
  );
  atm(t, {
    bank: 'combank',
    at: at('2026-11-22', '17:03:00'),
    location: 'OTHERBANK OLD ROAD R LK',
    statementLocation: 'OTHERBANK OLD ROAD R',
    cash: '5,000.00',
    fee: '30.00',
    postsOn: '2026-11-23',
  });
  atm(t, {
    bank: 'sampath',
    at: at('2026-11-22', '18:10:05'),
    location: 'SAMPLE BANK ATM MAHARAGAMA',
    statementLocation: 'SAMPLE BANK ATM MAHARAGAMA',
    cash: '5,000.00',
    fee: '30.00',
    postsOn: '2026-11-22',
  });
  rentToKPerera(t, '2026-11-23');
  declineThenRetry(
    t,
    { at: at('2026-11-24', '12:43:00'), descriptor: 'SAMPLE FOOD DELIVERY 852 LK', amount: '1,250.00' },
    {
      bank: 'sampath',
      at: at('2026-11-24', '12:47:10'),
      name: 'SAMPLE FOOD DELIVERY',
      terminal: '40000002',
      amount: '1,250.00',
      smsDelay: 12,
      answer: eatingOut,
    },
  );
  salaryCredit(t, '2026-11-25', '09:02:00');
  purchase(t, {
    bank: 'sampath',
    at: at('2026-11-26', '14:14:01'),
    name: 'SAMPLE CAFE',
    terminal: '40000001',
    amount: '500.00',
    smsDelay: 20,
    answer: eatingOut,
  });
  purchase(t, {
    bank: 'combank',
    at: at('2026-11-26', '18:30:00'),
    name: 'SAMPLE SUPERMARKET',
    descriptor: 'SAMPLE SUPERMARKET NUGEGODA COLK',
    amount: '9,860.40',
    smsDelay: 75,
    posts: { date: '2026-11-27', valueDate: '2026-11-26' },
    answer: groceries,
  });
  purchase(t, {
    bank: 'combank',
    at: at('2026-11-29', '21:58:00'),
    name: 'SAMPLE CAFE',
    descriptor: 'SAMPLE CAFE COLOMBO 05 LK',
    amount: '990.00',
    smsDelay: 65,
    posts: { date: '2026-12-01', valueDate: '2026-11-29' },
    answer: eatingOut,
    note: 'posts in December',
  });
  combankInterestAndTax(t, '2026-11-30', '152.35');
  sampathInterest(t, { date: '2026-11-30', from: '2026-11-01', to: '2026-11-30', amount: '12.40' });
}

function november(t: Timeline): void {
  novemberMid(t, novemberEarly(t));
  novemberLate(t);
}

/** 1-10 Dec, including the PUR REV of SAMPLE ELECTRONICS. */
function decemberEarly(t: Timeline): void {
  atm(t, {
    bank: 'combank',
    at: at('2026-12-02', '16:44:00'),
    location: 'CITY OFFICE-1 BR COLOMBO COLK',
    statementLocation: 'CITY OFFICE-1 BR COLOMBO',
    cash: '5,000.00',
    fee: '0.00',
    postsOn: '2026-12-02',
    receiptUrl: 'https://vas.combank.net/rec/XXXXXXXXXXXXXXXX',
  });
  sampathServiceCharge(t, '2026-12-02', '2026-11-01', '2026-11-30');
  purchase(t, {
    bank: 'combank',
    at: at('2026-12-03', '10:15:00'),
    name: 'SAMPLE SUPERMARKET',
    descriptor: 'SAMPLE SUPERMARKET NUGEGODA COLK',
    amount: '7,245.30',
    smsDelay: 80,
    posts: { date: '2026-12-04', valueDate: '2026-12-03' },
    answer: groceries,
  });
  sampathSmsAlertFee(t, '2026-12-03', '202611');
  rentToKPerera(t, '2026-12-05');
  purchase(t, {
    bank: 'sampath',
    at: at('2026-12-05', '08:02:31'),
    name: 'SAMPLE BAKERY',
    terminal: '40000004',
    amount: '820.00',
    smsDelay: 18,
    answer: groceries,
  });
  const electronics = purchase(t, {
    bank: 'combank',
    at: at('2026-12-06', '16:20:00'),
    name: 'SAMPLE ELECTRONICS',
    descriptor: 'SAMPLE ELECTRONICS COLOMBO 04 LK',
    amount: '12,500.00',
    smsDelay: 55,
    posts: { date: '2026-12-07', valueDate: '2026-12-06' },
    answer: shopping,
  });
  builtIn(t, 'cash_deposit', {
    bank: 'combank',
    date: '2026-12-08',
    description: 'DEPOSIT-NUGEGODA CRM1 BR',
    amount: minor('10,000.00'),
  });
  refund(t, electronics, {
    bank: 'combank',
    date: '2026-12-10',
    description: 'PUR REV SAMPLE ELECTRONICS',
    amount: '12,500.00',
  });
}

/** 9-31 Dec. */
function decemberLate(t: Timeline): void {
  purchase(t, {
    bank: 'combank',
    at: at('2026-12-09', '06:12:00'),
    name: 'EXAMPLEHOST.COM',
    descriptor: 'EXAMPLEHOST.COM* CD34EF +100****0000 US',
    statementDescription: 'PURCHASE   EXAMPLEHOST.COM* CD34EF',
    amount: '3.50',
    currency: 'USD',
    posted: '1,212.75',
    smsDelay: 35,
    posts: { date: '2026-12-11', valueDate: '2026-12-09' },
    answer: subscriptions,
  });
  purchase(t, {
    bank: 'sampath',
    at: at('2026-12-11', '06:00:00'),
    name: 'SAMPLE STREAMING',
    channel: 'ecom',
    ref: '99999999',
    amount: '1,490.00',
    smsDelay: 25,
    answer: subscriptions,
  });
  purchase(t, {
    bank: 'combank',
    at: at('2026-12-12', '11:40:00'),
    name: 'SAMPLE PHARMACY',
    descriptor: 'SAMPLE PHARMACY DEHIWALA LK',
    amount: '2,180.00',
    smsDelay: 90,
    posts: { date: '2026-12-13', valueDate: '2026-12-12' },
    answer: health,
  });
  telcoBill(t, at('2026-12-14', '19:45:00'), '2026-12-16');
  purchase(t, {
    bank: 'sampath',
    at: at('2026-12-15', '17:05:12'),
    name: 'SAMPLE STORE - NUGEGOD',
    terminal: '40000003',
    amount: '4,110.25',
    smsDelay: 16,
    answer: groceries,
  });
  purchase(t, {
    bank: 'combank',
    at: at('2026-12-18', '12:59:00'),
    name: 'SAMPLE CAFE',
    descriptor: 'SAMPLE CAFE COLOMBO 05 LK',
    amount: '1,340.00',
    smsDelay: 70,
    posts: { date: '2026-12-19', valueDate: '2026-12-18' },
    answer: eatingOut,
    note: '12:59 PM edge',
  });
  atm(t, {
    bank: 'sampath',
    at: at('2026-12-19', '10:31:40'),
    location: 'SAMPLE BANK ATM MAHARAGAMA',
    statementLocation: 'SAMPLE BANK ATM MAHARAGAMA',
    cash: '3,000.00',
    fee: '30.00',
    postsOn: '2026-12-19',
  });
  moneyIn(t, {
    bank: 'combank',
    date: '2026-12-20',
    description: 'AMA PERERA',
    counterparty: 'AMA PERERA',
    amount: '1,000.00',
    answer: { type: 'person', person: 'Ama Perera', meaning: 'repaid_me' },
    sms: { time: '18:15:00', delay: 30 },
  });
  purchase(t, {
    bank: 'combank',
    at: at('2026-12-22', '15:10:00'),
    name: 'SAMPLE GIFTS',
    descriptor: 'SAMPLE GIFTS KANDY LK',
    amount: '6,750.00',
    smsDelay: 60,
    posts: { date: '2026-12-23', valueDate: '2026-12-22' },
    answer: gifts,
  });
  purchase(t, {
    bank: 'sampath',
    at: at('2026-12-23', '13:20:44'),
    name: 'SAMPLE FOOD DELIVERY',
    terminal: '40000002',
    amount: '1,860.00',
    smsDelay: 14,
    answer: eatingOut,
  });
  salaryCredit(t, '2026-12-24', '08:55:00');
  purchase(t, {
    bank: 'combank',
    at: at('2026-12-27', '17:25:00'),
    name: 'SAMPLE SUPERMARKET',
    descriptor: 'SAMPLE SUPERMARKET NUGEGODA COLK',
    amount: '11,420.60',
    smsDelay: 85,
    posts: { date: '2026-12-28', valueDate: '2026-12-27' },
    answer: groceries,
  });
  combankInterestAndTax(t, '2026-12-31', '210.18');
  sampathInterest(t, { date: '2026-12-31', from: '2026-12-01', to: '2026-12-31', amount: '11.95' });
}

function december(t: Timeline): void {
  decemberEarly(t);
  decemberLate(t);
}

/** January exists only for the gap scenario: ComBank statement rows, no SMS. */
function january(t: Timeline): void {
  purchase(t, {
    bank: 'combank',
    at: at('2027-01-02', '10:00:00'),
    name: 'SAMPLE SUPERMARKET',
    descriptor: 'SAMPLE SUPERMARKET NUGEGODA COLK',
    amount: '8,100.00',
    smsDelay: null,
    posts: { date: '2027-01-03', valueDate: '2027-01-02' },
    answer: groceries,
  });
  rentToKPerera(t, '2027-01-05');
  telcoBill(t, at('2027-01-14', '20:10:00'), '2027-01-16');
  purchase(t, {
    bank: 'combank',
    at: at('2027-01-20', '13:00:00'),
    name: 'SAMPLE CAFE',
    descriptor: 'SAMPLE CAFE COLOMBO 05 LK',
    amount: '760.00',
    smsDelay: null,
    posts: { date: '2027-01-21', valueDate: '2027-01-20' },
    answer: eatingOut,
  });
  salaryCredit(t, '2027-01-25', null);
  combankInterestAndTax(t, '2027-01-31', '198.40');
}

export function twoBankStory(): Timeline {
  const t = new Timeline('two-bank', { combank: minor('92,050.00'), sampath: minor('18,250.00') });
  november(t);
  december(t);
  january(t);
  // The ComBank decline on 24 Nov is "insufficient funds": make the story agree with itself.
  if (t.balanceBefore('combank', '2026-11-25') >= minor('1,250.00')) {
    throw new Error('two-bank story: ComBank balance on 24 Nov must be below the declined Rs 1,250.00');
  }
  return t;
}
