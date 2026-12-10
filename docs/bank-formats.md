# Sri Lankan bank formats: SMS alerts and statement exports (synthetic fixtures)

All values below are synthetic. Formats, spacing, casing, punctuation and line breaks are copied from real samples; names, numbers, amounts and merchants are invented. Build parsers and tests from these. Every bank is a plug-in parser with its own fixture set.

## Bank A: Commercial Bank of Ceylon (sender ID `COMBANK`)

### SMS templates
1. Card purchase authorised (LKR or foreign currency; currency shown is the original, no LKR equivalent for foreign):
   `Dear Cardholder, Purchase at SAMPLE CAFE COLOMBO 05 LK for LKR 850.00 on 17/11/26 02:34 PM has been authorised on your debit card ending #1234.`
   `Dear Cardholder, Purchase at EXAMPLEHOST.COM* AB12CD +100****0000 US for USD 3.50 on 16/11/26 06:12 AM has been authorised on your debit card ending #1234.`
   - Merchant descriptor is free text; city and country are glued on, sometimes without a space (`STRCOLOMBO 01 LK`, `NUGEGODA COLK`). Country code is the last token (LK, US, GB, LU, SG).
   - Date is DD/MM/YY with 12-hour time. The SMS can arrive up to about 2 hours after the transaction time.
2. Card declined:
   `Dear Cardholder, your card was declined due to insufficient funds. The attempted transaction amount was LKR 1,250.00 at SAMPLE FOOD DELIVERY 852 LK on 28/11/26 12:43 PM. Please check your balance and try again.`
   - No money moved. Keep as an event (it often precedes a retry on another account).
3. Transaction cancelled (no amount, no date):
   `YOUR TRANSACTION AT SAMPLE FOOD DELIVERY ON YOUR CARD ENDING WITH 1234 HAS BEEN CANCELLED.`
   - Void the most recent open authorisation on that card whose merchant starts with the given name; if none or ambiguous, raise a question.
4. ATM withdrawal (with or without receipt link):
   `Withdrawal at OTHERBANK OLD ROAD R LK for LKR 5,000.00 on 22/11/26 05:03 PM from card ending #1234.`
   `Withdrawal at CITY OFFICE-1 BR COLOMBO COLK for LKR 5,000.00 on 30/11/26 04:44 PM from card ending #1234. Click link to view the Digital Receipt for Withdrawal performed at ComBank ATMs https://vas.combank.net/rec/XXXXXXXXXXXXXXXX`
   - Fee is NOT in the SMS; the statement posts it as a separate line.
5. Account credit (no date, 24-hour time, full account number, no sender):
   `Credit for Rs. 5,000.00 to 8000000001 at 20:57 at DIGITAL BANKING DIVISION`
   - Use the SMS receive time for the date.
6. OTPs (must be dropped on the phone and on the server, never stored):
   `Please use the following OTP: 000000 to complete your Interactive Statement login. DO NOT share this code with anyone.`
   `Dear Cardholder, please verify the merchant name and transaction amount before entering the One Time Password (OTP). Keep your OTP confidential and do not share it with anyone. Your OTP at Merchant 'SAMPLE TELCO PLC' for LKR 4,000.00 is 000000`
- Not seen in samples: outgoing transfers, fees, interest, tax. These arrive only via the statement.
- The parser reads an alert whole: every number in its place, and only ComBank's own trailing text after it. Anything else from this sender is held and asked, or kept unread, with its digits masked (D-140).

### Statement export (CSV)
```
Account Number,Currency,Opening Balance,Deposits, Withdrawals,Closing Balance

"8000000001","LKR","12,000.00","80,000.00","50,000.00","42,000.00"


"Transaction Date","Effective Date","Description","Payments","Receipts","Balance"
"03 Aug 2026","03 Aug 2026","PURCHASE   SAMPLE FOOD APP","1,000.00","0.00","11,000.00"
"03 Aug 2026","30 Jul 2026","PURCHASE   SAMPLE SUPERMARKET","500.00","0.00","10,500.00"
```
- One file per month. Opening + receipts - payments must equal each running balance and the closing balance (verified on real exports, to the cent).
- Card purchases post 0-5 days after the SMS; Effective Date can be earlier than Transaction Date.
- Foreign-currency purchases post in LKR (observed effective rate about 346 LKR/USD including card markup); replace the SMS estimate with the statement amount.
- Other descriptions seen: `WITHDRAWAL <ATM location>`, `IB CEFT CHGS <payee>` (25.00 transfer fee, its own line), `INTEREST`, `ADVANCE INCOME TAX`, `ADV.INCOME TX CREDIT`, `DEBIT INTEREST ADJ`, `PUR REV <merchant>`, `RETURN SAV <merchant>` (refunds), `DEPOSIT-<branch> CRM1 BR` (cash deposit machine), bare payee names or numeric references for incoming/outgoing transfers, `PAYPAL *<MERCHANT>` (PayPal-funded purchases).

