import Foundation
import Testing
@testable import NettKit

@Suite("Accounts: add, alias and edit forms (web account-input refusals, server alias rules)")
struct AccountFormsTests {
  private func typed(_ text: String, _ currency: String = "LKR") -> AmountInput {
    var input = AmountInput(currency: currency)
    let pasted = input.paste(text)
    #expect(pasted)
    return input
  }

  private func problem<T>(_ result: Result<T, PlacesProblem>) -> String? {
    if case .failure(let problem) = result { return problem.message }
    return nil
  }

  // MARK: Add account

  @Test("refuses in the web's order and words")
  func addRefusals() {
    var form = AddAccountForm()
    #expect(problem(form.validate()) == "Give the account a name.")
    form.name = "   "
    #expect(problem(form.validate()) == "Give the account a name.")
    form.name = "Everyday"
    #expect(problem(form.validate()) == "Choose the bank.")
    form.bankCode = "combank"
    #expect(problem(form.validate()) == "Add the card ending or the account number, so SMS and statements can be matched to it.")
    form.cardLast4 = "12a4"
    #expect(problem(form.validate()) == "Card ending is the last 4 digits on the card.")
    form.cardLast4 = "123"
    #expect(problem(form.validate()) == "Card ending is the last 4 digits on the card.")
    form.cardLast4 = ""
    form.accountNumber = "12345"
    #expect(problem(form.validate()) == "Account number is 6 to 20 digits.")
    form.accountNumber = String(repeating: "1", count: 21)
    #expect(problem(form.validate()) == "Account number is 6 to 20 digits.")
    form.name = String(repeating: "n", count: 61)
    form.accountNumber = "800000000001"
    #expect(problem(form.validate()) == "Keep the name to 60 characters or fewer.")
    var wallet = AddAccountForm(kind: .wallet)
    wallet.name = "PayPal"
    #expect(problem(wallet.validate()) == "Choose the wallet.")
  }

