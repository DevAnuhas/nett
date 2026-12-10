import NettKit
import SwiftUI

/// Settings → Text capture (§5): this iPhone's device row (name, last heard, texts saved), "Test
/// it", "Stop saving texts" (confirmed), and the guide to turning on the automation.
struct TextCaptureScreen: View {
  @Environment(ShellContext.self) private var shell
  @State private var model: TextCaptureModel?

  var body: some View {
    Group {
      if let model {
        TextCaptureList(model: model)
      } else if shell.gate.userId == nil {
        ContentUnavailableView("Sign in first", systemImage: "person.crop.circle.badge.questionmark")
      } else {
        ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
      }
    }
    .navigationTitle("Text capture")
    .background(Color.palette.page)
    .task(id: shell.gate.userId) {
      guard let userId = shell.gate.userId else {
        model = nil
        return
      }
      let made = TextCaptureModel(
        api: shell.services.api, setup: shell.captureSetup, deviceStore: shell.services.deviceStore,
        gate: shell.services.ingest, userId: userId, isDemo: shell.gate.isDemo, sessions: shell.services.sessions)
      model = made
      // The device may still be on its way from the sign-in's setup.
      await shell.gate.waitForDeviceSetup()
      await made.load()
    }
  }
}

/// The screen's content, once there is a model (also used inside setup).
struct TextCaptureList: View {
  let model: TextCaptureModel
  @Environment(ShellContext.self) private var shell
  @State private var confirmStop = false
  @State private var showIOS26 = false

  var body: some View {
    PaletteList {
      deviceSection
      if let capture = model.bankSMSHealth {
        bankSMSSection(capture)
      }
      guideSection
      Section {
        Label {
          Text(AutomationGuide.duplicateWarning)
        } icon: {
          Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(Color.palette.warning)
        }
      } footer: {
        Text(AutomationGuide.filterNote)
      }
    }
    .scrollContentBackground(.hidden)
    .disabled(shell.gate.isSigningOut)
    .refreshable { await model.load() }
    .sensoryFeedback(.success, trigger: model.successes)
    .confirmationDialog(TextCaptureModel.stopTitle, isPresented: $confirmStop, titleVisibility: .visible) {
      Button("Stop saving texts", role: .destructive) { Task { await model.stop() } }
    } message: {
      Text(TextCaptureModel.stopMessage)
    }
  }

  private func bankSMSSection(_ capture: BankSMSCapture) -> some View {
    Section("Bank SMS") {
      if capture.devices.isEmpty {
        Text("No phones are connected.").foregroundStyle(Color.palette.textMuted)
      }
      ForEach(capture.devices) { device in
        VStack(alignment: .leading, spacing: 8) {
          Text(device.name).font(.headline)
          Text(device.status.label).foregroundStyle(Color.palette.textMuted)
          LabeledContent("Last bank alert", value: healthDate(device.lastCaptureAt))
          LabeledContent("Last connection test", value: healthDate(device.lastTestAt))
          if device.unrecognisedCount > 0 {
            LabeledContent("Bank alerts Nett couldn’t read", value: device.unrecognisedCount.formatted())
          }
        }
      }
      if model.bankSMSRefreshFailed {
        Text("Couldn’t refresh Bank SMS status.").font(.footnote).foregroundStyle(Color.palette.textMuted)
      }
    }
  }

  /// "today, 9:15 AM", or "Not yet" (it was a dash).
  private func healthDate(_ date: Date?) -> String {
    TextCaptureModel.healthDate(date, dates: SettingsDates(now: .now))
  }

  // MARK: This iPhone

  private var deviceSection: some View {
    Section {
      switch model.status {
      case .loading:
        ProgressView().frame(maxWidth: .infinity).accessibilityLabel("Checking this iPhone")
      case .connected(let device):
        connected(device)
      case .off(let stoppedHere):
        Text(
          stoppedHere
            ? "You stopped saving texts on this iPhone."
            : "This iPhone is not saving bank texts to Nett yet."
        )
        .foregroundStyle(Color.palette.textMuted)
        PrimaryButton("Start saving texts", systemImage: "message.badge.filled.fill", work: .working(when: model.isStarting)) {
          Task { await model.start() }
        }
      case .demo:
        Text("Not available in the demo.").foregroundStyle(Color.palette.textMuted)
      case .failed(let message):
        Text(message).foregroundStyle(Color.palette.danger)
        RetryButton { await model.load() }
      }
    } header: {
      Text("This iPhone")
    } footer: {
      if let error = model.actionError {
        Text(error).foregroundStyle(Color.palette.danger)
      } else {
        Text(TextCaptureModel.intro)
      }
    }
  }

