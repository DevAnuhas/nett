import NettKit
import SwiftUI

/// Settings → Devices (the web's DevicesSection): every phone that sends bank texts, with Revoke
/// confirmed by a sheet naming the phone. This iPhone links to Text capture instead.
struct DevicesScreen: View {
  @Environment(ShellContext.self) private var shell
  @State private var model: DevicesModel?
  @State private var revoking: DeviceView?
  /// After a revoke: the next phone, else the heading (owner, 4 Dec 2026).
  @AccessibilityFocusState private var focus: RemovalFocus<String>?

  var body: some View {
    Group {
      if let model {
        content(model)
      } else {
        ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
      }
    }
    .navigationTitle("Devices")
    .background(Color.palette.page)
    .task {
      if model == nil {
        let thisDevice = (try? shell.services.deviceStore.load())?.deviceId
        model = DevicesModel(api: shell.services.api, thisDeviceId: thisDevice)
      }
      await model?.load()
    }
  }

  private func content(_ model: DevicesModel) -> some View {
    let dates = SettingsDates(now: Date())
    return List {
      Section {
        if !model.hasLoaded, model.isLoading {
          ProgressView().frame(maxWidth: .infinity)
        } else if model.hasLoaded, model.devices.isEmpty {
          Text(DevicesModel.empty).foregroundStyle(Color.palette.textMuted)
        }
        ForEach(model.devices) { device in
          Group {
            if model.isThisIPhone(device) {
              NavigationLink(value: AppRoute.textCapture) {
                DeviceRow(device: device, line: DevicesModel.line(device, dates: dates), isThisIPhone: true)
              }
            } else {
              DeviceRow(device: device, line: DevicesModel.line(device, dates: dates), isThisIPhone: false)
                .revokable(busy: model.revoking.contains(device.id)) { revoking = device }
            }
          }
          .accessibilityFocused($focus, equals: .item(device.id))
        }
      } header: {
        Text("Phones that send bank texts").accessibilityFocused($focus, equals: .heading)
      } footer: {
        if let error = model.loadError ?? model.actionError {
          Text(error).foregroundStyle(Color.palette.danger)
        } else {
          VStack(alignment: .leading, spacing: 4) {
            Text(DevicesModel.intro)
            if model.thisDeviceId != nil { Text(DevicesModel.thisIPhoneNote) }
          }
        }
      }
    }
    .scrollContentBackground(.hidden)
    .refreshable { await model.load() }
    .sensoryFeedback(.success, trigger: model.writes)
    .onChange(of: model.focusAfterRevoke) { _, request in
      if let request { focus = request.target }
    }
    .confirmationDialog(
      DevicesModel.Confirm.title,
      isPresented: Binding(get: { revoking != nil }, set: { if !$0 { revoking = nil } }),
      titleVisibility: .visible, presenting: revoking
    ) { device in
      Button(DevicesModel.Confirm.button(device), role: .destructive) { Task { await model.revoke(device) } }
    } message: { _ in
      Text(DevicesModel.Confirm.message)
    }
  }
}

/// A phone: its name (and "This iPhone"), when it was last heard, how many texts, its token prefix.
private struct DeviceRow: View {
  let device: DeviceView
  let line: String
  let isThisIPhone: Bool

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      HStack(spacing: 8) {
        Text(device.name).foregroundStyle(Color.palette.textPrimary)
        if isThisIPhone {
          Text(DevicesModel.thisIPhone)
            .font(.caption.weight(.medium))
            .padding(.horizontal, 8)
            .padding(.vertical, 2)
            .background(Color.palette.raised, in: .capsule)
            .foregroundStyle(Color.palette.textMuted)
        }
      }
      Text(line).font(.footnote).foregroundStyle(Color.palette.textMuted)
    }
    .accessibilityElement(children: .combine)
    .accessibilityLabel(isThisIPhone ? "\(device.name), \(DevicesModel.thisIPhone)" : device.name)
    .accessibilityValue(line)
  }
}

extension View {
  /// A visible "Revoke" button (row actions look tappable), mirrored by swipe, menu and VoiceOver.
  fileprivate func revokable(busy: Bool, action: @escaping () -> Void) -> some View {
    HStack {
      self.frame(maxWidth: .infinity, alignment: .leading)
      if busy {
        ProgressView()
      } else {
        Button("Revoke", role: .destructive, action: action)
          .actionTone(.destructive)
          .buttonStyle(.bordered)
          .frame(minHeight: 44)
      }
    }
    .swipeActions { Button("Revoke", role: .destructive, action: action) }
    .contextMenu { Button("Revoke", systemImage: "xmark.circle", role: .destructive, action: action) }
    .accessibilityAction(named: Text("Revoke"), action)
  }
}

#Preview("Devices") {
  NavigationStack { DevicesScreen() }.shellEnvironment(.preview())
}
#Preview("Devices, dark") {
  NavigationStack { DevicesScreen() }.shellEnvironment(.preview()).preferredColorScheme(.dark)
}
#Preview("Devices, large text") {
  NavigationStack { DevicesScreen() }.shellEnvironment(.preview()).dynamicTypeSize(.accessibility3)
}
