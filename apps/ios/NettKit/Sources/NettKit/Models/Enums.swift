// Open string unions: each decodes any string and keeps an unknown one as `.unknown(raw)`
// (`OpenStringEnum`). Cases mirror the TypeScript values in order; Swift names are camelCase.

// MARK: - Domain enums (`packages/core/src/types.ts`)

/// A place's kind (`ACCOUNT_KINDS`).
public enum AccountKind: OpenStringEnum {
  case bank, creditCard, cash, wallet, investment, person, income, expense, equity, clearing
  case unknown(String)

  public static let known: [AccountKind] = [
    .bank, .creditCard, .cash, .wallet, .investment, .person, .income, .expense, .equity, .clearing,
  ]

  public var rawValue: String {
    switch self {
    case .bank: "bank"
    case .creditCard: "credit_card"
    case .cash: "cash"
    case .wallet: "wallet"
    case .investment: "investment"
    case .person: "person"
    case .income: "income"
    case .expense: "expense"
    case .equity: "equity"
    case .clearing: "clearing"
    case .unknown(let raw): raw
    }
  }
}

/// Built-in places (`SYSTEM_ROLES`).
public enum SystemRole: OpenStringEnum {
  case cashWallet, openingBalances, assetSales, inTransit, unassignedPayment, unidentified, fxClearing
  case uncategorised, bankFees, tax, cashUntracked, interest, otherIncome
  case unknown(String)

  public static let known: [SystemRole] = [
    .cashWallet, .openingBalances, .assetSales, .inTransit, .unassignedPayment, .unidentified, .fxClearing,
    .uncategorised, .bankFees, .tax, .cashUntracked, .interest, .otherIncome,
  ]

  public var rawValue: String {
    switch self {
    case .cashWallet: "cash_wallet"
    case .openingBalances: "opening_balances"
    case .assetSales: "asset_sales"
    case .inTransit: "in_transit"
    case .unassignedPayment: "unassigned_payment"
    case .unidentified: "unidentified"
    case .fxClearing: "fx_clearing"
    case .uncategorised: "uncategorised"
    case .bankFees: "bank_fees"
    case .tax: "tax"
    case .cashUntracked: "cash_untracked"
    case .interest: "interest"
    case .otherIncome: "other_income"
    case .unknown(let raw): raw
    }
  }
}

/// A transaction's state (`TXN_STATES`).
public enum TxnState: OpenStringEnum {
  case estimated, confirmed, needsReview, void
  case unknown(String)

  public static let known: [TxnState] = [.estimated, .confirmed, .needsReview, .void]

  public var rawValue: String {
    switch self {
    case .estimated: "estimated"
    case .confirmed: "confirmed"
    case .needsReview: "needs_review"
    case .void: "void"
    case .unknown(let raw): raw
    }
  }
}

/// A transaction's kind (`TXN_KINDS`).
public enum TxnKind: OpenStringEnum {
  case purchase, refund, transfer, atmWithdrawal, cashDeposit, income, interest, fee, tax, sharedBill
  case settlement, cashGap, openingBalance, assetSale, investment, adjustment, other
  case unknown(String)

  public static let known: [TxnKind] = [
    .purchase, .refund, .transfer, .atmWithdrawal, .cashDeposit, .income, .interest, .fee, .tax, .sharedBill,
    .settlement, .cashGap, .openingBalance, .assetSale, .investment, .adjustment, .other,
  ]

  public var rawValue: String {
    switch self {
    case .purchase: "purchase"
    case .refund: "refund"
    case .transfer: "transfer"
    case .atmWithdrawal: "atm_withdrawal"
    case .cashDeposit: "cash_deposit"
    case .income: "income"
    case .interest: "interest"
    case .fee: "fee"
    case .tax: "tax"
    case .sharedBill: "shared_bill"
    case .settlement: "settlement"
    case .cashGap: "cash_gap"
    case .openingBalance: "opening_balance"
    case .assetSale: "asset_sale"
    case .investment: "investment"
    case .adjustment: "adjustment"
    case .other: "other"
    case .unknown(let raw): raw
    }
  }
}

