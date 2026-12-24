internal import AppKit
internal import Foundation
internal import NitroModules
internal import NitroUIRenderer
internal import WebKit

private let folioProgressHandlerName = "folioReaderProgress"

private let folioReaderBridgeScript = """
(() => {
  if (window.__folioReaderBridgeInstalled) return;
  window.__folioReaderBridgeInstalled = true;

  const styleId = "folio-reader-injected-style";
  let styleEl = document.getElementById(styleId);
  if (!styleEl) {
    styleEl = document.createElement("style");
    styleEl.id = styleId;
    styleEl.textContent = `
      :root {
        --folio-bg: #ffffff;
        --folio-fg: #1d1d1f;
        --folio-link: #0066cc;
        --folio-font-size: 18px;
      }
      @media (prefers-color-scheme: dark) {
        :root[data-folio-theme="system"] {
          --folio-bg: #1c1c1e;
          --folio-fg: #ececf0;
          --folio-link: #66b2ff;
        }
      }
      :root[data-folio-theme="light"] {
        --folio-bg: #ffffff;
        --folio-fg: #1d1d1f;
        --folio-link: #0066cc;
      }
      :root[data-folio-theme="sepia"] {
        --folio-bg: #f6efe2;
        --folio-fg: #3b2f23;
        --folio-link: #8b5a2b;
      }
      :root[data-folio-theme="dark"] {
        --folio-bg: #1c1c1e;
        --folio-fg: #ececf0;
        --folio-link: #66b2ff;
      }
      html, body {
        background-color: var(--folio-bg) !important;
        color: var(--folio-fg) !important;
        font-size: var(--folio-font-size) !important;
        line-height: 1.65 !important;
        margin: 0 !important;
        padding: 0 !important;
        -webkit-font-smoothing: antialiased;
      }
      body {
        max-width: 740px !important;
        margin: 0 auto !important;
        padding: 28px 36px 88px 36px !important;
        box-sizing: border-box !important;
        word-wrap: break-word;
      }
      p, li, div, span, blockquote, td, th, h1, h2, h3, h4, h5, h6 {
        color: inherit !important;
      }
      a {
        color: var(--folio-link) !important;
      }
      img, svg, video {
        max-width: 100% !important;
        height: auto !important;
      }
      pre, code {
        white-space: pre-wrap !important;
        word-break: break-word !important;
      }
    `;
    (document.head || document.documentElement).appendChild(styleEl);
  }

  window.__folioApplyPrefs = function(theme, fontSize) {
    const root = document.documentElement;
    if (root) {
      root.setAttribute("data-folio-theme", theme || "system");
      const clampedSize = Math.min(28, Math.max(14, Number(fontSize) || 18));
      root.style.setProperty("--folio-font-size", clampedSize + "px");
    }
  };

  let suppressScrollUntil = 0;

  window.__folioRestoreScroll = function(ratio) {
    const clamped = Math.min(1, Math.max(0, Number(ratio) || 0));
    const maxScroll = Math.max(
      0,
      (document.documentElement.scrollHeight || document.body.scrollHeight || 0) - window.innerHeight
    );
    suppressScrollUntil = Date.now() + 250;
    window.scrollTo(0, Math.round(maxScroll * clamped));
  };

  let scrollTimer = null;
  function postScrollRatio() {
    if (Date.now() < suppressScrollUntil) return;
    const docHeight = Math.max(
      document.documentElement ? document.documentElement.scrollHeight : 0,
      document.body ? document.body.scrollHeight : 0
    );
    const maxScroll = Math.max(0, docHeight - window.innerHeight);
    const ratio = maxScroll > 0 ? Math.min(1, Math.max(0, window.scrollY / maxScroll)) : 1;
    try {
      if (
        window.webkit &&
        window.webkit.messageHandlers &&
        window.webkit.messageHandlers.folioReaderProgress
      ) {
        window.webkit.messageHandlers.folioReaderProgress.postMessage({
          scrollRatio: ratio
        });
      }
    } catch (_err) {}
  }

  window.addEventListener("scroll", () => {
    if (scrollTimer !== null) return;
    scrollTimer = setTimeout(() => {
      scrollTimer = null;
      postScrollRatio();
    }, 120);
  }, { passive: true });
})();
"""

/// Weak proxy for `WKScriptMessageHandler` to prevent retain cycles between
/// `WKUserContentController` and `HybridFolioEpubView`.
private final class EpubScriptMessageProxy: NSObject, WKScriptMessageHandler {
  weak var owner: HybridFolioEpubView?

  init(owner: HybridFolioEpubView) {
    self.owner = owner
  }

  func userContentController(
    _ userContentController: WKUserContentController,
    didReceive message: WKScriptMessage
  ) {
    guard message.name == folioProgressHandlerName,
          let dict = message.body as? [String: Any],
          let rawRatio = dict["scrollRatio"] as? Double,
          rawRatio.isFinite
    else {
      return
    }
    let clamped = min(1.0, max(0.0, rawRatio))
    owner?.handleScrollProgress(clamped)
  }
}

/// Weak proxy for `WKNavigationDelegate` enforcing local-daemon-only navigation
/// and disabling untrusted content JavaScript.
private final class EpubNavigationProxy: NSObject, WKNavigationDelegate {
  weak var owner: HybridFolioEpubView?

  init(owner: HybridFolioEpubView) {
    self.owner = owner
  }

