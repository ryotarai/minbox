import PhotosUI
import SwiftUI
import UIKit

// Comments on an attached file (AttachmentViewer.tsx CommentsPanel, AnnotationItem, CommentBox, the
// image's Mark up): the Annotations panel lists them (Comment · you · 14:05 · line 4, the quote, the
// words, Edit / Remove); the comment sheet writes one, on the quote (narrowed to words by selecting them
// in the block it came from), with pictures; Mark up draws on an image and sends the drawing with it.
// They stay in the reply's draft and go with the next reply ("N annotations" in the reply box).

struct AnnotationsPanel: View {
    let model: ViewerModel
    @Environment(AppStore.self) private var store

    var body: some View {
        let list = model.annotations(store.drafts).sorted { ($0.time ?? 0) < ($1.time ?? 0) }
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    if list.isEmpty {
                        Text("Select text, a line, an element or a moment, and comment. Comments go with your reply.")
                            .font(MBFont.rowSub)
                            .foregroundStyle(MB.subtle)
                            .fixedSize(horizontal: false, vertical: true)
                            .accessibilityIdentifier("annotations-empty")
                    }
                    ForEach(list) { a in
                        AnnotationRow(annotation: a, model: model)
                    }
                    if let p = model.pending {
                        VStack(alignment: .leading, spacing: 2) {
                            (Text("Draft ").fontWeight(.semibold).foregroundStyle(MB.work) + Text("not saved").foregroundStyle(MB.subtle)).font(MBFont.meta)
                            Text("“\(String(p.quote.prefix(80)))”").font(MBFont.mono).foregroundStyle(MB.muted)
                        }
                    }
                }
                .padding(16)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .background(MB.surface)
            .navigationTitle("Annotations")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .principal) {
                    HStack(spacing: 6) {
                        Text("Annotations").font(.headline)
                        Text("\(list.count)").font(MBFont.meta.weight(.semibold)).padding(.horizontal, 7).padding(.vertical, 1).background(MB.chip, in: Capsule())
                    }
                    .accessibilityElement(children: .combine)
                    .accessibilityLabel(list.count == 1 ? "1 annotation" : "\(list.count) annotations")
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button { model.notesShown = false } label: { Label("Done", systemImage: "checkmark") }
                }
            }
        }
        .accessibilityIdentifier("annotations-panel")
    }
}

private struct AnnotationRow: View {
    let annotation: Annotation
    let model: ViewerModel
    @Environment(AppStore.self) private var store
    @State private var editing = false
    @State private var text = ""