/// Where a transaction came from (`TXN_SOURCES`).
public enum TxnSource: OpenStringEnum {
  case sms, statement, manual, agent, photo, system
  case unknown(String)

  public static let known: [TxnSource] = [.sms, .statement, .manual, .agent, .photo, .system]

  public var rawValue: String {
    switch self {
    case .sms: "sms"
    case .statement: "statement"
    case .manual: "manual"
    case .agent: "agent"
    case .photo: "photo"
    case .system: "system"
    case .unknown(let raw): raw
    }
  }
}

/// A ledger line's clearing state (`CLEAR_STATES`).
public enum ClearState: OpenStringEnum {
  case pending, cleared, opening
  case unknown(String)

  public static let known: [ClearState] = [.pending, .cleared, .opening]

  public var rawValue: String {
    switch self {
    case .pending: "pending"
    case .cleared: "cleared"
    case .opening: "opening"
    case .unknown(let raw): raw
    }
  }
}

/// What a question asks (`QUESTION_KINDS`).
public enum QuestionKind: OpenStringEnum {
  case categorize, transferOrSpend, cancelAmbiguous, feePattern, neverPosted, routeAccount, amountMismatch
  case cashCount, savingsTransfer, personOverpaid
  case unknown(String)

  public static let known: [QuestionKind] = [
    .categorize, .transferOrSpend, .cancelAmbiguous, .feePattern, .neverPosted, .routeAccount,
    .amountMismatch, .cashCount, .savingsTransfer, .personOverpaid,
  ]

  public var rawValue: String {
    switch self {
    case .categorize: "categorize"
    case .transferOrSpend: "transfer_or_spend"
    case .cancelAmbiguous: "cancel_ambiguous"
    case .feePattern: "fee_pattern"
    case .neverPosted: "never_posted"
    case .routeAccount: "route_account"
    case .amountMismatch: "amount_mismatch"
    case .cashCount: "cash_count"
    case .savingsTransfer: "savings_transfer"
    case .personOverpaid: "person_overpaid"
    case .unknown(let raw): raw
    }
  }
}

/// Who acted, in the audit log (`ACTOR_TYPES`).
public enum ActorType: OpenStringEnum {
  case web, device, agentToken, oauth, system
  case unknown(String)

  public static let known: [ActorType] = [.web, .device, .agentToken, .oauth, .system]

  public var rawValue: String {
    switch self {
    case .web: "web"
    case .device: "device"
    case .agentToken: "agent_token"
    case .oauth: "oauth"
    case .system: "system"
    case .unknown(let raw): raw
    }
  }
}

/// What an agent token or OAuth grant may do.
public enum TokenScope: OpenStringEnum {
  case read, readWrite
  case unknown(String)

  public static let known: [TokenScope] = [.read, .readWrite]

  public var rawValue: String {
    switch self {
    case .read: "read"
    case .readWrite: "read_write"
    case .unknown(let raw): raw
    }
  }
}

// MARK: - Unions inlined in `packages/server/src/contracts.ts` and the app-only shapes (§4.3)

/// `EvidenceView.role`.
public enum EvidenceRole: OpenStringEnum {
  case sms, statementRow, receipt, manual, agent
  case unknown(String)

  public static let known: [EvidenceRole] = [.sms, .statementRow, .receipt, .manual, .agent]

  public var rawValue: String {
    switch self {
    case .sms: "sms"
    case .statementRow: "statement_row"
    case .receipt: "receipt"
    case .manual: "manual"
    case .agent: "agent"
    case .unknown(let raw): raw
    }
  }
}

/// `TransactionDetail.links[].kind`.
public enum TransactionLinkKind: OpenStringEnum {
  case refundOf, feeOf, settles, duplicateOf
  case unknown(String)

  public static let known: [TransactionLinkKind] = [.refundOf, .feeOf, .settles, .duplicateOf]

  public var rawValue: String {
    switch self {
    case .refundOf: "refund_of"
    case .feeOf: "fee_of"
    case .settles: "settles"
    case .duplicateOf: "duplicate_of"
    case .unknown(let raw): raw
    }
  }
}

