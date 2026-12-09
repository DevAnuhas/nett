import NettKit
import SwiftUI

/// Import (More → Import; the web's /import): import a statement, how far each statement place
/// is verified, and recent imports. Pushed in the More tab's stack.
struct ImportScreen: View {
  @Environment(AppServices.self) private var services
  @State private var model: ImportHistoryModel?

  var body: some View {
    Group {
      if let model {
        ImportHistoryList(model: model)
      } else {
        ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
      }
    }
    .background(Color.palette.page)
    .navigationTitle("Import")
    .task {
      if model == nil { model = ImportHistoryModel(api: services.api) }
      await model?.load()
    }
  }
}

private struct ImportHistoryList: View {
  let model: ImportHistoryModel
  @Environment(Router.self) private var router

  var body: some View {
    PaletteList {
      Section {
        VStack(alignment: .leading, spacing: 12) {
          Text(
            "Download the statement from your bank's internet banking and pick it here. Nett checks that every row adds up, confirms your SMS estimates, and verifies the balance to the cent. If anything is off, nothing changes and you see exactly why."
          )
          .font(.subheadline)
          .foregroundStyle(Color.palette.textMuted)
          PrimaryButton("Import a statement", systemImage: "square.and.arrow.down") { router.open(.importFile) }
            .controlSize(.large)
        }
        .padding(.vertical, 4)
      }

      if let error = model.refreshError {
        Section {
          Label(error, systemImage: "exclamationmark.triangle")
            .font(.subheadline)
            .foregroundStyle(Color.palette.textMuted)
        }
      }

      switch model.phase {
      case .loading:
        Section { ProgressView().frame(maxWidth: .infinity) }.listRowBackground(Color.clear)
      case .failed(let message):
        Section {
          VStack(alignment: .leading, spacing: 8) {
            Text(message)
            RetryButton { await model.load() }
          }
        }
      case .loaded:
        if !model.accounts.isEmpty {
          Section("Verified so far") {
            ForEach(model.accounts) { account in
              Button {
                router.open(.account(id: account.id))
              } label: {
                VerifiedAccountRow(account: account)
              }
              .tint(Color.palette.textPrimary)
            }
          }
        }
        Section("Recent imports") {
          if model.rows.isEmpty {
            Text(ImportHistoryModel.emptyText).foregroundStyle(Color.palette.textMuted)
          }
          ForEach(model.rows) { row in
            if let importId = row.importId {
              Button {
                router.open(.importResult(id: importId))
              } label: {
                ImportHistoryRow(row: row, opens: true)
              }
              .tint(Color.palette.textPrimary)
            } else {
              ImportHistoryRow(row: row, opens: false)
            }
          }
        }
      }
    }
    .listStyle(.insetGrouped)
    .scrollContentBackground(.hidden)
    .refreshable { await model.load() }
    .onChange(of: router.sheet) { old, new in
      if old == .importFile && new == nil { Task { await model.load() } }
    }
  }
}

/// A statement place: its name and how far it is verified. The two chips share a line while they
/// fit and stack when they don't (UX audit, 9 Dec 2026).
private struct VerifiedAccountRow: View {
  let account: ImportHistoryModel.AccountRow

  var body: some View {
    HStack {
      VStack(alignment: .leading, spacing: 4) {
        Text(account.name).foregroundStyle(Color.palette.textPrimary)
        ViewThatFits(in: .horizontal) {
          HStack(spacing: 6) { chips }
          VStack(alignment: .leading, spacing: 4) { chips }
        }
        .font(.caption)
        .labelStyle(.titleAndIcon)
      }
      Spacer()
      RowChevron()
    }
    .contentShape(.rect)
    .accessibilityElement(children: .combine)
    .accessibilityHint("Opens the account")
  }

  @ViewBuilder private var chips: some View {
    Label(account.chips.verified, systemImage: account.chips.isVerified ? "equal.circle.fill" : "circle.dashed")
      .foregroundStyle(chipColour)
    if let estimates = account.chips.estimates {
      Label(estimates, systemImage: "clock.badge.questionmark").foregroundStyle(Color.palette.textMuted)
    }
  }

  private var chipColour: Color {
    if !account.chips.isVerified { return Color.palette.textMuted }
    return account.chips.isStale ? Color.palette.warning : Color.palette.accent
  }
}

/// One import: the place and the statement's period, its outcome, and a chevron when it opens the
/// result. The outcome goes under the place at accessibility text sizes, so neither is squeezed
/// (UX audit, 9 Dec 2026).
private struct ImportHistoryRow: View {
  let row: ImportHistoryModel.Row
  let opens: Bool
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    HStack(alignment: .firstTextBaseline) {
      if typeSize.isAccessibilitySize {
        VStack(alignment: .leading, spacing: 4) {
          details
          status
        }
        .frame(maxWidth: .infinity, alignment: .leading)
      } else {
        details
        Spacer()
        status
      }
      if opens { RowChevron() }
    }
    .contentShape(.rect)
    .accessibilityElement(children: .combine)
    .accessibilityHint(opens ? "Opens the result" : "")
  }

  private var details: some View {
    VStack(alignment: .leading, spacing: 2) {
      Text(row.account).foregroundStyle(Color.palette.textPrimary)
      if let period = row.period {
        Text(period).font(.subheadline).foregroundStyle(Color.palette.textMuted)
      }
    }
  }

  private var status: some View {
    Text(row.status)
      .font(.caption.weight(.semibold))
      .foregroundStyle(statusColour)
  }

  private var statusColour: Color {
    switch row.tone {
    case .reconciled: Color.palette.accent
    case .held, .failed: Color.palette.warning
    }
  }
}

#Preview("Import") {
  NavigationStack { ImportScreen() }
    .environment(AppServices.preview())
    .environment(Router())
    .environment(UndoCenter())
}

#Preview("Import, dark, largest text") {
  NavigationStack { ImportScreen() }
    .environment(AppServices.preview())
    .environment(Router())
    .environment(UndoCenter())
    .preferredColorScheme(.dark)
    .dynamicTypeSize(.accessibility5)
}
