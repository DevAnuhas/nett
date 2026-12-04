import NettKit
import SwiftUI

/// The share sheet's screens: sign in first, the file and "Import statement", then the result.
/// Words and decisions come from NettKit (`ShareImportModel`, `ImportResultPresentation`), shared
/// with the app's import sheet; this target has no palette or app components, so it uses system
/// colours, NettKit's `StatusRole` for money in and warnings (AA in light mode), and the app's
/// accent from `AccentRole` (`ShareAccent.swift`) for the tint and the primary button.
struct ShareImportView: View {
  let model: ShareImportModel
  let openInNett: (URL) -> Void
  let close: () -> Void

  var body: some View {
    NavigationStack {
      Group {
        switch model.phase {
        case .checking:
          ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
        case .signedOut:
          ContentUnavailableView {
            Label(ShareImportModel.signedOutTitle, systemImage: "person.crop.circle.badge.exclamationmark")
          } description: {
            Text(ShareImportModel.signedOutText)
          }
        case .ready:
          if let words = model.statement.presentation {
            ShareImportResultView(
              words: words, handedOff: model.handedOff,
              openInNett: { if let url = model.openInNett() { openInNett(url) } })
          } else {
            ShareStatementForm(statement: model.statement)
          }
        }
      }
      .navigationTitle("Import a statement")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(model.statement.presentation == nil ? "Cancel" : "Done", action: close)
            .disabled(model.statement.isImporting)
        }
      }
    }
    .tint(.shareAccent)
    .sensoryFeedback(trigger: model.statement.presentation) { _, words in
      guard let words else { return nil }
      return words.isSuccess ? .success : .warning
    }
  }
}

/// The shared file, an optional account, and the one button.
private struct ShareStatementForm: View {
  @Bindable var statement: StatementImportModel

  var body: some View {
    Form {
      Section {
        if let file = statement.file {
          LabeledContent {
            Text(file.sizeText).monospacedDigit()
          } label: {
            Label(file.name, systemImage: "doc.text")
          }
          .accessibilityElement(children: .combine)
        }
        if let error = statement.fileError {
          VStack(alignment: .leading, spacing: 4) {
            Text(StatementFileError.title).font(.headline)
            Text(error.message).font(.subheadline)
          }
          .foregroundStyle(Color(uiColor: StatusRole.warning.uiColor))
          .accessibilityElement(children: .combine)
        }
      } footer: {
        Text("nett checks that every row adds up, confirms your SMS estimates, and verifies the balance to the cent. If anything is off, nothing changes and you see exactly why.")
      }
      if statement.file != nil, !statement.accountOptions.isEmpty {
        Section {
          Picker("Account", selection: $statement.accountHintId) {
            Text("Work it out from the file").tag(String?.none)
            ForEach(statement.accountOptions) { Text($0.name).tag(Optional($0.id)) }
          }
          .disabled(statement.isImporting)
        } footer: {
          Text("Only needed when the file doesn't name the account.")
        }
      }
      if statement.isImporting {
        Section {
          VStack(alignment: .leading, spacing: 8) {
            ProgressView().progressViewStyle(.linear).accessibilityLabel("Importing the statement")
            Text(StatementImportModel.workingText).font(.subheadline).foregroundStyle(.secondary)
          }
        }
      }
      if let error = statement.importError {
        Section { Label(error, systemImage: "exclamationmark.triangle").foregroundStyle(Color(uiColor: StatusRole.warning.uiColor)) }
      }
    }
    .safeAreaInset(edge: .bottom) {
      if statement.file != nil {
        Button {
          Task { await statement.importStatement() }
        } label: {
          WorkingLabel(StatementImportModel.primaryLabel).frame(maxWidth: .infinity)
        }
        .buttonStyle(.nettPrimary)
        .controlSize(.large)
        .buttonWork(.working(when: statement.isImporting))
        .disabled(!statement.canImport)
        .padding()
        .background(.bar)
      }
    }
  }
}

/// The result in the app's words; "Open in nett" is the one primary.
private struct ShareImportResultView: View {
  let words: ImportResultPresentation
  let handedOff: Bool
  let openInNett: () -> Void

