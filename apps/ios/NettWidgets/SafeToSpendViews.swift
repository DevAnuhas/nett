// The Safe to spend widget's faces, one per family. Words come from NettKit's `WidgetText` and
// `HeroText` (tested there); colours only from the palette and system colours.
import AppIntents
import NettKit
import SwiftUI
import WidgetKit

struct SafeToSpendView: View {
  let state: WidgetEntryState
  @Environment(\.widgetFamily) private var family

  var body: some View {
    switch family {
    case .systemMedium: MediumFace(state: state)
    case .accessoryRectangular: RectangularFace(state: state)
    case .accessoryInline: InlineFace(state: state)
    case .accessoryCircular: CircularFace(state: state)
    default: SmallFace(state: state)
    }
  }
}

/// "Safe to spend" with the brand mark.
private struct WidgetTitle: View {
  var body: some View {
    Label {
      Text(WidgetText.title)
    } icon: {
      Image(systemName: "equal.circle.fill").foregroundStyle(Color.palette.accent)
    }
    .font(.caption.weight(.semibold))
    .foregroundStyle(Color.palette.textMuted)
  }
}

/// "Updated 5 min ago"; amber with a clock once stale (old, not wrong).
private struct UpdatedLine: View {
  let state: WidgetEntryState
  var showsHint = false

  var body: some View {
    if let text = state.updatedText {
      VStack(alignment: .leading, spacing: 0) {
        Label {
          Text(text)
        } icon: {
          if state.isStale { Image(systemName: "clock") }
        }
        .labelStyle(.titleAndIcon)
        .foregroundStyle(state.isStale ? Color.palette.warning : Color.palette.textMuted)
        if state.isStale, showsHint {
          Text(WidgetText.staleHint).foregroundStyle(Color.palette.textMuted)
        }
      }
      .font(.caption2)
    }
  }
}

/// The figure, what went over today, and the cycle line; or the signed-out / no-basis message.
private struct FigureBlock: View {
  let state: WidgetEntryState

  var body: some View {
    switch state.content {
    case .signedOut:
      Text(WidgetText.signedOut).font(.footnote).foregroundStyle(Color.palette.textPrimary)
    case .noBasis:
      Text(WidgetText.noBasis).font(.footnote).foregroundStyle(Color.palette.textPrimary)
    case .figure(let snapshot):
      VStack(alignment: .leading, spacing: 2) {
        MoneyText(money: snapshot.safeToday).privacySensitive()
          .font(.system(.title2, design: .rounded, weight: .bold))
          .minimumScaleFactor(0.5)
          .lineLimit(1)
          .foregroundStyle(state.isStale ? Color.palette.textMuted : Color.palette.textPrimary)
        if let overBy = snapshot.overBy {
          // The amount is kept whole (never split from its currency) and the sentence may wrap onto
          // a second line between its words; past two lines it shrinks, as far as a lone amount may,
          // before anything is cut, so no digit is lost. One line shrinking to 60% could still cut
          // a large amount short (review of #117, 10 Dec 2026).
          AmountSentence(HeroText.overBy(overBy))
            .font(.caption2.weight(.medium))
            .lineLimit(2)
            .minimumScaleFactor(AmountDisplay.lastResortScale)
            // Over by is a warning, not an error: amber, as on Home's hero (`HeroText.overByRole`).
            .foregroundStyle(Color.palette.status(HeroText.overByRole))
            .privacySensitive()
        }
        Text(WidgetText.cycleLine(snapshot)).font(.caption).foregroundStyle(Color.palette.textMuted)
      }
    }
  }
}

private struct SmallFace: View {
  let state: WidgetEntryState

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      WidgetTitle()
      FigureBlock(state: state)
      Spacer(minLength: 0)
      UpdatedLine(state: state)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
  }
}

/// Small's content, then the open questions and the Count cash button (proposed, owner question D1).
private struct MediumFace: View {
  let state: WidgetEntryState

  var body: some View {
    HStack(alignment: .top, spacing: 16) {
      VStack(alignment: .leading, spacing: 6) {
        WidgetTitle()
        FigureBlock(state: state)
        Spacer(minLength: 0)
        UpdatedLine(state: state, showsHint: true)
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
      // Signed out or nothing set up: the message takes the whole width; no buttons to press.
      if let snapshot = state.snapshot {
        side(snapshot)
      }
    }
  }

  private func side(_ snapshot: WidgetSnapshot) -> some View {
    VStack(alignment: .leading, spacing: 8) {
      if snapshot.openQuestions > 0, let url = SharedContainer.openURL("questions") {
        Link(destination: url) {
          Label(WidgetText.questions(snapshot.openQuestions), systemImage: "questionmark.bubble")
            .font(.caption.weight(.semibold))
            .foregroundStyle(Color.palette.accent)
        }
      } else {
        Label(WidgetText.questions(0), systemImage: "checkmark.circle")
          .font(.caption)
          .foregroundStyle(Color.palette.textMuted)
      }
      Spacer(minLength: 0)
      countCash(lastCounted: snapshot.cashLastCountedOn)
    }
    .frame(maxHeight: .infinity, alignment: .topLeading)
  }

  private func countCash(lastCounted: String?) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(WidgetText.cashCounted(lastCounted, today: LocalDate(containing: state.date, in: .current)))
        .font(.caption2)
        .foregroundStyle(Color.palette.textMuted)
      Button(intent: CountCashIntent()) {
        Label("Count cash", systemImage: "banknote")
          .font(.caption.weight(.semibold))
      }
      .buttonStyle(.bordered)
      .tint(Color.palette.accent)
    }
  }
}

