public import AppKit
internal import Foundation
internal import NitroUIRenderer

/// Flipped container hosting an AppKit reader view (`PDFView` or `WKWebView`)
/// inside NitroUI's layout tree.
final class ReaderHostView<Content: NSView>: FlippedView {
  let contentView: Content

  init(contentView: Content) {
    self.contentView = contentView
    super.init(frame: .zero)
    layer?.masksToBounds = true
    contentView.frame = bounds
    contentView.autoresizingMask = [.width, .height]
    addSubview(contentView)
  }

  override func isAccessibilityElement() -> Bool {
    return false
  }

  override func layout() {
    super.layout()
    if contentView.frame != bounds {
      contentView.frame = bounds
    }
  }
}

enum ReaderURLPolicy {
  /// Only allow local Folio daemon URLs (`http://127.0.0.1:...` or `http://localhost:...`).
  static func isAllowedDaemonURL(_ url: URL) -> Bool {
    guard let scheme = url.scheme?.lowercased() else {
      return false
    }
    if scheme == "about" {
      return url.absoluteString.lowercased() == "about:blank"
    }
    guard scheme == "http" else {
      return false
    }
    guard let host = url.host?.lowercased() else {
      return false
    }
    return host == "127.0.0.1" || host == "localhost"
  }
}

enum ReaderMainThread {
  static func run(_ body: @escaping () -> Void) {
    if Thread.isMainThread {
      body()
    } else {
      DispatchQueue.main.async(execute: body)
    }
  }
}
