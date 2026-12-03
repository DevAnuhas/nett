import NettKit
import SwiftUI

/// A freshness chip (D-040): the "Verified to" style for every kind of date; amber with a clock
/// when stale (old, not wrong), never red. Outlined, not filled (no tinted surfaces).
struct FreshnessChipView: View {
  let chip: FreshnessChip

  var body: some View {
    HStack(spacing: 4) {
      if let symbol {
        Image(systemName: symbol).imageScale(.small).accessibilityHidden(true)
      }
      Text(chip.label)
    }
    .font(.caption)
    .foregroundStyle(colour)
    .padding(.horizontal, 8)
    .padding(.vertical, 3)
    .overlay(Capsule().strokeBorder(colour.opacity(0.5), lineWidth: 1))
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

/// A place's figure: its balance, or (known only from SMS) its movement, smaller and muted with
/// "since 3 Nov", never posing as a balance.
struct PlaceFigureView: View {
  let figure: PlaceFigure

  var body: some View {
    switch figure {
    case .balance(let balances, _):
      VStack(alignment: .trailing, spacing: 2) {
        ForEach(balances, id: \.currency) { MoneyText(money: $0).font(.body.weight(.semibold)) }
      }
    case .movement(let movements, let since):
      VStack(alignment: .trailing, spacing: 2) {
        ForEach(movements, id: \.currency) { MoneyText(money: $0, sign: .always).font(.subheadline) }
        Text(since).font(.caption).foregroundStyle(Color.palette.textMuted)
      }
    case .nothingTracked:
      Text("Nothing tracked yet").font(.subheadline).foregroundStyle(Color.palette.textMuted)
    }
  }

  /// What VoiceOver reads for the figure.
  static func spoken(_ figure: PlaceFigure) -> String {
    switch figure {
    case .balance(let balances, let estimated):
      let amounts = balances.map(\.spokenDescription).joined(separator: ", ")
      return estimated ? "\(amounts), estimated" : amounts
    case .movement(let movements, let since):
      let amounts = movements.map { MoneyFormatter.spokenDescription($0, sign: .always) }.joined(separator: ", ")
      return "movement \(since), \(amounts)"
    case .nothingTracked:
      return "Nothing tracked yet"
    }
  }
}

/// One account on Home: logo, name, figure, what it is, and how fresh the figure is. Opens the
/// account (chevron: it looks tappable, trust rule 7).
struct HomeAccountRowView: View {
  let row: HomeAccountRow
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    HStack(alignment: .top, spacing: 12) {
      InstitutionLogo(code: row.bankCode, name: row.name)
      VStack(alignment: .leading, spacing: 6) {
        nameAndFigure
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
      Image(systemName: "chevron.right")
        .font(.footnote.weight(.semibold))
        .foregroundStyle(Color.palette.textMuted)
        .padding(.top, 4)
        .accessibilityHidden(true)
    }
    .padding(.vertical, 2)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(row.name)
    .accessibilityValue(
      ([PlaceFigureView.spoken(row.figure), row.detail].compactMap { $0 } + row.chips.map(\.label)).joined(separator: ", "))
    .accessibilityAddTraits(.isButton)
  }

  /// Name and figure side by side; stacked at accessibility sizes so neither truncates.
  @ViewBuilder private var nameAndFigure: some View {
    if typeSize.isAccessibilitySize {
      VStack(alignment: .leading, spacing: 4) {
        Text(row.name).font(.body.weight(.medium)).foregroundStyle(Color.palette.textPrimary)
        PlaceFigureView(figure: row.figure)
      }
    } else {
      HStack(alignment: .firstTextBaseline, spacing: 8) {
        Text(row.name).font(.body.weight(.medium)).foregroundStyle(Color.palette.textPrimary)
        Spacer(minLength: 8)
        PlaceFigureView(figure: row.figure)
      }
    }
  }

  private var chips: some View {
    ForEach(row.chips, id: \.self) { FreshnessChipView(chip: $0) }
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
      HStack(alignment: .firstTextBaseline) {
        Text(row.label).foregroundStyle(Color.palette.textPrimary)
        Spacer(minLength: 8)
        MoneyText(money: row.total)
      }
      if let cap = row.cap {
        ProgressView(value: Double(cap.percent), total: 100)
          .tint(cap.over ? Color.palette.warning : Color.palette.accent)
          .accessibilityHidden(true)
        Text(cap.text)
          .speakingAmounts(of: cap.text)
          .font(.footnote.weight(cap.over ? .semibold : .regular))
          .foregroundStyle(cap.over ? Color.palette.warning : Color.palette.textMuted)
      }
    }
    .accessibilityElement(children: .combine)
  }
}
