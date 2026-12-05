// The banks and wallets a place can belong to: a port of `INSTITUTIONS` in
// packages/core/src/institutions.ts with each one's support badge (`GET /v1/institutions`).
// `apps/ios/scripts/export-institutions.ts` exports core's list; a test proves this one equals it.

extension SampleData {
  /// Banks in name order, then wallets in name order (as core lists them and the pickers show them).
  public static let institutions: [InstitutionView] = [
    institution("amana", "Amana Bank", "AMANA", .bank, [], nil, .manual),
    institution("boc", "Bank of Ceylon", "BOC", .bank, ["ceylon"], "boc.png", .manual),
    institution("bochina", "Bank of China", "BOCHINA", .bank, ["china"], nil, .manual),
    institution("cargills", "Cargills Bank", "CARGILLS", .bank, [], "cargills.png", .manual),
    institution("citi", "Citibank", "CITI", .bank, ["citigroup"], "citi.png", .manual),
    institution("combank", "Commercial Bank of Ceylon", "COMBANK", .bank, ["commercial", "comb"], "combank.svg", .smsAndStatements),
    institution("deutsche", "Deutsche Bank", "DB", .bank, [], "deutsche.png", .manual),
    institution("dfcc", "DFCC Bank", "DFCC", .bank, [], nil, .manual),
    institution("habib", "Habib Bank", "HBL", .bank, [], nil, .manual),
    institution("hnb", "Hatton National Bank", "HNB", .bank, ["hatton"], "hnb.png", .manual),
    institution("hdfc", "HDFC Bank of Sri Lanka", "HDFC", .bank, ["housing development finance"], "hdfc.svg", .manual),
    institution("hsbc", "HSBC", "HSBC", .bank, ["hongkong", "shanghai"], "hsbc.png", .manual),
    institution("indianbank", "Indian Bank", "IB", .bank, [], nil, .manual),
    institution("iob", "Indian Overseas Bank", "IOB", .bank, [], nil, .manual),
    institution("mcb", "MCB Bank", "MCB", .bank, ["muslim commercial"], "mcb.svg", .manual),
    institution("ndb", "National Development Bank", "NDB", .bank, [], "ndb.png", .manual),
    institution("nsb", "National Savings Bank", "NSB", .bank, [], "nsb.png", .manual),
    institution("ntb", "Nations Trust Bank", "NTB", .bank, ["nations"], "ntb.png", .manual),
    institution("pabc", "Pan Asia Bank", "PABC", .bank, ["pan asia banking corporation"], nil, .manual),
    institution("peoples", "People's Bank", "PEOPLES", .bank, ["people", "peoples"], "peoples.png", .manual),
    institution("psb", "Pradeshiya Sanwardhana Bank", "PSB", .bank, ["regional development bank", "rdb"], "psb.png", .manual),
    institution("publicbank", "Public Bank Berhad", "PBB", .bank, ["public bank"], "publicbank.svg", .manual),
    institution("sampath", "Sampath Bank", "SAMPATH", .bank, [], "sampath.png", .smsAndStatements),
    institution("sdb", "Sanasa Development Bank", "SDB", .bank, ["sanasa"], "sdb.png", .manual),
    institution("seylan", "Seylan Bank", "SEYLAN", .bank, [], "seylan.png", .manual),
    institution("scb", "Standard Chartered", "SCB", .bank, ["stanchart", "standard chartered bank"], "scb.svg", .manual),
    institution("sbi", "State Bank of India", "SBI", .bank, [], "sbi.png", .manual),
    institution("smib", "State Mortgage & Investment Bank", "SMIB", .bank, ["state mortgage and investment bank"], "smib.png", .manual),
    institution("unionb", "Union Bank", "UBC", .bank, ["union bank of colombo"], nil, .manual),
    institution("genie", "Dialog Genie", "GENIE", .wallet, ["dialog"], "genie.png", .manual),
    institution("frimi", "FriMi", "FRIMI", .wallet, ["nations trust"], "frimi.png", .manual),
    institution("paypal", "PayPal", "PAYPAL", .wallet, [], "paypal.png", .manual),
  ]

  private static func institution(
    _ code: String, _ name: String, _ shortCode: String, _ kind: InstitutionKind, _ aliases: [String],
    _ logo: String?, _ support: InstitutionSupport
  ) -> InstitutionView {
    InstitutionView(code: code, name: name, shortCode: shortCode, kind: kind, aliases: aliases, logo: logo, support: support)
  }
}
