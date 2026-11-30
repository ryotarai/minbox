import SwiftUI
import UIKit

// The New message sheet's words: a UITextView, because SwiftUI's TextField does not say when an input
// method (Japanese, Chinese, Korean…) has marked text still being composed. minbox must not pick an
// agent from half-composed words (web: compositionstart / compositionend), so the view reports it.
// Dynamic Type, the app's ink, a placeholder, and the keyboard up when it appears.

struct ComposeTextView: UIViewRepresentable {
    @Binding var text: String
    var placeholder: String
    var focusOnAppear = true
    var onComposing: (Bool) -> Void = { _ in }
    var accessibilityLabel = "Message"
    var identifier = "new-body"

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> UITextView {
        let v = PlaceholderTextView()
        v.delegate = context.coordinator
        v.font = .preferredFont(forTextStyle: .body)
        v.adjustsFontForContentSizeCategory = true
        v.textColor = UIColor(MB.fg)
        v.tintColor = UIColor(MB.fg)
        v.backgroundColor = .clear
        v.textContainerInset = UIEdgeInsets(top: 10, left: 0, bottom: 10, right: 0)
        v.textContainer.lineFragmentPadding = 0
        v.placeholder = placeholder
        v.placeholderColor = UIColor(MB.faint)
        v.text = text
        v.accessibilityLabel = accessibilityLabel
        v.accessibilityIdentifier = identifier
        v.keyboardDismissMode = .interactive
        v.alwaysBounceVertical = true
        if focusOnAppear {
            DispatchQueue.main.async { v.becomeFirstResponder() }
        }
        return v
    }

    func updateUIView(_ v: UITextView, context: Context) {
        context.coordinator.parent = self
        // Never over marked text: the input method owns it until it commits.
        if v.markedTextRange == nil, v.text != text {
            v.text = text
            (v as? PlaceholderTextView)?.refresh()
        }
    }

    final class Coordinator: NSObject, UITextViewDelegate {
        var parent: ComposeTextView
        init(_ p: ComposeTextView) { parent = p }

        func textViewDidChange(_ v: UITextView) {
            // While marked, the words change but minbox is not asked (onComposing true first).
            let marked = v.markedTextRange != nil
            if marked { parent.onComposing(true) }
            parent.text = v.text
            if !marked { parent.onComposing(false) }
            (v as? PlaceholderTextView)?.refresh()
        }

        func textViewDidChangeSelection(_ v: UITextView) {
            // Committing marked text may only move the selection.
            parent.onComposing(v.markedTextRange != nil)
        }
    }
}

/// A UITextView with a placeholder label (UITextView has none).
final class PlaceholderTextView: UITextView {
    private let label = UILabel()

    var placeholder: String = "" {
        didSet { label.text = placeholder }
    }

    var placeholderColor: UIColor = .placeholderText {
        didSet { label.textColor = placeholderColor }
    }

    override init(frame: CGRect, textContainer: NSTextContainer?) {
        super.init(frame: frame, textContainer: textContainer)
        label.numberOfLines = 0
        label.font = .preferredFont(forTextStyle: .body)
        label.adjustsFontForContentSizeCategory = true
        label.isAccessibilityElement = false
        label.translatesAutoresizingMaskIntoConstraints = false
        addSubview(label)
        NSLayoutConstraint.activate([
            label.leadingAnchor.constraint(equalTo: frameLayoutGuide.leadingAnchor),
            label.trailingAnchor.constraint(equalTo: frameLayoutGuide.trailingAnchor),
            label.topAnchor.constraint(equalTo: frameLayoutGuide.topAnchor, constant: 10),
        ])
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    func refresh() { label.isHidden = !text.isEmpty }

    override var text: String! {
        didSet { refresh() }
    }
}