    var body: some View {
        let a = annotation
        let meta = ["you", a.at.map { hm(Date(timeIntervalSince1970: $0 / 1000)) } ?? "", a.location, a.version == .sent ? "sent version" : ""].filter { !$0.isEmpty }.joined(separator: " · ")
        VStack(alignment: .leading, spacing: 4) {
            (Text(a.label + " ").fontWeight(.semibold).foregroundStyle(MB.wait) + Text(meta).foregroundStyle(MB.subtle)).font(MBFont.meta)
            if let q = a.quote, !q.isEmpty {
                Text("“\(String(q.prefix(80)))”").font(MBFont.mono).foregroundStyle(MB.muted).lineLimit(3)
            }
            if editing {
                TextField("Comment", text: $text, axis: .vertical)
                    .lineLimit(2...6)
                    .fieldStyle()
            } else {
                Text(a.comment).font(MBFont.body).foregroundStyle(MB.body).fixedSize(horizontal: false, vertical: true)
            }
            ForEach(a.images ?? [], id: \.path) { im in
                Label(im.name, systemImage: "photo").font(MBFont.meta).foregroundStyle(MB.subtle)
            }
            HStack(spacing: 4) {
                Button(editing ? "Save" : "Edit") {
                    if editing, !text.trimmed.isEmpty { model.edit(a, comment: text.trimmed, drafts: store.drafts) }
                    else { text = a.comment }
                    editing.toggle()
                }
                .buttonStyle(LinkActionStyle(tone: MB.fg2))
                Text("·").foregroundStyle(MB.faint).accessibilityHidden(true)
                Button("Remove", role: .destructive) { model.remove(a, drafts: store.drafts) }
                    .buttonStyle(LinkActionStyle(tone: MB.danger))
                    .accessibilityIdentifier("annotation-remove")
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("annotation")
    }
}

/// Writing one comment (CommentBox): what it is on, the words, pictures, Save. The quote can be narrowed
/// to some words of the block by selecting them.
struct CommentSheet: View {
    let pending: PendingComment
    let model: ViewerModel
    @Environment(AppStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var text = ""
    @State private var quote = ""
    @State private var images: [AnnotationImage] = []
    @State private var pick: PhotosPickerItem?
    @State private var uploading = false
    @State private var confirmDiscard = false
    @FocusState private var focused: Bool

    private var location: String {
        Annotation(lineStart: pending.lineStart, lineEnd: pending.lineEnd, time: pending.time, comment: "").location
    }

    private var canSave: Bool { !uploading && (!text.trimmed.isEmpty || !images.isEmpty || !pending.images.isEmpty) }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    if let ctx = pending.context, ctx.count > 1 {
                        VStack(alignment: .leading, spacing: 6) {
                            Text("Select words to comment on just them.").font(MBFont.meta).foregroundStyle(MB.subtle)
                            SelectableText(text: ctx) { sel in quote = sel.isEmpty ? String(ctx.prefix(300)) : String(sel.prefix(300)) }
                                .frame(minHeight: 44, maxHeight: 180)
                                .background(MB.sunken, in: RoundedRectangle(cornerRadius: MB.radiusRow, style: .continuous))
                                .overlay(RoundedRectangle(cornerRadius: MB.radiusRow, style: .continuous).strokeBorder(MB.line))
                        }
                    }
                    if !quote.isEmpty || !location.isEmpty {
                        Text(["“\(String(quote.prefix(160)))”", location].filter { $0 != "“”" && !$0.isEmpty }.joined(separator: " · "))
                            .font(MBFont.mono)
                            .foregroundStyle(MB.muted)
                            .lineLimit(4)
                            .accessibilityIdentifier("comment-quote")
                    }
                    TextField(pending.kind == "comment" && pending.lineStart == nil && !quote.isEmpty ? "Comment on this…" : "Comment…", text: $text, axis: .vertical)
                        .lineLimit(4...12)
                        .focused($focused)
                        .fieldStyle()
                        .accessibilityIdentifier("annotation-input")
                    if !(pending.images + images).isEmpty {
                        FlowLayout(spacing: 6) {
                            ForEach(pending.images + images, id: \.path) { im in
                                Label(im.name, systemImage: "photo").font(MBFont.meta).foregroundStyle(MB.fg2)
                                    .padding(.horizontal, 8).padding(.vertical, 4)
                                    .background(MB.chip, in: Capsule())
                            }
                        }
                    }
                    PhotosPicker(selection: $pick, matching: .images) {
                        Label(uploading ? "Adding the picture…" : "Attach a Picture", systemImage: "photo.badge.plus")
                    }
                    .buttonStyle(SecondaryButtonStyle())
                    .disabled(uploading)
                }
                .padding(16)
            }
            .background(MB.surface)
            .navigationTitle("Comment")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button {
                        if text.trimmed.isEmpty { cancel() } else { confirmDiscard = true }
                    } label: { Label("Cancel", systemImage: "xmark") }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button { save() } label: { Label("Save", systemImage: "checkmark") }
                        .disabled(!canSave)
                        .keyboardShortcut(.return, modifiers: .command)
                        .accessibilityIdentifier("annotation-save")
                }
            }
            .confirmationDialog("Discard this comment?", isPresented: $confirmDiscard, titleVisibility: .visible) {
                Button("Discard", role: .destructive) { cancel() }
            }
        }
        .presentationDetents([.medium, .large])
        .interactiveDismissDisabled(!text.trimmed.isEmpty)
        .onAppear {
            quote = pending.quote
            focused = true
        }
        .onChange(of: pick) { _, item in
            guard let item else { return }
            pick = nil
            uploading = true
            Task {
                defer { uploading = false }
                guard let data = try? await item.loadTransferable(type: Data.self) else { return }
                let png = UIImage(data: data)?.pngData() ?? data
                do {
                    let up = try await store.service.uploadMarkup(png, mime: "image/png")
                    images.append(AnnotationImage(path: up.path, name: up.name))
                } catch { store.showToast("Could not add the picture") }
            }
        }
    }

    private func cancel() {
        model.pending = nil
        dismiss()
    }

    private func save() {
        guard canSave else { return }
        let words = text.trimmed.isEmpty ? MarkupCanvas.markupOnly : text.trimmed
        var p = pending
        p.images += images
        model.save(p, comment: words, quote: quote, drafts: store.drafts)
        model.notesShown = true
        dismiss()
    }
}

