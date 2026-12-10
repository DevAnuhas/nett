// The banks and wallets a place can belong to: a port of `INSTITUTIONS` in
// packages/core/src/institutions.ts (`GET /v1/institutions`). No support level: the server still
// sends one for installed builds, but every provider gets every feature and the app reads none
// (owner, 9 Dec 2026), so the mock sends none, as the server will once it drops the field.
// `apps/ios/scripts/export-institutions.ts` exports core's list; a test proves this one equals it.

extension SampleData {
  /// Banks in name order, then wallets in name order, then card networks (catalog-only: no picker
  /// offers them, D-130), as core lists them.
  public static let institutions: [InstitutionView] = [
    institution("amana", "Amana Bank", "AMANA", .bank, [], nil),
    institution("boc", "Bank of Ceylon", "BOC", .bank, ["ceylon"], "boc.png"),
    institution("bochina", "Bank of China", "BOCHINA", .bank, ["china"], "bochina.png"),
    institution("cargills", "Cargills Bank", "CARGILLS", .bank, [], "cargills.png"),
    institution("citi", "Citibank", "CITI", .bank, ["citigroup"], "citi.png"),
    institution("combank", "Commercial Bank of Ceylon", "COMBANK", .bank, ["commercial", "comb"], "combank.png"),
    institution("deutsche", "Deutsche Bank", "DB", .bank, [], "deutsche.png"),
    institution("dfcc", "DFCC Bank", "DFCC", .bank, [], nil),
    institution("habib", "Habib Bank", "HBL", .bank, [], "habib.png"),
    institution("hnb", "Hatton National Bank", "HNB", .bank, ["hatton"], "hnb.png"),
    institution("hdfc", "HDFC Bank of Sri Lanka", "HDFC", .bank, ["housing development finance"], nil),
    institution("hsbc", "HSBC", "HSBC", .bank, ["hongkong", "shanghai"], "hsbc.png"),
    institution("indianbank", "Indian Bank", "IB", .bank, [], "indianbank.png"),
    institution("iob", "Indian Overseas Bank", "IOB", .bank, [], nil),
    institution("mcb", "MCB Bank", "MCB", .bank, ["muslim commercial"], "mcb.png"),
    institution("ndb", "National Development Bank", "NDB", .bank, [], "ndb.png"),
    institution("nsb", "National Savings Bank", "NSB", .bank, [], "nsb.png"),
    institution("ntb", "Nations Trust Bank", "NTB", .bank, ["nations"], "ntb.png"),
    institution("pabc", "Pan Asia Bank", "PABC", .bank, ["pan asia banking corporation"], nil),
    institution("peoples", "People's Bank", "PEOPLES", .bank, ["people", "peoples"], "peoples.png"),
    institution("psb", "Pradeshiya Sanwardhana Bank", "PSB", .bank, ["regional development bank", "rdb"], nil),
    institution("publicbank", "Public Bank Berhad", "PBB", .bank, ["public bank"], "publicbank.svg"),
    institution("sampath", "Sampath Bank", "SAMPATH", .bank, [], "sampath.png"),
    institution("sdb", "Sanasa Development Bank", "SDB", .bank, ["sanasa"], nil),
    institution("seylan", "Seylan Bank", "SEYLAN", .bank, [], "seylan.png"),
    institution("scb", "Standard Chartered", "SCB", .bank, ["stanchart", "standard chartered bank"], "scb.svg"),
    institution("sbi", "State Bank of India", "SBI", .bank, [], nil),
    institution("smib", "State Mortgage & Investment Bank", "SMIB", .bank, ["state mortgage and investment bank"], nil),
    institution("unionb", "Union Bank", "UBC", .bank, ["union bank of colombo"], nil),
    institution("genie", "Dialog Pay", "GENIE", .wallet, ["dialog", "genie"], "genie.png"),
    institution("frimi", "FriMi", "FRIMI", .wallet, ["nations trust"], "frimi.png"),
    institution("paypal", "PayPal", "PAYPAL", .wallet, [], "paypal.png"),
    institution("amex", "American Express", "AMEX", .card, ["amex"], "amex.png"),
    institution("mastercard", "Mastercard", "MASTERCARD", .card, ["master card"], "mastercard.png"),
    institution("unionpay", "UnionPay", "UNIONPAY", .card, ["union pay", "china unionpay", "cup"], nil),
    institution("visa", "Visa", "VISA", .card, [], "visa.png"),
  ]

  private static func institution(
    _ code: String, _ name: String, _ shortCode: String, _ kind: InstitutionKind, _ aliases: [String],
    _ logo: String?
  ) -> InstitutionView {
    InstitutionView(code: code, name: name, shortCode: shortCode, kind: kind, aliases: aliases, logo: logo)
  }
}