/// Lock Screen, rectangular: the title, the figure, then the cycle (or how old it is, once stale).
private struct RectangularFace: View {
  let state: WidgetEntryState

  var body: some View {
    VStack(alignment: .leading, spacing: 1) {
      Text(WidgetText.title).font(.caption2.weight(.semibold)).widgetAccentable()
      switch state.content {
      case .signedOut:
        Text("Sign in to Nett").font(.headline)
      case .noBasis:
        Text("Add an account in Nett").font(.headline)
      case .figure(let snapshot):
        MoneyText(money: snapshot.safeToday).privacySensitive().font(.headline).minimumScaleFactor(0.6).lineLimit(1)
        Text(state.isStale ? (state.updatedText ?? "") : WidgetText.cycleLine(snapshot)).font(.caption2)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }
}

/// Lock Screen, one line above the clock: the figure in whole units rounded down (D-039) and
/// "safe today"; once stale, "nett: open to update".
private struct InlineFace: View {
  let state: WidgetEntryState

  var body: some View {
    switch state.content {
    case .signedOut:
      Text("Nett: sign in")
    case .noBasis:
      Text("Nett: add an account")
    case .figure(let snapshot):
      let line = WidgetText.inlineLine(snapshot, isStale: state.isStale)
      Text(line.text)
        .monospacedDigit()
        .privacySensitive()
        .accessibilityLabel(line.spoken)
    }
  }
}

/// Lock Screen, round: the currency and a compact figure that never overstates (6,658 / 146k);
/// once stale, the glyph (an old figure must not keep saying it is safe today).
private struct CircularFace: View {
  let state: WidgetEntryState

  var body: some View {
    ZStack {
      AccessoryWidgetBackground()
      switch state.content {
      case .figure where state.isStale:
        Image(systemName: "equal.circle").font(.title2).accessibilityLabel(WidgetText.staleHint)
      case .figure(let snapshot):
        VStack(spacing: 0) {
          Text(MoneyFormatter.prefix(snapshot.safeToday.currency).trimmingCharacters(in: .whitespaces))
            .font(.caption2)
            .widgetAccentable()
          Text(WidgetText.compactWhole(snapshot.safeToday))
            .font(.headline)
            .monospacedDigit()
            .minimumScaleFactor(0.5)
            .lineLimit(1)
            .privacySensitive()
        }
        .padding(4)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Safe to spend today")
        .accessibilityValue(MoneyFormatter.spokenDescription(snapshot.safeToday))
      case .signedOut, .noBasis:
        Image(systemName: "equal.circle").font(.title2).accessibilityLabel("Nett")
      }
    }
  }
}

// MARK: - Previews

private let previewNow = Date.now

#Preview("Small", as: .systemSmall) {
  SafeToSpendWidget()
} timeline: {
  SafeToSpendEntry(state: WidgetTimeline.state(.sample(at: previewNow), at: previewNow, calendar: .current))
  SafeToSpendEntry(
    state: WidgetTimeline.state(.sample(at: previewNow), at: previewNow.addingTimeInterval(7 * 3_600), calendar: .current))
  SafeToSpendEntry(state: WidgetTimeline.state(nil, at: previewNow, calendar: .current))
}

#Preview("Medium", as: .systemMedium) {
  SafeToSpendWidget()
} timeline: {
  SafeToSpendEntry(state: WidgetTimeline.state(.sample(at: previewNow), at: previewNow, calendar: .current))
  SafeToSpendEntry(
    state: WidgetTimeline.state(
      WidgetSnapshot(
        updatedAt: previewNow, safeToday: Money(minor: 0, currency: "LKR"), overBy: Money(minor: 120_000, currency: "LKR"),
        daysLeft: 3, provisional: false, openQuestions: 0, cashLastCountedOn: nil),
      at: previewNow, calendar: .current))
}

#Preview("Rectangular", as: .accessoryRectangular) {
  SafeToSpendWidget()
} timeline: {
  SafeToSpendEntry(state: WidgetTimeline.state(.sample(at: previewNow), at: previewNow, calendar: .current))
}

#Preview("Inline", as: .accessoryInline) {
  SafeToSpendWidget()
} timeline: {
  SafeToSpendEntry(state: WidgetTimeline.state(.sample(at: previewNow), at: previewNow, calendar: .current))
}

#Preview("Circular", as: .accessoryCircular) {
  SafeToSpendWidget()
} timeline: {
  SafeToSpendEntry(state: WidgetTimeline.state(.sample(at: previewNow), at: previewNow, calendar: .current))
}