/// Read-only text the person can select in (a UITextView): reports the selection.
private struct SelectableText: UIViewRepresentable {
    let text: String
    let onSelect: (String) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(onSelect) }

    func makeUIView(context: Context) -> UITextView {
        let v = UITextView()
        v.isEditable = false
        v.isSelectable = true
        v.backgroundColor = .clear
        v.font = .preferredFont(forTextStyle: .subheadline)
        v.adjustsFontForContentSizeCategory = true
        v.textColor = UIColor(MB.body)
        v.tintColor = UIColor(MB.work)
        v.textContainerInset = UIEdgeInsets(top: 10, left: 8, bottom: 10, right: 8)
        v.text = text
        v.delegate = context.coordinator
        return v
    }

    func updateUIView(_ v: UITextView, context: Context) {
        if v.text != text { v.text = text }
    }

    final class Coordinator: NSObject, UITextViewDelegate {
        let onSelect: (String) -> Void
        init(_ f: @escaping (String) -> Void) { onSelect = f }
        func textViewDidChangeSelection(_ v: UITextView) {
            guard let r = v.selectedTextRange else { return }
            onSelect((v.text(in: r) ?? "").trimmingCharacters(in: .whitespacesAndNewlines))
        }
    }
}

// MARK: - Mark up

/// Drawing on an image (pen, arrow, circle in red), an optional note, ✓: the drawn image at its own size
/// goes to POST /api/markups and comes back as a Mark-up comment with it (ImageView's markup).
struct MarkupCanvas: View {
    let image: UIImage
    let name: String
    let onDone: (Annotation) -> Void

    static let markupOnly = "See the marked-up image."

    enum Tool: String, CaseIterable, Identifiable {
        case pen = "Pen", arrow = "Arrow", circle = "Circle"
        var id: String { rawValue }
        var symbol: String { self == .pen ? "scribble" : self == .arrow ? "arrow.up.right" : "circle" }
    }

    struct Stroke: Hashable {
        var tool: Tool
        /// In the image's own pixels.
        var points: [CGPoint]
    }

    @Environment(AppStore.self) private var store
    @State private var tool: Tool = .pen
    @State private var strokes: [Stroke] = []
    @State private var current: Stroke?
    @State private var note = ""
    @State private var busy = false