## Bank B: Sampath Bank (sender ID `SAMPATHTXN`)

### SMS templates (debits only were observed; all end with the same footer)
```
LKR 500.00 debited from AC **0001 via POS at SAMPLE CAFE 40000001
26/11/2026 14:14:01
To Inq Call 0112303050
Get protected -Do not Share OTP
```
- Variants: `via POS at <merchant> <8-digit terminal id>`, `for eCom <merchant> <ref>` (ref may be `99999999`), `via ATM at <location>` (no terminal id; amount INCLUDES the ATM fee, e.g. 5,030.00 for a 5,000 withdrawal), `for Funds...` (outgoing transfer, sample illegible; treat as transfer out).
- Date DD/MM/YYYY with 24-hour seconds. Merchant names are truncated (`SAMPLE STORE - NUGEGOD`).
- On a real 6-day overlap, 19 of 19 debits on the statement had an SMS, same day.
- The parser reads an alert whole: every number in its place, and only the inquiry line and the footer after the time. Anything else from this sender is held and asked, or kept unread, with its digits masked (D-139).

### Statement export (XLSX, single sheet)
```
Sampath Vishwa Internet Banking - Account Statement
Name:             <holder name>
Address:          <address>
Account Number:   100000000001
Statement Period: 01-08-2026 to 30-11-2026
Generated Date:   02-12-2026 15:35:35
Currency:         LKR
Tran Date | Particulars | DR/CR | Amount | Balance
02-11-2026 | Fee:Service Charge01-10-2026 TO 31-10-2026 | D | -50.00 | 150.00
02-11-2026 | <transfer note> | C | 100,000.00 | 100,150.00
12-11-2026 | eCom PAYPAL                    12345678 | D | -300.00 | 99,850.00
12-11-2026 | eCom/REV PAYPAL                12345678 | C | 300.00 | 100,150.00
```
- Can span several months. Amounts are signed strings with thousands commas; balances can carry a leading space. No opening balance row: derive it from the first row (balance - signed amount).
- Fees folded into amounts (ATM 5,030.00) and separate fee lines (`Fee:Service Charge...`, `Fee: SMS_Alerts_<yyyymm>_<phone>`, `SET_QUA_CHRG_<yyyymm>_<n>`, `FEE:VISHWA_ANNUAL_FEE_<yyyy>...`), interest `1xxxxxxx0001:Int.Pd:<from> to <to>`, reversals `eCom/REV <merchant>` and `REV <mmdd> PP <merchant>`.

## Cross-account behaviour to support
- A purchase declined on one bank's card is often retried on the other bank's card minutes later (same merchant, same amount). Link them; only the successful one is money.
- Wallets like PayPal appear as the merchant prefix (`PAYPAL *X`, `PP*1234CODE`) with small auth-and-reverse pairs (verification charges).

## iOS capture (Shortcut)
- An iPhone app cannot read SMS. Capture is a personal automation: trigger "When I receive a message" with Run Immediately (no confirmation). The trigger can only filter on message text (and contacts as senders), so the shortcut must:
  1. check the sender against the user's configured bank sender IDs (e.g. `COMBANK`, `SAMPATHTXN`) and stop otherwise,
  2. stop if the text contains "OTP" or "One Time Password",
  3. POST `{text, sender, received_at}` to the ingest endpoint with the device's write-only token.
- Personal messages must never leave the phone. A reference consumer app was observed forwarding every message containing the letter "a" with no sender filter; do not copy that.
