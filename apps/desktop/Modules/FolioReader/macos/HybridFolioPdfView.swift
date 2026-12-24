internal import AppKit
internal import Foundation
internal import NitroModules
internal import NitroUIRenderer
internal import PDFKit

final class HybridFolioPdfView: HybridNativeFolioPdfViewSpec {
  typealias AllowedChildrenType = Never

  let view: ReaderHostView<PDFView>
  let layoutNode: LayoutNode
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  private let pdfView: PDFView
  private var onProgressChangeListener: (any Callback<PdfProgressEvent, Void>)?
  private var pageObserver: NSObjectProtocol?
  private var loadTask: URLSessionDataTask?
  private var loadedUrl: String = ""
  private var suppressPageNotification: Bool = false

  var url: String = "" {
    didSet {
      guard url != oldValue else { return }
      loadDocumentIfNeeded()
    }
  }

  var page: Double = 1 {
    didSet {
      guard page != oldValue else { return }
      navigateToRequestedPage()
    }
  }

  var scaleFactor: Double = 1.0 {
    didSet {
      guard scaleFactor != oldValue else { return }
      applyScaleFactor()
    }
  }

  override init() throws {
    let nativePdfView = PDFView(frame: .zero)
    nativePdfView.displayMode = .singlePageContinuous
    nativePdfView.displaysPageBreaks = true
    nativePdfView.autoScales = false
    nativePdfView.scaleFactor = 1.0
    nativePdfView.minScaleFactor = 0.5
    nativePdfView.maxScaleFactor = 3.0
    nativePdfView.backgroundColor = .windowBackgroundColor

    self.pdfView = nativePdfView
    self.view = ReaderHostView(contentView: nativePdfView)
    self.layoutNode = LayoutNode()
    try super.init()

    self.pageObserver = NotificationCenter.default.addObserver(
      forName: .PDFViewPageChanged,
      object: nativePdfView,
      queue: .main
    ) { [weak self] _ in
      self?.handlePageChanged()
    }
  }

  deinit {
    dispose()
  }

  func setOnProgressChange(listener: (any Callback<PdfProgressEvent, Void>)?) throws {
    onProgressChangeListener = listener
  }

  func dispose() {
    onProgressChangeListener = nil
    loadTask?.cancel()
    loadTask = nil
    let observer = pageObserver
    pageObserver = nil
    let host = view
    let pdf = pdfView
    ReaderMainThread.run {
      withExtendedLifetime(host) {
        if let observer {
          NotificationCenter.default.removeObserver(observer)
        }
        pdf.document = nil
      }
    }
  }

  private func loadDocumentIfNeeded() {
    let trimmed = url.trimmingCharacters(in: .whitespacesAndNewlines)
    loadTask?.cancel()
    loadTask = nil

    guard !trimmed.isEmpty,
          let parsedUrl = URL(string: trimmed),
          ReaderURLPolicy.isAllowedDaemonURL(parsedUrl)
    else {
      loadedUrl = ""
      pdfView.document = nil
      return
    }

    guard trimmed != loadedUrl else { return }
    let requestedUrl = trimmed

    let task = URLSession.shared.dataTask(with: parsedUrl) { [weak self] data, response, error in
      guard error == nil, let data, !data.isEmpty else {
        return
      }
      if let httpResponse = response as? HTTPURLResponse,
         !(200 ... 299).contains(httpResponse.statusCode)
      {
        return
      }
      guard let document = PDFDocument(data: data) else {
        return
      }

      DispatchQueue.main.async { [weak self] in
        guard let self, self.url.trimmingCharacters(in: .whitespacesAndNewlines) == requestedUrl else {
          return
        }
        self.loadedUrl = requestedUrl
        self.suppressPageNotification = true
        self.pdfView.document = document
        self.applyScaleFactor()
        self.navigateToRequestedPageInternal()
        self.suppressPageNotification = false
        self.emitCurrentProgress()
      }
    }
    loadTask = task
    task.resume()
  }

  private func applyScaleFactor() {
    guard scaleFactor.isFinite else { return }
    let clamped = min(3.0, max(0.5, scaleFactor))
    pdfView.autoScales = false
    pdfView.scaleFactor = CGFloat(clamped)
  }

  private func navigateToRequestedPage() {
    suppressPageNotification = true
    navigateToRequestedPageInternal()
    suppressPageNotification = false
  }

  private func navigateToRequestedPageInternal() {
    guard let document = pdfView.document, document.pageCount > 0 else {
      return
    }
    let requestedPage = page.isFinite ? Int(page.rounded(.towardZero)) : 1
    let clampedPage = min(document.pageCount, max(1, requestedPage))
    let targetIndex = clampedPage - 1

    if let currentPage = pdfView.currentPage,
       document.index(for: currentPage) == targetIndex
    {
      return
    }

    if let destinationPage = document.page(at: targetIndex) {
      pdfView.go(to: destinationPage)
    }
  }

  private func handlePageChanged() {
    guard !suppressPageNotification else { return }
    emitCurrentProgress()
  }

  private func emitCurrentProgress() {
    guard let document = pdfView.document, document.pageCount > 0 else {
      return
    }
    let pageCount = document.pageCount
    let currentIndex = pdfView.currentPage.map { document.index(for: $0) } ?? 0
    let currentPage = min(pageCount, max(1, currentIndex + 1))
    let percent = (Double(currentPage) / Double(pageCount)) * 100.0
    let roundedPercent = (percent * 10.0).rounded() / 10.0

    guard let listener = onProgressChangeListener else { return }
    let event = PdfProgressEvent(
      page: Double(currentPage),
      pageCount: Double(pageCount),
      percent: roundedPercent
    )
    do {
      try listener.callSync(event)
    } catch {
      // Ignore JS callback delivery errors during teardown.
    }
  }
}
