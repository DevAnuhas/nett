import NettKit
import SwiftUI

/// A freshness chip (D-040): the "Verified to" style for every kind of date; amber with a clock
/// when stale (old, not wrong), never red. Outlined, not filled (no tinted surfaces).
struct FreshnessChipView: View {
  let chip: FreshnessChip

  var body: some View {
    StatusTag(chip.label, systemImage: symbol, foreground: colour, surface: .outlined)
  }

  private var symbol: String? {
    switch chip.kind {
    case .verified: "equal.circle"
    case .estimated: "clock.badge.questionmark"
    case .unverified: "circle.dashed"
    case .stale: "clock"
    case .neutral: nil
    }
  }

  private var colour: Color {
    switch chip.kind {
    case .verified: Color.palette.accent
    case .stale: Color.palette.warning
    case .estimated, .unverified, .neutral: Color.palette.textMuted
    }
  }
}

/// A group of places (Everyday, Savings & investments) as Home and Accounts show it: its rows under
/// a header with the group's total. When the total leaves places out (their balance is unknown),
/// the header says how many under the total, instead of a footnote (owner, 9 Dec 2026).
struct HomeAccountGroupSection: View {
  let group: HomeAccountGroup

  var body: some View {
    Section {
      ForEach(group.rows) { HomeAccountListRow(row: $0) }
    } header: {
      NameAmountRow {
        Text(group.title)
      } amount: {
        ForEach(group.totals, id: \.currency) { total in
          MoneyText(money: total)
            .textCase(nil)
            .accessibilityLabel("Total \(total.spokenDescription)")
        }
        if let notCounted = group.notCountedText {
          Text(notCounted)
            .font(.caption)
            .foregroundStyle(Color.palette.textMuted)
            .textCase(nil)
        }
      }
    }
  }
}

/// One place in Home's or Accounts' list: the row opens the place. A place no statement anchors
/// also carries a small "Import a statement" under its name (proposed, 9 Dec 2026), a button of its
/// own (borderless, so a tap on it never opens the place) that opens the importer, as the separate
/// "Import a statement to see the balance" row did.
struct HomeAccountListRow: View {
  let row: HomeAccountRow
  @Environment(Router.self) private var router
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      Button {
        router.open(.account(id: row.id))
      } label: {
        HomeAccountRowView(row: row)
      }
      .buttonStyle(.plain)
      .accessibilityHint("Opens the account")
      if row.offersImport {
        HStack(spacing: HomeAccountRowView.logoSpacing) {
          if !typeSize.isAccessibilitySize {
            // The logo's column, kept empty: the action lines up with the name above it. The same
            // view, so it is exactly the logo's width at every text size.
            HomeAccountRowView.logo(row).frame(height: 0).hidden().accessibilityHidden(true)
          }
          Button {
            router.open(.importFile)
          } label: {
            Text(HomeAccountRow.importLabel)
              .frame(minHeight: ControlSpacing.minimumTarget)
              .contentShape(.rect)
          }
          .buttonStyle(.borderless)
          .font(.subheadline)
          .tint(Color.palette.accent)
        }
      }
    }
  }
}

/// One place: logo, name and figure, what it is, and how fresh the figure is, then a chevron (it
/// opens the place, trust rule 7). The name and the figure share a `NameAmountRow`: the figure stays
/// whole on one line and moves under the name when they can't share one.
///
/// A place whose balance is unknown says "Balance unknown" in the figure slot, muted, and its
/// movement on a small muted line under the name ("−Rs 17,287.80 since 4 Dec"): never a figure that
/// reads as a negative balance (owner and web owner, 9 Dec 2026).
///
/// At accessibility text sizes the logo and the chevron take a line of their own above the name,
/// so the name and the figure have the row's whole width.
struct HomeAccountRowView: View {
  let row: HomeAccountRow
  @Environment(\.dynamicTypeSize) private var typeSize

  static let logoSpacing: CGFloat = 12

