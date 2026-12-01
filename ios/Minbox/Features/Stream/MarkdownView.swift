import SwiftUI
import UIKit

// An agent's Markdown drawn natively (Core/Logic/Markdown.swift parses it): inline marks as Text, code
// blocks and tables scrolling sideways inside themselves (the message history never scrolls
// horizontally), lists with their nesting and task marks, quotes on a well, headings by weight, images
// as cards that open the basic viewer. Links open in place: minbox ids in the app, the rest in Safari.

/// Names minbox ids in links (a task's title, an agent's name); nil keeps the generic word.
struct RefLabelerKey: EnvironmentKey {
    static let defaultValue: @Sendable (String, RefKind) -> String? = { _, _ in nil }
}

extension EnvironmentValues {
    var refLabeler: @Sendable (String, RefKind) -> String? {
        get { self[RefLabelerKey.self] }
        set { self[RefLabelerKey.self] = newValue }
    }

    /// Where the viewer finds a Markdown file's images (relative to its folder): set, images draw in
    /// place instead of as cards.
    @Entry var mdImageLoader: (@Sendable (String) async -> UIImage?)? = nil
}

/// An image a Markdown file shows, drawn in place (the viewer), at most its own width.
struct MDLoadedImage: View {
    let alt: String
    let source: String
    let loader: @Sendable (String) async -> UIImage?
    @State private var image: UIImage?
    @State private var failed = false

    var body: some View {
        Group {
            if let image {
                Image(uiImage: image)
                    .resizable()
                    .scaledToFit()
                    .frame(maxWidth: min(image.size.width, 720), alignment: .leading)
                    .clipShape(RoundedRectangle(cornerRadius: MB.radiusRow, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: MB.radiusRow, style: .continuous).strokeBorder(MB.line))
                    .accessibilityLabel(alt.isEmpty ? "Image" : alt)
            } else if failed {
                FileCardLabel(symbol: "photo", title: alt.isEmpty ? (source as NSString).lastPathComponent : alt, detail: "Image not available")
            } else {
                RoundedRectangle(cornerRadius: MB.radiusRow, style: .continuous).fill(MB.sunken).frame(height: 120)
                    .overlay(ProgressView())
                    .accessibilityLabel("Loading image")
            }
        }
        .task(id: source) {
            if let i = await loader(source) { image = i } else { failed = true }
        }
    }
}

struct MarkdownView: View {
    let blocks: [MDBlock]
    var font: Font = MBFont.body
    /// An image's source was tapped.
    var onImage: (String) -> Void = { _ in }

    init(_ text: String, font: Font = MBFont.body, onImage: @escaping (String) -> Void = { _ in }) {
        blocks = Markdown.parse(text)
        self.font = font
        self.onImage = onImage
    }