    var body: some View {
        VStack(spacing: 0) {
            VStack(spacing: 6) {
                HStack(spacing: 8) {
                    Picker("Tool", selection: $tool) {
                        ForEach(Tool.allCases) { t in Text(t.rawValue).tag(t) }
                    }
                    .pickerStyle(.segmented)
                    .fixedSize()
                    Button { _ = strokes.popLast() } label: { Label("Undo", systemImage: "arrow.uturn.backward") }
                        .labelStyle(.iconOnly)
                        .frame(width: 44, height: 44)
                        .disabled(strokes.isEmpty)
                    Spacer(minLength: 0)
                    Button { Task { await finish() } } label: { Label("Done", systemImage: "checkmark") }
                        .buttonStyle(PrimaryButtonStyle())
                        .fixedSize()
                        .disabled(strokes.isEmpty || busy)
                        .accessibilityIdentifier("markup-done")
                }
                TextField("Note (optional)", text: $note).fieldStyle()
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .background(MB.raised)
            GeometryReader { geo in
                let scale = min(geo.size.width / max(1, image.size.width), geo.size.height / max(1, image.size.height), 1)
                let size = CGSize(width: image.size.width * scale, height: image.size.height * scale)
                ZStack {
                    Image(uiImage: image).resizable().frame(width: size.width, height: size.height)
                    Canvas { ctx, _ in
                        for s in strokes + (current.map { [$0] } ?? []) {
                            ctx.stroke(MarkupCanvas.path(s, scale: scale, width: 2.5), with: .color(.red), style: StrokeStyle(lineWidth: 2.5, lineCap: .round, lineJoin: .round))
                        }
                    }
                    .frame(width: size.width, height: size.height)
                    .contentShape(Rectangle())
                    .gesture(DragGesture(minimumDistance: 0).onChanged { g in
                        let p = CGPoint(x: g.location.x / scale, y: g.location.y / scale)
                        if current == nil { current = Stroke(tool: tool, points: [p]) }
                        else if tool == .pen { current?.points.append(p) }
                        else if current!.points.count > 1 { current?.points[1] = p } else { current?.points.append(p) }
                    }.onEnded { _ in
                        if let c = current, c.points.count > 1 { strokes.append(c) }
                        current = nil
                    })
                    .accessibilityLabel("Drawing on \(name)")
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
            .background(MB.sunken)
        }
        .accessibilityIdentifier("markup-bar")
    }

    static func path(_ s: Stroke, scale: CGFloat, width: CGFloat) -> Path {
        let p = s.points.map { CGPoint(x: $0.x * scale, y: $0.y * scale) }
        var path = Path()
        guard p.count > 1, let a = p.first, let b = p.last else { return path }
        switch s.tool {
        case .pen:
            path.addLines(p)
        case .circle:
            path.addEllipse(in: CGRect(x: min(a.x, b.x), y: min(a.y, b.y), width: abs(b.x - a.x), height: abs(b.y - a.y)))
        case .arrow:
            path.move(to: a)
            path.addLine(to: b)
            let ang = atan2(b.y - a.y, b.x - a.x), h = width * 5
            path.move(to: b)
            path.addLine(to: CGPoint(x: b.x - h * cos(ang - 0.45), y: b.y - h * sin(ang - 0.45)))
            path.move(to: b)
            path.addLine(to: CGPoint(x: b.x - h * cos(ang + 0.45), y: b.y - h * sin(ang + 0.45)))
        }
        return path
    }

    private func finish() async {
        busy = true
        defer { busy = false }
        let f = UIGraphicsImageRendererFormat()
        f.scale = 1
        let width = max(3, image.size.width / 300)
        let png = UIGraphicsImageRenderer(size: image.size, format: f).pngData { ctx in
            image.draw(at: .zero)
            let g = ctx.cgContext
            g.setStrokeColor(UIColor.systemRed.cgColor)
            g.setLineWidth(width)
            g.setLineCap(.round)
            g.setLineJoin(.round)
            for s in strokes {
                g.addPath(MarkupCanvas.path(s, scale: 1, width: width).cgPath)
                g.strokePath()
            }
        }
        do {
            let up = try await store.service.uploadMarkup(png, mime: "image/png")
            let stem = (name as NSString).deletingPathExtension
            onDone(Annotation(kind: "pen", quote: name, comment: note.trimmed.isEmpty ? Self.markupOnly : note.trimmed, images: [AnnotationImage(path: up.path, name: "\(stem), marked up")]))
            strokes = []
            note = ""
        } catch {
            store.showToast("Could not save the drawing")
        }
    }
}
