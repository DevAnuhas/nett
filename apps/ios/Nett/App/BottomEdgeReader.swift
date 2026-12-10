import NettKit
import SwiftUI
import UIKit

/// The two facts the floating tab bar is placed by, read from UIKit, where they are unambiguous:
/// the window's bottom inset (the Home indicator's, or 0; a window's safe area never includes the
/// keyboard) and how far up the screen a keyboard reaches (`keyboardLayoutGuide`, which follows the
/// keyboard of any field in this window, a sheet's included).
///
/// SwiftUI's view insets can't tell the two apart: a view that ignores the keyboard extends its
/// frame under it, so its inset grows by the keyboard's height. Placing the bar from such an inset
/// put it in the middle of the screen whenever a keyboard was up (hosted UI test, 9 Dec 2026), the
/// owner's "the navbar jumps to the middle" (`MainTabBarLayout.BottomEdge`).
struct BottomEdgeReader: UIViewRepresentable {
  let report: (MainTabBarLayout.BottomEdge) -> Void

  func makeUIView(context: Context) -> BottomEdgeReaderView {
    let view = BottomEdgeReaderView()
    view.report = report
    return view
  }

  func updateUIView(_ view: BottomEdgeReaderView, context: Context) {
    view.report = report
  }
}

/// Spans the screen; tracks the keyboard through its layout guide and reports when the window's
/// inset changes or a keyboard comes or goes. A keyboard dragged down moves every frame; those
/// frames are not reports (`BottomEdge` keeps only the two facts the bar is placed by).
final class BottomEdgeReaderView: UIView {
  var report: ((MainTabBarLayout.BottomEdge) -> Void)?
  private var reported: MainTabBarLayout.BottomEdge?
  /// Pinned to the keyboard's layout guide, so this view lays out again whenever the keyboard moves.
  private let keyboardProbe = UIView()

  override init(frame: CGRect) {
    super.init(frame: frame)
    isUserInteractionEnabled = false
    isAccessibilityElement = false
    keyboardLayoutGuide.followsUndockedKeyboard = false
    keyboardProbe.translatesAutoresizingMaskIntoConstraints = false
    keyboardProbe.isHidden = true
    addSubview(keyboardProbe)
    NSLayoutConstraint.activate([
      keyboardProbe.leadingAnchor.constraint(equalTo: leadingAnchor),
      keyboardProbe.widthAnchor.constraint(equalToConstant: 1),
      keyboardProbe.topAnchor.constraint(equalTo: keyboardLayoutGuide.topAnchor),
      keyboardProbe.bottomAnchor.constraint(equalTo: keyboardLayoutGuide.bottomAnchor),
    ])
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    setNeedsLayout()
  }

  override func safeAreaInsetsDidChange() {
    super.safeAreaInsetsDidChange()
    setNeedsLayout()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    guard let window else { return }
    let keyboardTop = convert(keyboardLayoutGuide.layoutFrame, to: window).minY
    let edge = MainTabBarLayout.BottomEdge(
      windowInset: window.safeAreaInsets.bottom, screenBottom: window.bounds.maxY, keyboardTop: keyboardTop)
    // Equal unless the inset changed or a keyboard came or went.
    guard edge != reported else { return }
    reported = edge
    // After this layout pass: SwiftUI state must not change while its views are being laid out.
    DispatchQueue.main.async { [weak self] in self?.report?(edge) }
  }
}