  func webView(
    _ webView: WKWebView,
    decidePolicyFor navigationAction: WKNavigationAction,
    preferences: WKWebpagePreferences,
    decisionHandler: @escaping (WKNavigationActionPolicy, WKWebpagePreferences) -> Void
  ) {
    // Block all untrusted EPUB content JavaScript; Folio's own WKUserScript runs in `.defaultClient`.
    preferences.allowsContentJavaScript = false

    guard let targetUrl = navigationAction.request.url,
          ReaderURLPolicy.isAllowedDaemonURL(targetUrl)
    else {
      decisionHandler(.cancel, preferences)
      return
    }
    decisionHandler(.allow, preferences)
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    owner?.handleNavigationFinished()
  }
}

final class HybridFolioEpubView: HybridNativeFolioEpubViewSpec {
  typealias AllowedChildrenType = Never

  let view: ReaderHostView<WKWebView>
  let layoutNode: LayoutNode
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  private let webView: WKWebView
  private let userContentController: WKUserContentController
  private var messageProxy: EpubScriptMessageProxy?
  private var navigationProxy: EpubNavigationProxy?
  private var onScrollProgressListener: (any Callback<EpubScrollEvent, Void>)?
  private var loadedUrl: String = ""
  private var pendingInitialScroll: Bool = false

  var url: String = "" {
    didSet {
      guard url != oldValue else { return }
      loadChapterIfNeeded()
    }
  }

  var theme: EpubReaderTheme = .system {
    didSet {
      guard theme != oldValue else { return }
      applyTypographyPrefs()
    }
  }

  var fontSize: Double = 18 {
    didSet {
      guard fontSize != oldValue else { return }
      applyTypographyPrefs()
    }
  }

  var initialScrollRatio: Double = 0 {
    didSet {
      guard initialScrollRatio != oldValue else { return }
      if initialScrollRatio.isFinite && initialScrollRatio > 0 {
        pendingInitialScroll = true
      }
    }
  }

  override init() throws {
    let contentController = WKUserContentController()
    let userScript = WKUserScript(
      source: folioReaderBridgeScript,
      injectionTime: .atDocumentEnd,
      forMainFrameOnly: true,
      in: .defaultClient
    )
    contentController.addUserScript(userScript)

    let configuration = WKWebViewConfiguration()
    configuration.userContentController = contentController
    configuration.websiteDataStore = .nonPersistent()

    let nativeWebView = WKWebView(frame: .zero, configuration: configuration)
    nativeWebView.setValue(false, forKey: "drawsBackground")

    self.webView = nativeWebView
    self.userContentController = contentController
    self.view = ReaderHostView(contentView: nativeWebView)
    self.layoutNode = LayoutNode()
    try super.init()

    let msgProxy = EpubScriptMessageProxy(owner: self)
    let navProxy = EpubNavigationProxy(owner: self)
    self.messageProxy = msgProxy
    self.navigationProxy = navProxy

    contentController.add(msgProxy, contentWorld: .defaultClient, name: folioProgressHandlerName)
    nativeWebView.navigationDelegate = navProxy
  }

  deinit {
    dispose()
  }

  func setOnScrollProgress(listener: (any Callback<EpubScrollEvent, Void>)?) throws {
    onScrollProgressListener = listener
  }

  func dispose() {
    onScrollProgressListener = nil
    messageProxy?.owner = nil
    navigationProxy?.owner = nil
    let controller = userContentController
    let wv = webView
    let host = view
    ReaderMainThread.run {
      withExtendedLifetime(host) {
        controller.removeScriptMessageHandler(
          forName: folioProgressHandlerName,
          contentWorld: .defaultClient
        )
        wv.navigationDelegate = nil
        wv.stopLoading()
      }
    }
  }

  private func loadChapterIfNeeded() {
    let trimmed = url.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty,
          let parsedUrl = URL(string: trimmed),
          ReaderURLPolicy.isAllowedDaemonURL(parsedUrl)
    else {
      loadedUrl = ""
      webView.loadHTMLString("", baseURL: nil)
      return
    }

    guard trimmed != loadedUrl else { return }
    loadedUrl = trimmed
    pendingInitialScroll = true
    webView.load(URLRequest(url: parsedUrl))
  }

  fileprivate func handleNavigationFinished() {
    applyTypographyPrefs()
    if pendingInitialScroll {
      pendingInitialScroll = false
      let clamped = initialScrollRatio.isFinite ? min(1.0, max(0.0, initialScrollRatio)) : 0.0
      if clamped > 0 {
        let js = "window.__folioRestoreScroll && window.__folioRestoreScroll(\(clamped));"
        webView.evaluateJavaScript(js, in: nil, in: .defaultClient, completionHandler: nil)
      }
    }
  }

  private func applyTypographyPrefs() {
    let themeName: String
    switch theme {
    case .system:
      themeName = "system"
    case .light:
      themeName = "light"
    case .sepia:
      themeName = "sepia"
    case .dark:
      themeName = "dark"
    }
    let clampedSize = fontSize.isFinite ? min(28.0, max(14.0, fontSize)) : 18.0
    let js = "window.__folioApplyPrefs && window.__folioApplyPrefs('\(themeName)', \(clampedSize));"
    webView.evaluateJavaScript(js, in: nil, in: .defaultClient, completionHandler: nil)
  }

  fileprivate func handleScrollProgress(_ scrollRatio: Double) {
    guard let listener = onScrollProgressListener else { return }
    let event = EpubScrollEvent(scrollRatio: scrollRatio)
    do {
      try listener.callSync(event)
    } catch {
      // Ignore JS callback delivery errors during teardown.
    }
  }
}
