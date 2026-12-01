import PDFKit
import SwiftUI
import UIKit
import WebKit

// The viewer's drawing pieces, shared by the attachment viewer and the Files pane: code with line
// numbers (scrolling sideways inside itself unless wrapped), an image that zooms and pans, a PDF
// (PDFKit), and an HTML page in a sandboxed web view.

// MARK: - Code

struct CodeLinesView: View {
    let lines: [String]
    var wrap = false
    var commented: Set<Int> = []
    var selected: ClosedRange<Int>?
    var onTapLine: ((Int) -> Void)?

    private var gutter: CGFloat { CGFloat(max(2, String(lines.count).count)) * 8 + 10 }

    var body: some View {
        ScrollView(wrap ? .vertical : [.vertical, .horizontal]) {
            Group {
                if lines.count > 4000 {
                    LazyVStack(alignment: .leading, spacing: 0) { rows }
                } else {
                    VStack(alignment: .leading, spacing: 0) { rows }
                }
            }
            .padding(.vertical, 8)
        }
        .background(MB.sunken)
        .accessibilityIdentifier("code-view")
    }

    @ViewBuilder private var rows: some View {
        ForEach(lines.indices, id: \.self) { i in
            row(i + 1, lines[i])
        }
    }

    private func row(_ n: Int, _ line: String) -> some View {
        let isSelected = selected?.contains(n) ?? false
        let isCommented = commented.contains(n)
        return HStack(alignment: .firstTextBaseline, spacing: 0) {
            Text(verbatim: "\(n)")
                .font(MBFont.mono)
                .foregroundStyle(isSelected ? MB.wait : MB.faint)
                .frame(width: gutter, alignment: .trailing)
                .padding(.trailing, 12)
            Text(verbatim: line.isEmpty ? " " : line)
                .font(MBFont.mono)
                .foregroundStyle(MB.fg2)
                .fixedSize(horizontal: !wrap, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.trailing, 14)
        .padding(.vertical, 1.5)
        .frame(minHeight: 22)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(isSelected ? MB.wait.opacity(0.16) : isCommented ? MB.work.opacity(0.12) : .clear)
        .contentShape(Rectangle())
        .onTapGesture { onTapLine?(n) }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Line \(n)")
        .accessibilityValue(line + (isCommented ? ", commented" : "") + (isSelected ? ", picked" : ""))
        .accessibilityAddTraits(onTapLine != nil ? .isButton : [])
        .accessibilityAddTraits(isSelected ? .isSelected : [])
        .accessibilityHint(onTapLine != nil ? "Picks the line to comment on; pick another to comment on the lines between" : "")
    }
}

// MARK: - Image

/// An image that fits, zooms (pinch, double tap) and pans; `actual` shows it at its own size.
struct ZoomableImage: UIViewRepresentable {
    let image: UIImage
    @Binding var actual: Bool

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> ZoomScrollView {
        let v = ZoomScrollView()
        v.delegate = context.coordinator
        v.showsVerticalScrollIndicator = true
        v.showsHorizontalScrollIndicator = true
        v.bouncesZoom = true
        v.decelerationRate = .fast
        v.imageView.image = image
        v.imageView.accessibilityIgnoresInvertColors = true
        let tap = UITapGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.doubleTap(_:)))
        tap.numberOfTapsRequired = 2
        v.addGestureRecognizer(tap)
        return v
    }

    func updateUIView(_ v: ZoomScrollView, context: Context) {
        context.coordinator.parent = self
        if v.imageView.image !== image {
            v.imageView.image = image
            v.configured = false
            v.setNeedsLayout()
        }
        if v.actual != actual {
            v.actual = actual
            v.applyZoom(animated: true)
        }
    }

    final class Coordinator: NSObject, UIScrollViewDelegate {
        var parent: ZoomableImage
        init(_ p: ZoomableImage) { parent = p }
        func viewForZooming(in scrollView: UIScrollView) -> UIView? { (scrollView as? ZoomScrollView)?.imageView }
        func scrollViewDidZoom(_ scrollView: UIScrollView) { (scrollView as? ZoomScrollView)?.center() }
        @objc func doubleTap(_ g: UITapGestureRecognizer) {
            let next = !parent.actual
            parent.actual = next
        }
    }
}

