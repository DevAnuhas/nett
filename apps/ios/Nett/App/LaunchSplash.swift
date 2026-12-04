import NettKit
import SwiftUI

/// The launch splash (owner: "Mark + 'Nett' wordmark", "Brief animated mark"). Its first frame is
/// the static launch screen (`UILaunchScreen` in Config/Nett-Info.plist): the same `LaunchMark`
/// image at its own size, centred on the whole screen, on the same colour, so there is no jump. Then
/// the "Nett" wordmark eases in under the mark while the mark rises to keep the pair centred, and
/// the splash fades into the app. With Reduce Motion the wordmark is there from the first frame,
/// nothing moves and the splash cuts to the app. Stages and timing: `SplashModel` (NettKit).
struct LaunchSplash: View {
  let model: SplashModel
  /// Space between the mark and the wordmark, scaled with the text.
  @ScaledMetric(relativeTo: .largeTitle) private var gap: CGFloat = 12
  /// How far the mark rises as the wordmark comes in: half of the wordmark's line (41 pt at the
  /// default text size) and the gap, so the pair ends up centred. A scaled value, not a measured
  /// one: a measurement lands in a later, unanimated update and would make the mark jump.
  @ScaledMetric(relativeTo: .largeTitle) private var lift: CGFloat = 26.5

  var body: some View {
    // A value, not `self.gap`: the alignment guide's closure is Sendable.
    let spacing = gap
    ZStack {
      // The very colour set the launch screen names (`UIColorName` Palette/Page), so the first
      // frame is drawn from the same asset; `Color.palette.page` builds the light colour its own
      // way. The fade ends on the app's page colour.
      Color(.Palette.page)
      Image(.launchMark)
        .overlay(alignment: .bottom) {
          // Hangs under the mark without moving it: the overlay's bottom sits `gap` above its top.
          wordmark.alignmentGuide(.bottom) { $0[.top] - spacing }
        }
        .offset(y: isLifted ? -lift : 0)
    }
    .ignoresSafeArea()
    .opacity(model.stage == .leaving ? 0 : 1)
    .animation(animation, value: model.stage)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel("Nett")
    .accessibilityAddTraits(.isModal)
    .onAppear { model.start() }
    .task(id: model.nextDeadline) { await waitForNextStep() }
  }

  /// System font, so it follows Dynamic Type; never truncated.
  private var wordmark: some View {
    Text("Nett")
      .font(.largeTitle.weight(.bold))
      .foregroundStyle(Color.palette.textPrimary)
      .fixedSize()
      .opacity(model.showsWordmark ? 1 : 0)
      .offset(y: model.showsWordmark ? 0 : gap)
  }

  /// Once the wordmark shows, the mark rises to keep the pair centred. Never with Reduce Motion: the
  /// mark stays where the launch screen put it.
  private var isLifted: Bool { model.showsWordmark && !model.reduceMotion }

  private var animation: Animation? {
    guard !model.reduceMotion else { return nil }
    switch model.stage {
    case .revealing: return .smooth(duration: model.timing.reveal)
    case .leaving: return .easeInOut(duration: model.timing.fade)
    case .launch, .waiting, .finished: return nil
    }
  }

  /// Sleeps until the model's next deadline, then lets it move on. A new deadline cancels this.
  private func waitForNextStep() async {
    guard let deadline = model.nextDeadline else { return }
    try? await Task.sleep(for: .seconds(max(0, deadline.timeIntervalSinceNow)))
    guard !Task.isCancelled else { return }
    model.tick()
  }
}

#Preview("Splash") {
  LaunchSplash(model: SplashModel(reduceMotion: false))
}
#Preview("Splash, dark") {
  LaunchSplash(model: SplashModel(reduceMotion: false)).preferredColorScheme(.dark)
}
#Preview("Splash, Reduce Motion, largest text") {
  LaunchSplash(model: SplashModel(reduceMotion: true)).dynamicTypeSize(.accessibility5)
}
