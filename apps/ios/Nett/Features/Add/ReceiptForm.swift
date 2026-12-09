import NettKit
import PhotosUI
import SwiftUI
import UIKit

/// Receipt photo: pick from the library or take one, see the preview, type the total (and,
/// optionally, the merchant, date, category and paying place), then "Attach receipt". The photo is
/// re-encoded on the phone to an upright JPEG under 2 MB with no location or camera data.
struct ReceiptForm: View {
  @Environment(AppServices.self) private var services
  @State private var model: ReceiptModel?

  var body: some View {
    Group {
      if let model {
        ReceiptFormContent(model: model)
      } else {
        ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
      }
    }
    .background(Color.palette.page)
    .navigationTitle("Receipt photo")
    .navigationBarTitleDisplayMode(.inline)
    .task {
      if model == nil { model = ReceiptModel(api: services.api) }
      // First time, and again after a load that was cancelled when the form went away.
      if let model, model.phase == .loading { await model.load() }
    }
  }
}

private struct ReceiptFormContent: View {
  @Bindable var model: ReceiptModel
  @Environment(UndoCenter.self) private var undo
  @Environment(Router.self) private var router
  @Environment(\.closeMoneySheet) private var close
  @State private var pickedItem: PhotosPickerItem?
  @State private var showsCamera = false
  @State private var attached = 0

  var body: some View {
    switch model.phase {
    case .loading:
      ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
    case .failed(let message):
      LoadFailedView(title: "Couldn't load your categories", message: message) { await model.load() }
    case .ready:
      form
    }
  }

  private var form: some View {
    PaletteForm {
      Section {
        preview
        // The picker's label closure is @Sendable: decide its words here.
        let pickTitle = model.photo == nil ? "Choose a photo" : "Choose another"
        // Side by side while both fit, stacked at large text (UX audit, 9 Dec 2026).
        ViewThatFits(in: .horizontal) {
          HStack(spacing: 12) { photoButtons(pickTitle) }
          VStack(spacing: 8) { photoButtons(pickTitle) }
        }
        .buttonStyle(.nettSecondary)
        if let error = model.photoError {
          Label(error, systemImage: "exclamationmark.triangle").foregroundStyle(Color.palette.warning)
        }
      } footer: {
        Text("Nett keeps the photo with the payment. Your AI agent can read it; Nett never does.")
      }

      Section {
        AmountKeypad(input: $model.total, title: "Total on the receipt").padding(.vertical, 8)
      }
      .listRowBackground(Color.clear)

      Section {
        // The label beside the field: the placeholder alone said only "Optional" (UX audit, 9 Dec 2026).
        LabeledFieldRow("Merchant", text: $model.merchant, prompt: "Optional")
          .submitLabel(.done)
        LocalDayPicker(title: "Date", day: $model.date, latest: model.today)
        Picker("Category", selection: $model.categoryId) {
          Text("Ask me later").tag(String?.none)
          ForEach(model.categories) { Text($0.name).tag(Optional($0.id)) }
        }
        Picker("Paid with", selection: $model.accountId) {
          Text("Match it later").tag(String?.none)
          ForEach(model.places) { Text($0.name).tag(Optional($0.id)) }
        }
      } footer: {
        Text("Leave Paid with to match it later: the bank's SMS or statement row joins this receipt instead of adding the payment twice.")
      }
    }
    .scrollContentBackground(.hidden)
    .scrollDismissesKeyboard(.interactively)
    .safeAreaInset(edge: .bottom) { primaryBar }
    .onChange(of: pickedItem) { _, item in
      guard let item else { return }
      Task {
        if let data = try? await item.loadTransferable(type: Data.self) {
          await model.setPhoto(data)
        } else {
          await model.setPhoto(Data())
        }
      }
    }
    .fullScreenCover(isPresented: $showsCamera) {
      CameraPicker { data in Task { await model.setPhoto(data) } }
        .ignoresSafeArea()
    }
    .alert(
      "Receipt not attached",
      isPresented: Binding(get: { model.attachError != nil }, set: { if !$0 { model.attachError = nil } })
    ) {
      Button("OK", role: .cancel) {}
    } message: {
      Text(model.attachError ?? "")
    }
    .sensoryFeedback(.success, trigger: attached)
  }