final class ZoomScrollView: UIScrollView {
    let imageView = UIImageView()
    var configured = false
    var actual = false
    private var lastSize: CGSize = .zero

    override init(frame: CGRect) {
        super.init(frame: frame)
        addSubview(imageView)
        contentInsetAdjustmentBehavior = .never
    }

    required init?(coder: NSCoder) { fatalError() }

    private var fitScale: CGFloat {
        guard let img = imageView.image, img.size.width > 0, img.size.height > 0, bounds.width > 0 else { return 1 }
        return min(bounds.width / img.size.width, bounds.height / img.size.height, 1)
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        guard let img = imageView.image else { return }
        if !configured || bounds.size != lastSize {
            configured = true
            lastSize = bounds.size
            zoomScale = 1
            imageView.frame = CGRect(origin: .zero, size: img.size)
            contentSize = img.size
            minimumZoomScale = fitScale
            maximumZoomScale = max(4, fitScale * 8)
            applyZoom(animated: false)
        }
        center()
    }

    func applyZoom(animated: Bool) {
        setZoomScale(actual ? 1 : fitScale, animated: animated)
        center()
    }

    func center() {
        let w = max(0, (bounds.width - contentSize.width) / 2)
        let h = max(0, (bounds.height - contentSize.height) / 2)
        contentInset = UIEdgeInsets(top: h, left: w, bottom: h, right: w)
    }
}

// MARK: - PDF

struct PDFKitView: UIViewRepresentable {
    let data: Data

    func makeUIView(context: Context) -> PDFView {
        let v = PDFView()
        v.autoScales = true
        v.displayMode = .singlePageContinuous
        v.displayDirection = .vertical
        v.backgroundColor = UIColor(MB.sunken)
        v.document = PDFDocument(data: data)
        v.accessibilityIdentifier = "pdf-view"
        return v
    }

    func updateUIView(_ v: PDFView, context: Context) {
        if v.document?.dataRepresentation() != data, let d = PDFDocument(data: data) { v.document = d }
    }
}

// MARK: - HTML

/// An attached HTML page, sandboxed as the web's iframe is (sandbox="allow-scripts allow-modals"): its own
/// non-persistent website data (no device cookie, so it cannot call minbox's API), no network from its
/// scripts (Content-Security-Policy connect-src 'none', as the server sends for the page's folder), links
/// out of the page open in Safari. Interact: the page works as written. Annotate: a tap marks an element
/// and comments on it (the web's ANNOTATE_SCRIPT, in a content world of its own so the page cannot reach it).
struct HTMLPageView: UIViewRepresentable {
    let html: String
    let baseURL: URL?
    let annotate: Bool
    let onPin: (_ tag: String, _ text: String) -> Void

    static let world = WKContentWorld.world(name: "minbox-annotate")