  @Test("a bank account sends rupees, the bank, both numbers as aliases and a masked number")
  func addBank() {
    var form = AddAccountForm()
    form.name = " Everyday "
    form.bankCode = "combank"
    form.cardLast4 = " 4821 "
    form.accountNumber = "8000-0000 0001"
    form.setStartingBalance(typed("12,500.50"))
    #expect(
      form.validate()
        == .success(
          CreateAccountInput(
            kind: .bank, name: "Everyday", currency: "LKR", bankCode: "combank", numberMasked: "••0001",
            aliases: [
              AccountAliasInput(kind: .cardLast4, value: "4821"),
              AccountAliasInput(kind: .accountNumber, value: "800000000001"),
              AccountAliasInput(kind: .accountSuffix, value: "0001"),
            ],
            startingBalanceMinor: 1_250_050)))
    #expect(form.primaryLabel == "Add Everyday")
  }

  @Test("a card's starting balance is what is owed: typed positive, sent negative; zero is no balance")
  func addCard() {
    var form = AddAccountForm(kind: .creditCard)
    form.name = "Credit card"
    form.bankCode = "sampath"
    form.cardLast4 = "1234"
    form.setStartingBalance(typed("45,678"))
    guard case .success(let input) = form.validate() else {
      Issue.record("expected success")
      return
    }
    #expect(input.kind == .creditCard)
    #expect(input.startingBalanceMinor == -4_567_800)
    #expect(input.numberMasked == "••1234")
    #expect(input.aliases == [AccountAliasInput(kind: .cardLast4, value: "1234")])
    form.setStartingBalance(typed("0"))
    guard case .success(let zero) = form.validate() else {
      Issue.record("expected success")
      return
    }
    #expect(zero.startingBalanceMinor == nil)
  }

  @Test("a wallet sends its currency and provider, no numbers")
  func addWallet() {
    var form = AddAccountForm(kind: .wallet)
    form.name = "PayPal"
    form.bankCode = "paypal"
    form.setWalletCurrency("USD")
    form.setStartingBalance(typed("$12.50", "USD"))
    form.cardLast4 = "9999"
    #expect(
      form.validate()
        == .success(
          CreateAccountInput(
            kind: .wallet, name: "PayPal", currency: "USD", bankCode: "paypal", startingBalanceMinor: 1_250)))
  }

  @Test("switching to a wallet forgets the bank; bank and card keep it; a new currency clears the balance")
  func kindChanges() {
    var form = AddAccountForm()
    form.bankCode = "combank"
    form.setStartingBalance(typed("100"))
    form.setKind(.creditCard)
    #expect(form.bankCode == "combank")
    #expect(form.startingBalance.minor == 10_000)
    form.setKind(.wallet)
    #expect(form.bankCode == nil)
    #expect(form.currency == "LKR")
    #expect(form.startingBalance.minor == 10_000)
    form.setWalletCurrency("USD")
    #expect(form.startingBalance.isEmpty && form.startingBalance.currency == "USD")
    form.setWalletCurrency("EUR")
    #expect(form.currency == "USD")
    form.setStartingBalance(typed("5"))
    #expect(form.startingBalance.isEmpty, "a rupee amount is refused for a dollar wallet")
    form.setKind(.bank)
    #expect(form.currency == "LKR" && form.startingBalance.currency == "LKR")
    #expect(form.primaryLabel == "Add account")
  }

  @Test("the kind's words follow the web")
  func kindWords() {
    #expect(AddAccountForm.Kind.allCases.map(\.label) == ["Bank account", "Credit card", "Wallet"])
    #expect(AddAccountForm.Kind.bank.namePlaceholder == "Everyday account")
    #expect(AddAccountForm.Kind.creditCard.balanceTitle == "Owed today")
    #expect(AddAccountForm.Kind.wallet.balanceHint == "Optional. What the wallet holds today.")
    #expect(AddAccountForm.Kind.wallet.institutionKind == .wallet)
    #expect(AddAccountForm.Kind.creditCard.institutionKind == .bank)
  }

  // MARK: Aliases

  @Test("which aliases a place may carry (server ALLOWED)")
  func aliasKinds() {
    #expect(AliasForm.kinds(for: .bank) == [.cardLast4, .accountSuffix, .accountNumber, .payeePattern])
    #expect(AliasForm.kinds(for: .creditCard).count == 4)
    #expect(AliasForm.kinds(for: .wallet) == [.payeePattern])
    #expect(AliasForm.kinds(for: .person) == [.payeePattern])
    #expect(AliasForm.kinds(for: .cash).isEmpty)
  }

  @Test("aliases normalise like the server, and refuse in its words")
  func aliasValidation() {
    #expect(AliasForm(kind: .cardLast4, value: "•••• 1234").validate() == .success(AccountAliasInput(kind: .cardLast4, value: "1234")))
    #expect(problem(AliasForm(kind: .cardLast4, value: "123").validate()) == "A card alias is the last 4 digits of the card, e.g. 1234")
    #expect(AliasForm(kind: .accountSuffix, value: "AC **0001").validate() == .success(AccountAliasInput(kind: .accountSuffix, value: "0001")))
    #expect(problem(AliasForm(kind: .accountSuffix, value: "12").validate()) == "An account suffix is the 3-6 digits the SMS shows, e.g. 0001")
    #expect(AliasForm(kind: .accountNumber, value: "8000-0000 01ab").validate() == .success(AccountAliasInput(kind: .accountNumber, value: "8000000001AB")))
    #expect(problem(AliasForm(kind: .accountNumber, value: "12/345").validate()) == "An account number is 6-20 letters or digits")
    #expect(AliasForm(kind: .payeePattern, value: "  k   perera ").validate() == .success(AccountAliasInput(kind: .payeePattern, value: "K PERERA")))
    #expect(problem(AliasForm(kind: .payeePattern, value: " k ").validate()) == "A payee pattern is 2-80 characters of the statement description")
  }

  @Test("an alias is described without its full number")
  func aliasDescriptions() {
    #expect(AliasForm.describe(AccountAliasInput(kind: .cardLast4, value: "1234")) == "card ending 1234")
    #expect(AliasForm.describe(AccountAliasInput(kind: .accountSuffix, value: "0001")) == "account ending 0001")
    #expect(AliasForm.describe(AccountAliasInput(kind: .accountNumber, value: "800000000001")) == "account number ending 0001")
    #expect(AliasForm.describe(AccountAliasInput(kind: .payeePattern, value: "K PERERA")) == #"payee "K PERERA""#)
    #expect(AliasForm(kind: .cardLast4, value: "1234").primaryLabel == "Add card ending 1234")
    #expect(AliasForm(kind: .cardLast4, value: "12").primaryLabel == "Add alias")
    #expect(AliasForm.label(.payeePattern) == "Bank description contains")
  }

  // MARK: Edit

  private func account(_ kind: AccountKind, number: String? = "••0001", bank: String? = "combank") -> AccountSummary {
    AccountSummary(
      id: "a", kind: kind, name: "Everyday", currency: "LKR", bankCode: bank, numberMasked: number, isSpendable: true,
      balances: [])
  }

  @Test("an edit sends only what changed, and nothing when nothing changed")
  func editChanges() {
    var form = AccountEditForm(account: account(.bank))
    #expect(form.validate() == .success(nil))
    form.name = " Salary account "
    form.isSpendable = false
    form.bankCode = "sampath"
    #expect(
      form.validate() == .success(UpdateAccountInput(name: "Salary account", isSpendable: false, bankCode: "sampath")))
    form.numberMasked = "••0002"
    #expect(
      form.validate()
        == .success(UpdateAccountInput(name: "Salary account", isSpendable: false, numberMasked: "••0002", bankCode: "sampath")))
  }

  @Test("an edit refuses an empty name, removing the number, or dropping the bank")
  func editRefusals() {
    var form = AccountEditForm(account: account(.bank))
    form.name = " "
    #expect(problem(form.validate()) == "Give the account a name.")
    form.name = "Everyday"
    form.numberMasked = ""
    #expect(problem(form.validate()) == "The number can be changed but not removed.")
    form.numberMasked = "••0001"
    form.bankCode = nil
    #expect(problem(form.validate()) == "Choose the bank or wallet.")
    form.bankCode = "combank"
    form.numberMasked = String(repeating: "1", count: 41)
    #expect(problem(form.validate()) == "Keep the number to 40 characters or fewer.")
  }

  @Test("cards can't be spendable; cash has no bank or number")
  func editKinds() {
    var card = AccountEditForm(account: account(.creditCard))
    #expect(!card.canBeSpendable)
    card.isSpendable = false
    #expect(card.validate() == .success(nil), "a card's spendable flag is never sent")
    let cash = AccountEditForm(account: account(.cash, number: nil, bank: nil))
    #expect(cash.canBeSpendable && cash.institutionKind == nil && !cash.hasNumber)
    #expect(AccountEditForm(account: account(.wallet, number: nil, bank: "genie")).institutionKind == .wallet)
  }

  @Test("payee patterns are upper case with single spaces")
  func payeePatterns() {
    #expect(PayeePattern.normalize("  sample \t employer\n ltd ") == "SAMPLE EMPLOYER LTD")
    #expect(PayeePattern.normalize("") == "")
  }
}