  @ViewBuilder private func connected(_ device: DeviceView) -> some View {
    let dates = SettingsDates(now: Date())
    VStack(alignment: .leading, spacing: 4) {
      Text(device.name).font(.headline).foregroundStyle(Color.palette.textPrimary)
      Text(TextCaptureModel.lastHeard(device, dates: dates)).foregroundStyle(Color.palette.textMuted)
      Text(TextCaptureModel.textsSaved(device)).monospacedDigit().foregroundStyle(Color.palette.textMuted)
    }
    .accessibilityElement(children: .combine)
    TimelineView(.periodic(from: .now, by: 30)) { context in
      testLine(at: context.date)
    }
    PrimaryButton("Test it", systemImage: "paperplane", work: .working(when: model.test == .testing)) {
      Task { await model.runTest() }
    }
    // The spinner takes the icon's place while it stops: the row never reflows (trust rule 5).
    Button(role: .destructive) {
      confirmStop = true
    } label: {
      WorkingLabel("Stop saving texts", systemImage: "xmark.circle")
    }
    .actionTone(.destructive)
    .buttonWork(.working(when: model.isStopping))
  }

  @ViewBuilder private func testLine(at date: Date) -> some View {
    switch model.test {
    case .passed:
      if let line = model.testLine(at: date) {
        Label {
          Text(line)
        } icon: {
          Image(systemName: "checkmark.circle.fill").foregroundStyle(Color.palette.moneyIn)
        }
      }
    case .failed(let message):
      Label {
        Text(message)
      } icon: {
        Image(systemName: "exclamationmark.circle.fill").foregroundStyle(Color.palette.warning)
      }
    case .idle, .testing:
      EmptyView()
    }
  }

  // MARK: The automation

  private var guideSection: some View {
    Section {
      VStack(alignment: .leading, spacing: 10) {
        Text(LocalizedStringKey(AutomationGuide.addShortcut))
        Link(destination: AutomationGuide.shortcutURL(webURL: shell.services.config.webURL)) {
          Label("Get the Nett automation", systemImage: "square.and.arrow.down")
        }
        .buttonStyle(.nettSecondary)
      }
      ForEach(AutomationGuide.iOS27) { step in GuideStepRow(step: step) }
      DisclosureGroup("On iOS 26?", isExpanded: $showIOS26) {
        ForEach(AutomationGuide.iOS26) { step in GuideStepRow(step: step) }
      }
    } header: {
      Text("Turn on the automation")
    } footer: {
      Text("The automation arrives switched off. These steps turn it on once.")
    }
  }
}

/// One guide line beside its drawing; at accessibility text sizes the drawing goes above the words,
/// so they keep the row's width (UX audit, 9 Dec 2026: the drawing grows with the text and squeezed the
/// words into a column a few words wide).
private struct GuideStepRow: View {
  let step: AutomationGuideStep
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    layout {
      AutomationSketchView(sketch: step.sketch)
      Text(LocalizedStringKey(step.text))
        .foregroundStyle(Color.palette.textPrimary)
        .fixedSize(horizontal: false, vertical: true)
    }
    .padding(.vertical, 4)
  }

  private var layout: AnyLayout {
    typeSize.isAccessibilitySize
      ? AnyLayout(VStackLayout(alignment: .leading, spacing: 10))
      : AnyLayout(HStackLayout(alignment: .center, spacing: 14))
  }
}

#Preview("Text capture") {
  let shell = ShellContext.preview()
  NavigationStack { TextCaptureScreen() }.shellEnvironment(shell).task { await shell.signInForPreview() }
}
#Preview("Text capture, dark") {
  let shell = ShellContext.preview()
  NavigationStack { TextCaptureScreen() }.shellEnvironment(shell).task { await shell.signInForPreview() }
    .preferredColorScheme(.dark)
}
#Preview("Text capture, large text") {
  let shell = ShellContext.preview()
  NavigationStack { TextCaptureScreen() }.shellEnvironment(shell).task { await shell.signInForPreview() }
    .dynamicTypeSize(.accessibility3)
}