    static let script = """
    (function(){var on=false,last=null;function mark(el){if(last)last.style.outline=last.__o||'';last=el;if(el){el.__o=el.style.outline;el.style.outline='2px solid #f2b14a'}}
    window.__mbAnnotate=function(v){on=!!v;if(!on)mark(null)};
    document.addEventListener('touchstart',function(e){if(on)mark(e.target)},{capture:true,passive:true});
    document.addEventListener('click',function(e){if(!on)return;e.preventDefault();e.stopPropagation();var el=e.target;mark(el);
    window.webkit.messageHandlers.mbPin.postMessage({tag:el.tagName.toLowerCase(),text:(el.innerText||el.textContent||'').replace(/\\s+/g,' ').trim().slice(0,200)})},true);})()
    """

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> WKWebView {
        let cfg = WKWebViewConfiguration()
        cfg.websiteDataStore = .nonPersistent()
        cfg.defaultWebpagePreferences.allowsContentJavaScript = true
        cfg.preferences.javaScriptCanOpenWindowsAutomatically = false
        cfg.allowsInlineMediaPlayback = true
        let ucc = WKUserContentController()
        ucc.addUserScript(WKUserScript(source: Self.script, injectionTime: .atDocumentEnd, forMainFrameOnly: true, in: Self.world))
        ucc.add(context.coordinator, contentWorld: Self.world, name: "mbPin")
        cfg.userContentController = ucc
        let v = WKWebView(frame: .zero, configuration: cfg)
        v.navigationDelegate = context.coordinator
        v.uiDelegate = context.coordinator
        v.isOpaque = false
        v.backgroundColor = .white
        v.accessibilityIdentifier = "html-view"
        context.coordinator.load(v, html: html)
        return v
    }

    func updateUIView(_ v: WKWebView, context: Context) {
        context.coordinator.parent = self
        if context.coordinator.loaded != html { context.coordinator.load(v, html: html) }
        context.coordinator.setAnnotate(v, annotate)
    }

    static func dismantleUIView(_ v: WKWebView, coordinator: Coordinator) {
        v.configuration.userContentController.removeAllScriptMessageHandlers()
    }

    /// The document with the Content-Security-Policy that keeps its scripts off the network.
    static func sandboxed(_ html: String) -> String {
        let meta = #"<meta http-equiv="Content-Security-Policy" content="connect-src 'none'">"#
        if let r = html.range(of: #"<head(\s[^>]*)?>"#, options: [.regularExpression, .caseInsensitive]) {
            return html.replacingCharacters(in: r.upperBound..<r.upperBound, with: meta)
        }
        if let r = html.range(of: #"<html(\s[^>]*)?>"#, options: [.regularExpression, .caseInsensitive]) {
            return html.replacingCharacters(in: r.upperBound..<r.upperBound, with: "<head>\(meta)</head>")
        }
        return meta + html
    }

    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
        var parent: HTMLPageView
        var loaded: String?
        private var annotateOn: Bool?
        init(_ p: HTMLPageView) { parent = p }

        func load(_ v: WKWebView, html: String) {
            loaded = html
            annotateOn = nil
            v.loadHTMLString(HTMLPageView.sandboxed(html), baseURL: parent.baseURL)
        }

        func setAnnotate(_ v: WKWebView, _ on: Bool) {
            guard annotateOn != on else { return }
            annotateOn = on
            v.evaluateJavaScript("window.__mbAnnotate && window.__mbAnnotate(\(on))", in: nil, in: HTMLPageView.world, completionHandler: nil)
        }

        func webView(_ v: WKWebView, didFinish navigation: WKNavigation!) {
            let on = annotateOn ?? parent.annotate
            annotateOn = nil
            setAnnotate(v, on)
        }

        func webView(_ v: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
            // The page itself and its frames load; a link out of it opens in Safari (never in place).
            if action.navigationType == .linkActivated, let url = action.request.url, ["http", "https", "mailto"].contains(url.scheme ?? "") {
                decisionHandler(.cancel)
                UIApplication.shared.open(url)
                return
            }
            if action.navigationType == .other || action.targetFrame?.isMainFrame == false {
                decisionHandler(.allow)
                return
            }
            decisionHandler(.cancel)
        }

        func webView(_ v: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
            if let url = action.request.url, ["http", "https"].contains(url.scheme ?? "") { UIApplication.shared.open(url) }
            return nil
        }

        func userContentController(_ c: WKUserContentController, didReceive message: WKScriptMessage) {
            guard let body = message.body as? [String: Any] else { return }
            parent.onPin(body["tag"] as? String ?? "", body["text"] as? String ?? "")
        }
    }
}