/// `TransactionDetail.links[].direction`.
public enum TransactionLinkDirection: OpenStringEnum {
  case from, to
  case unknown(String)

  public static let known: [TransactionLinkDirection] = [.from, .to]

  public var rawValue: String {
    switch self {
    case .from: "from"
    case .to: "to"
    case .unknown(let raw): raw
    }
  }
}

/// `TransactionDetail.events[].kind`.
public enum TransactionEventKind: OpenStringEnum {
  case declined, cancelled
  case unknown(String)

  public static let known: [TransactionEventKind] = [.declined, .cancelled]

  public var rawValue: String {
    switch self {
    case .declined: "declined"
    case .cancelled: "cancelled"
    case .unknown(let raw): raw
    }
  }
}

/// `ImportResult.status`.
public enum ImportStatus: OpenStringEnum {
  case reconciled, held, failed, duplicateFile
  case unknown(String)

  public static let known: [ImportStatus] = [.reconciled, .held, .failed, .duplicateFile]

  public var rawValue: String {
    switch self {
    case .reconciled: "reconciled"
    case .held: "held"
    case .failed: "failed"
    case .duplicateFile: "duplicate_file"
    case .unknown(let raw): raw
    }
  }
}

/// `RuleView.matchField`.
public enum RuleMatchField: OpenStringEnum {
  case description, merchant
  case unknown(String)

  public static let known: [RuleMatchField] = [.description, .merchant]

  public var rawValue: String {
    switch self {
    case .description: "description"
    case .merchant: "merchant"
    case .unknown(let raw): raw
    }
  }
}

/// `RuleView.matchOp`.
public enum RuleMatchOp: OpenStringEnum {
  case contains, startsWith, equals
  case unknown(String)

  public static let known: [RuleMatchOp] = [.contains, .startsWith, .equals]

  public var rawValue: String {
    switch self {
    case .contains: "contains"
    case .startsWith: "starts_with"
    case .equals: "equals"
    case .unknown(let raw): raw
    }
  }
}

/// `RuleView.direction`.
public enum RuleDirection: OpenStringEnum {
  case debit, credit, `any`
  case unknown(String)

  public static let known: [RuleDirection] = [.debit, .credit, .`any`]

  public var rawValue: String {
    switch self {
    case .debit: "debit"
    case .credit: "credit"
    case .`any`: "any"
    case .unknown(let raw): raw
    }
  }
}

/// `RuleView.createdVia`.
public enum RuleOrigin: OpenStringEnum {
  case answer, manual, agent, seed
  case unknown(String)

  public static let known: [RuleOrigin] = [.answer, .manual, .agent, .seed]

  public var rawValue: String {
    switch self {
    case .answer: "answer"
    case .manual: "manual"
    case .agent: "agent"
    case .seed: "seed"
    case .unknown(let raw): raw
    }
  }
}

/// `PlanView.savings.mode` and the `savings` plan section.
public enum SavingsMode: OpenStringEnum {
  case none, fixed, percent
  case unknown(String)

  public static let known: [SavingsMode] = [.none, .fixed, .percent]

  public var rawValue: String {
    switch self {
    case .none: "none"
    case .fixed: "fixed"
    case .percent: "percent"
    case .unknown(let raw): raw
    }
  }
}

/// `SafeToSpend.cycle.savings.status`.
public enum SavingsStatus: OpenStringEnum {
  case none, proposed, confirmed, skipped
  case unknown(String)

  public static let known: [SavingsStatus] = [.none, .proposed, .confirmed, .skipped]

  public var rawValue: String {
    switch self {
    case .none: "none"
    case .proposed: "proposed"
    case .confirmed: "confirmed"
    case .skipped: "skipped"
    case .unknown(let raw): raw
    }
  }
}

/// `HoldingView.kind` / `HoldingInput.kind`.
public enum HoldingKind: OpenStringEnum {
  case mmf, fixedDeposit, manualAsset
  case unknown(String)