  var body: some View {
    List {
      if let banner = words.banner {
        Section { Label(banner, systemImage: "doc.on.doc").font(.subheadline) }
      }
      Section {
        VStack(alignment: .leading, spacing: 8) {
          Image(systemName: words.isSuccess ? "checkmark.seal.fill" : "exclamationmark.triangle.fill")
            .font(.largeTitle)
            .foregroundStyle(words.isSuccess ? Color(uiColor: StatusRole.moneyIn.uiColor) : Color(uiColor: StatusRole.warning.uiColor))
            .accessibilityHidden(true)
          Text(words.title).font(.title2.weight(.semibold)).accessibilityAddTraits(.isHeader)
          Text(words.lead).foregroundStyle(.secondary)
          if let context = words.context { Text(context).font(.subheadline).foregroundStyle(.secondary) }
          if let verifiedTo = words.verifiedTo {
            Label(verifiedTo, systemImage: "equal.circle.fill").font(.subheadline.weight(.medium)).foregroundStyle(Color(uiColor: StatusRole.moneyIn.uiColor))
          }
        }
        .padding(.vertical, 4)
      }
      if let why = words.why { Section { Text(why) } }
      if !words.facts.isEmpty {
        Section {
          ForEach(Array(words.facts.enumerated()), id: \.offset) { _, fact in
            switch fact.value {
            case .money(let money):
              LabeledContent(fact.label) {
                Text(MoneyFormatter.format(money))
                  .monospacedDigit()
                  .fontWeight(fact.emphasis ? .semibold : .regular)
                  .accessibilityLabel(MoneyFormatter.spokenDescription(money))
              }
            case .text(let text):
              if fact.label.isEmpty { Text(text).font(.subheadline) } else { LabeledContent(fact.label, value: text) }
            }
          }
        }
      }
      if !words.happened.isEmpty {
        Section("What happened") {
          ForEach(words.happened, id: \.text) { line in
            Label(line.text, systemImage: line.attention ? "exclamationmark.circle" : "checkmark")
              .foregroundStyle(line.attention ? Color(uiColor: StatusRole.warning.uiColor) : Color.primary)
          }
        }
      }
      if let nextStep = words.nextStep { Section("What to do") { Text(nextStep) } }
      if !words.readableFormats.isEmpty {
        Section("Files nett reads") { ForEach(words.readableFormats, id: \.self) { Text($0) } }
      }
      if handedOff {
        Section {
          Label(ShareImportModel.handedOffText, systemImage: "arrow.up.forward.app")
            .font(.subheadline)
        }
      }
    }
    .safeAreaInset(edge: .bottom) {
      Button(action: openInNett) {
        WorkingLabel(ShareImportModel.openInNettLabel).frame(maxWidth: .infinity)
      }
      .buttonStyle(.nettPrimary)
      .controlSize(.large)
      .padding()
      .background(.bar)
    }
  }
}

#Preview("Share: ready") {
  let model = ShareImportModel(
    api: MockNettAPI.preview(), authState: { .signedIn(userId: "u", email: nil) }, appGroupURL: nil, urlScheme: "nett")
  ShareImportView(model: model, openInNett: { _ in }, close: {})
    .task {
      await model.start {
        Result { () throws(StatementFileError) in try StatementFile(name: "combank-nov.csv", data: Data("Date,Amount\n".utf8)) }
      }
    }
}

#Preview("Share: signed out, dark") {
  let model = ShareImportModel(api: MockNettAPI.preview(), authState: { .signedOut }, appGroupURL: nil, urlScheme: "nett")
  ShareImportView(model: model, openInNett: { _ in }, close: {})
    .task { await model.start { .failure(.empty) } }
    .preferredColorScheme(.dark)
}

#Preview("Share: largest text") {
  let model = ShareImportModel(
    api: MockNettAPI.preview(), authState: { .signedIn(userId: "u", email: nil) }, appGroupURL: nil, urlScheme: "nett")
  ShareImportView(model: model, openInNett: { _ in }, close: {})
    .task { await model.start { .failure(.notAStatement(extension: "pdf")) } }
    .dynamicTypeSize(.accessibility5)
}