    init(blocks: [MDBlock], font: Font = MBFont.body, onImage: @escaping (String) -> Void = { _ in }) {
        self.blocks = blocks
        self.font = font
        self.onImage = onImage
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ForEach(Array(blocks.enumerated()), id: \.offset) { _, b in
                MDBlockView(block: b, font: font, onImage: onImage)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

private struct MDBlockView: View {
    let block: MDBlock
    let font: Font
    let onImage: (String) -> Void
    @Environment(\.refLabeler) private var labeler
    @Environment(\.mdImageLoader) private var imageLoader

    var body: some View {
        switch block {
        case .heading(let level, let text):
            InlineText(text, font: level <= 2 ? .body.weight(.semibold) : .subheadline.weight(.semibold), color: MB.fg)
                .padding(.top, 4)
                .accessibilityAddTraits(.isHeader)
        case .paragraph(let text):
            InlineText(text, font: font, color: MB.body)
        case .code(let lang, let text):
            CodeBlock(language: lang, text: text)
        case .list(let ordered, let start, let items):
            ListBlock(ordered: ordered, start: start, items: items, font: font, onImage: onImage)
        case .quote(let inner):
            MarkdownView(blocks: inner, font: font, onImage: onImage)
                .foregroundStyle(MB.muted)
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
                .background(MB.sunken, in: RoundedRectangle(cornerRadius: MB.radiusRow, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: MB.radiusRow, style: .continuous).strokeBorder(MB.line))
        case .table(let header, let aligns, let rows):
            TableBlock(header: header, alignments: aligns, rows: rows)
        case .rule:
            Rectangle().fill(MB.line2).frame(height: 1).padding(.vertical, 4).accessibilityHidden(true)
        case .image(let alt, let source) where imageLoader != nil:
            MDLoadedImage(alt: alt, source: source, loader: imageLoader!)
        case .image(let alt, let source):
            Button { onImage(source) } label: {
                FileCardLabel(symbol: "photo", title: alt.isEmpty ? (source as NSString).lastPathComponent : alt, detail: "Image")
            }
            .buttonStyle(.plain)
            .accessibilityHint("Opens the image")
        }
    }
}

/// A paragraph of inline Markdown, with minbox ids as links.
struct InlineText: View {
    let text: String
    let font: Font
    let color: Color
    @Environment(\.refLabeler) private var labeler

    init(_ text: String, font: Font, color: Color) {
        self.text = text; self.font = font; self.color = color
    }

    var body: some View {
        Text(InlineMarkdown.attributed(text, label: labeler))
            .font(font)
            .foregroundStyle(color)
            .tint(MB.work)
            .lineSpacing(2)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .textSelection(.enabled)
    }
}

/// Fenced code: monospaced, scrolled sideways inside its well, with its language and Copy.
private struct CodeBlock: View {
    let language: String
    let text: String
    @State private var copied = false

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text(language.isEmpty ? "Code" : language)
                    .font(MBFont.meta.weight(.semibold))
                    .foregroundStyle(MB.subtle)
                Spacer()
                Button {
                    UIPasteboard.general.string = text
                    copied = true
                    Task {
                        try? await Task.sleep(for: .seconds(1.5))
                        copied = false
                    }
                } label: {
                    Label(copied ? "Copied" : "Copy", systemImage: copied ? "checkmark" : "doc.on.doc")
                        .font(MBFont.meta.weight(.semibold))
                        .foregroundStyle(MB.subtle)
                        .frame(minHeight: 32)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 10)
            ScrollView(.horizontal) {
                Text(text)
                    .font(MBFont.mono)
                    .foregroundStyle(MB.body)
                    .fixedSize(horizontal: true, vertical: true)
                    .textSelection(.enabled)
                    .padding(.horizontal, 10)
                    .padding(.bottom, 10)
            }
            .scrollIndicators(.hidden)
            .accessibilityLabel(language.isEmpty ? "Code" : "\(language) code")
            .accessibilityValue(text)
        }
        .background(MB.sunken, in: RoundedRectangle(cornerRadius: MB.radiusRow, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: MB.radiusRow, style: .continuous).strokeBorder(MB.line2))
    }
}

private struct ListBlock: View {
    let ordered: Bool
    let start: Int
    let items: [MDListItem]
    let font: Font
    let onImage: (String) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            ForEach(Array(items.enumerated()), id: \.offset) { i, item in
                VStack(alignment: .leading, spacing: 4) {
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        marker(i, item)
                        InlineText(item.text, font: font, color: item.checked == true ? MB.subtle : MB.body)
                    }
                    if !item.children.isEmpty {
                        MarkdownView(blocks: item.children, font: font, onImage: onImage)
                            .padding(.leading, 22)
                    }
                }
            }
        }
    }

    @ViewBuilder private func marker(_ i: Int, _ item: MDListItem) -> some View {
        if let checked = item.checked {
            Image(systemName: checked ? "checkmark.square.fill" : "square")
                .font(.footnote)
                .foregroundStyle(checked ? MB.ok : MB.faint)
                .frame(minWidth: 14)
                .accessibilityLabel(checked ? "Done" : "To do")
        } else if ordered {
            Text("\(start + i).")
                .font(font.monospacedDigit())
                .foregroundStyle(MB.subtle)
                .frame(minWidth: 14, alignment: .trailing)
        } else {
            Circle()
                .fill(MB.subtle)
                .frame(width: 5, height: 5)
                .frame(minWidth: 14)
                .alignmentGuide(.firstTextBaseline) { d in d[VerticalAlignment.center] + 4 }
                .accessibilityHidden(true)
        }
    }
}