  var body: some View {
    Group {
      if typeSize.isAccessibilitySize {
        VStack(alignment: .leading, spacing: 6) {
          HStack(alignment: .center, spacing: Self.logoSpacing) {
            Self.logo(row)
            Spacer(minLength: 0)
            chevron
          }
          details
        }
      } else {
        HStack(alignment: .top, spacing: Self.logoSpacing) {
          Self.logo(row)
          details
          chevron.padding(.top, 4)
        }
      }
    }
    .padding(.vertical, 2)
    .contentShape(.rect)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(row.name)
    .accessibilityValue(row.spokenValue)
    .accessibilityAddTraits(.isButton)
  }

  static func logo(_ row: HomeAccountRow) -> some View {
    InstitutionLogo(code: row.bankCode, name: row.name, kind: row.kind)
  }

  private var chevron: some View {
    Image(systemName: "chevron.right")
      .font(.footnote.weight(.semibold))
      .foregroundStyle(Color.palette.textMuted)
      .accessibilityHidden(true)
  }

  private var details: some View {
    VStack(alignment: .leading, spacing: 6) {
      NameAmountRow {
        Text(row.name).font(.body.weight(.medium)).foregroundStyle(Color.palette.textPrimary)
      } amount: {
        if let balances = row.figure.knownBalances {
          ForEach(balances, id: \.currency) { MoneyText(money: $0).font(.body.weight(.semibold)) }
        } else {
          Text(PlaceFigure.unknownBalanceLabel).font(.subheadline).foregroundStyle(Color.palette.textMuted)
        }
      }
      if !row.figure.isBalanceKnown {
        UnknownBalanceNote(figure: row.figure)
      }
      if let detail = row.detail {
        Text(detail).font(.footnote).foregroundStyle(Color.palette.textMuted)
      }
      if !row.chips.isEmpty {
        ViewThatFits(in: .horizontal) {
          HStack(spacing: 6) { chips }
          VStack(alignment: .leading, spacing: 6) { chips }
        }
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }

  private var chips: some View {
    ForEach(row.chips, id: \.self) { FreshnessChipView(chip: $0) }
  }
}

/// The small muted line under the name of a place whose balance is unknown: what moved since
/// tracking began ("−Rs 17,287.80 since 4 Dec"), or that nothing has. The amount stays whole: when
/// the line is too narrow for both, "since 4 Dec" goes under it.
struct UnknownBalanceNote: View {
  let figure: PlaceFigure

  var body: some View {
    Group {
      switch figure {
      case .movement(let movements, let since) where !movements.isEmpty:
        AmountPhrase(since) {
          ForEach(movements, id: \.currency) { MoneyText(money: $0, sign: .always) }
        }
      case .balance:
        EmptyView()
      case .movement, .nothingTracked:
        Text(PlaceFigure.nothingTrackedLabel)
      }
    }
    .font(.footnote)
    .foregroundStyle(Color.palette.textMuted)
  }
}

/// A row that leads somewhere: the content, then a chevron.
struct HomeLinkLabel<Content: View>: View {
  @ViewBuilder let content: Content

  var body: some View {
    HStack(spacing: 8) {
      content
      Image(systemName: "chevron.right")
        .font(.footnote.weight(.semibold))
        .foregroundStyle(Color.palette.textMuted)
        .accessibilityHidden(true)
    }
    .frame(minHeight: 32)
  }
}

/// One category of This cycle: what was spent, and a bar only where there is a cap.
struct CycleRowView: View {
  let row: CycleSummary.Row

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      NameAmountRow {
        Text(row.label).foregroundStyle(Color.palette.textPrimary)
      } amount: {
        MoneyText(money: row.total)
      }
      if let cap = row.cap {
        ProgressView(value: Double(cap.percent), total: 100)
          .tint(cap.over ? Color.palette.warning : Color.palette.accent)
          .accessibilityHidden(true)
        AmountSentence(cap.text)
          .font(.footnote.weight(cap.over ? .semibold : .regular))
          .foregroundStyle(cap.over ? Color.palette.warning : Color.palette.textMuted)
      }
    }
    .accessibilityElement(children: .combine)
  }
}