  @ViewBuilder private func photoButtons(_ pickTitle: String) -> some View {
    PhotosPicker(selection: $pickedItem, matching: .images) {
      Label(pickTitle, systemImage: "photo.on.rectangle").frame(maxWidth: .infinity)
    }
    if CameraPicker.isAvailable {
      Button {
        showsCamera = true
      } label: {
        Label("Take a photo", systemImage: "camera").frame(maxWidth: .infinity)
      }
    }
  }

  @ViewBuilder private var preview: some View {
    if model.isPreparingPhoto {
      ProgressView("Preparing the photo").frame(maxWidth: .infinity, minHeight: 120)
    } else if let photo = model.photo, let image = UIImage(data: photo.data) {
      VStack(alignment: .trailing, spacing: 8) {
        Image(uiImage: image)
          .resizable()
          .scaledToFit()
          .frame(maxWidth: .infinity, maxHeight: 320)
          .clipShape(.rect(cornerRadius: 12))
          .accessibilityLabel("Receipt photo")
        Button("Remove photo", systemImage: "trash", role: .destructive) {
          pickedItem = nil
          model.removePhoto()
        }
        .actionTone(.destructive)
        .font(.subheadline)
      }
    } else {
      Label("No photo yet", systemImage: "doc.text.viewfinder")
        .foregroundStyle(Color.palette.textMuted)
        .frame(maxWidth: .infinity, minHeight: 80)
    }
  }

  private var primaryBar: some View {
    VStack(spacing: 6) {
      if let problem = model.problem, model.photo != nil {
        Text(problem).font(.footnote).foregroundStyle(Color.palette.textMuted)
      }
      PrimaryButton(model.primaryLabel, work: .working(when: model.isAttaching)) {
        Task { await attach() }
      }
      .controlSize(.large)
      .disabled(!model.canAttach)
    }
    .padding()
    .background(.bar)
  }

  private func attach() async {
    guard let result = await model.attach() else { return }
    attached += 1
    let model = model
    let undo = undo
    let router = router
    if result.canUndo {
      undo.show(result.message) {
        guard !(await model.undo(result)) else { return }
        let reason = model.attachError ?? ""
        model.attachError = nil
        Task { @MainActor in
          undo.show("Couldn't undo that. \(reason)", actionLabel: "Try again") { _ = await model.undo(result) }
        }
      }
    } else {
      // Joined an existing payment: nothing to undo; offer to look at it.
      undo.show(result.message, actionLabel: "View") { router.open(.transaction(id: result.transactionId)) }
    }
    close?()
  }
}

/// The camera, through `UIImagePickerController` (`NSCameraUsageDescription` is in the Info.plist).
/// Hands back the photo as JPEG bytes; `ReceiptEncoder` then sizes and strips it.
struct CameraPicker: UIViewControllerRepresentable {
  static var isAvailable: Bool { UIImagePickerController.isSourceTypeAvailable(.camera) }

  let onPhoto: (Data) -> Void
  @Environment(\.dismiss) private var dismiss

  func makeUIViewController(context: Context) -> UIImagePickerController {
    let picker = UIImagePickerController()
    picker.sourceType = .camera
    picker.cameraCaptureMode = .photo
    picker.delegate = context.coordinator
    return picker
  }

  func updateUIViewController(_ picker: UIImagePickerController, context: Context) {}

  func makeCoordinator() -> Coordinator { Coordinator(parent: self) }

  @MainActor
  final class Coordinator: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
    let parent: CameraPicker

    init(parent: CameraPicker) { self.parent = parent }

    func imagePickerController(
      _ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]
    ) {
      if let image = info[.originalImage] as? UIImage, let data = image.jpegData(compressionQuality: 0.95) {
        parent.onPhoto(data)
      }
      parent.dismiss()
    }

    func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
      parent.dismiss()
    }
  }
}

#Preview("Receipt") {
  NavigationStack { ReceiptForm() }
    .environment(AppServices.preview())
    .environment(Router())
    .environment(UndoCenter())
}

#Preview("Receipt, dark, largest text") {
  NavigationStack { ReceiptForm() }
    .environment(AppServices.preview())
    .environment(Router())
    .environment(UndoCenter())
    .preferredColorScheme(.dark)
    .dynamicTypeSize(.accessibility5)
}