/// A table: scrolled sideways inside itself when wider than the message.
private struct TableBlock: View {
    let header: [String]
    let alignments: [MDAlign]
    let rows: [[String]]

    var body: some View {
        ScrollView(.horizontal) {
            Grid(alignment: .leading, horizontalSpacing: 0, verticalSpacing: 0) {
                GridRow {
                    ForEach(Array(header.enumerated()), id: \.offset) { j, h in
                        cell(h, j, head: true)
                    }
                }
                .background(MB.raised)
                ForEach(Array(rows.enumerated()), id: \.offset) { _, r in
                    Rectangle().fill(MB.line).frame(height: 1).gridCellUnsizedAxes(.horizontal)
                    GridRow {
                        ForEach(Array(r.enumerated()), id: \.offset) { j, c in
                            cell(c, j, head: false)
                        }
                    }
                }
            }
            .overlay(RoundedRectangle(cornerRadius: MB.radiusRow, style: .continuous).strokeBorder(MB.line2))
            .clipShape(RoundedRectangle(cornerRadius: MB.radiusRow, style: .continuous))
        }
        .scrollIndicators(.hidden)
    }

    private func cell(_ s: String, _ j: Int, head: Bool) -> some View {
        let a = j < alignments.count ? alignments[j] : .leading
        return InlineCell(text: s, head: head)
            .frame(maxWidth: 320, alignment: a == .trailing ? .trailing : a == .center ? .center : .leading)
            .gridColumnAlignment(a == .trailing ? .trailing : a == .center ? .center : .leading)
            .padding(.horizontal, 10)
            .padding(.vertical, 6)
    }
}

private struct InlineCell: View {
    let text: String
    let head: Bool
    @Environment(\.refLabeler) private var labeler
    var body: some View {
        Text(InlineMarkdown.attributed(text, label: labeler))
            .font(head ? MBFont.rowSub.weight(.semibold) : MBFont.rowSub)
            .foregroundStyle(head ? MB.fg : MB.body)
            .tint(MB.work)
            .fixedSize(horizontal: false, vertical: true)
    }
}

/// A file or image as a card: its icon, name and what it is.
struct FileCardLabel: View {
    var symbol: String
    var title: String
    var detail: String

    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: symbol)
                .font(.body)
                .foregroundStyle(MB.fg2)
                .frame(width: 32, height: 32)
                .background(MB.chip, in: RoundedRectangle(cornerRadius: MB.radiusButton, style: .continuous))
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(MBFont.rowSub.weight(.semibold))
                    .foregroundStyle(MB.fg)
                    .lineLimit(1)
                    .truncationMode(.middle)
                if !detail.isEmpty {
                    Text(detail).font(MBFont.meta).foregroundStyle(MB.subtle)
                }
            }
            Spacer(minLength: 0)
            Image(systemName: "chevron.right")
                .font(.caption.weight(.semibold))
                .foregroundStyle(MB.faint)
                .accessibilityHidden(true)
        }
        .padding(10)
        .frame(maxWidth: 420, minHeight: 44, alignment: .leading)
        .background(MB.surface, in: RoundedRectangle(cornerRadius: MB.radiusRow, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: MB.radiusRow, style: .continuous).strokeBorder(MB.line2))
        .contentShape(Rectangle())
    }
}