  public static let known: [HoldingKind] = [.mmf, .fixedDeposit, .manualAsset]

  public var rawValue: String {
    switch self {
    case .mmf: "mmf"
    case .fixedDeposit: "fixed_deposit"
    case .manualAsset: "manual_asset"
    case .unknown(let raw): raw
    }
  }
}

/// `PlanView.projects[].status` (a plain string there) and the `project` plan section.
public enum ProjectStatus: OpenStringEnum {
  case active, done, archived
  case unknown(String)

  public static let known: [ProjectStatus] = [.active, .done, .archived]

  public var rawValue: String {
    switch self {
    case .active: "active"
    case .done: "done"
    case .archived: "archived"
    case .unknown(let raw): raw
    }
  }
}

/// `InstitutionView.kind`. `card` (a card network: Visa, Mastercard, American Express, UnionPay)
/// is catalog-only (D-130): a credit card names its bank, because SMS and statement routing key on
/// the bank's code, so no picker offers a card network. Pickers filter by kind, so card rows stay
/// out of the bank and wallet lists, as they do in builds that read `card` as `unknown`.
public enum InstitutionKind: OpenStringEnum {
  case bank, wallet, card
  case unknown(String)

  public static let known: [InstitutionKind] = [.bank, .wallet, .card]

  public var rawValue: String {
    switch self {
    case .bank: "bank"
    case .wallet: "wallet"
    case .card: "card"
    case .unknown(let raw): raw
    }
  }
}

/// `InstitutionView.support`: what nett can read for an institution.
public enum InstitutionSupport: OpenStringEnum {
  case smsAndStatements, statements, manual
  case unknown(String)

  public static let known: [InstitutionSupport] = [.smsAndStatements, .statements, .manual]

  public var rawValue: String {
    switch self {
    case .smsAndStatements: "sms_and_statements"
    case .statements: "statements"
    case .manual: "manual"
    case .unknown(let raw): raw
    }
  }
}

/// `AuditEntryView.outcome`.
public enum AuditOutcome: OpenStringEnum {
  case ok, denied, error
  case unknown(String)

  public static let known: [AuditOutcome] = [.ok, .denied, .error]

  public var rawValue: String {
    switch self {
    case .ok: "ok"
    case .denied: "denied"
    case .error: "error"
    case .unknown(let raw): raw
    }
  }
}

// MARK: - Closed unions: values only the app sends (inputs), so there is nothing unknown to keep

/// How an account is named in SMS and statements (`CreateAccountInput.aliases[].kind`).
public enum AliasKind: String, Codable, Hashable, Sendable, CaseIterable {
  case cardLast4 = "card_last4"
  case accountNumber = "account_number"
  case accountSuffix = "account_suffix"
  case payeePattern = "payee_pattern"
}

/// `AddTransactionInput.direction`: money out of or into a place.
public enum MoneyDirection: String, Codable, Hashable, Sendable, CaseIterable {
  case out
  case `in`
}

/// `SettlePersonInput.direction`.
public enum SettleDirection: String, Codable, Hashable, Sendable, CaseIterable {
  case theyPaidMe = "they_paid_me"
  case iPaidThem = "i_paid_them"
}

/// `SpendingQuery.groupBy`.
public enum SpendingGroupBy: String, Codable, Hashable, Sendable, CaseIterable {
  case category
  case merchant
  case project
  case day
}

/// `GoalInput.targetMode`.
public enum GoalTargetMode: String, Codable, Hashable, Sendable, CaseIterable {
  case fixed
  case perUnit = "per_unit"
}

/// The `holding_price` plan section's `source`.
public enum PriceSource: String, Codable, Hashable, Sendable, CaseIterable {
  case manual
  case agent
  case fetched
}

/// The `savings_decision` plan section's `decision`.
public enum SavingsDecision: String, Codable, Hashable, Sendable, CaseIterable {
  case confirm
  case skip
}

/// `PushTokenInput.environment`: the APNs environment the token belongs to.
public enum PushEnvironment: String, Codable, Hashable, Sendable, CaseIterable {
  case development
  case production
}
