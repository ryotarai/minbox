import PencilKit
import SwiftUI

// Draw (web Composer.tsx's drawing): a blank page to sketch on with a finger or the Pencil (PencilKit's
// own tool picker), attached to the reply box as a PNG with Attach.

struct DrawingSheet: View {
    let onAttach: (Data) -> Void
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var scheme
    @State private var canvas = PKCanvasView()
    @State private var empty = true

    var body: some View {
        NavigationStack {
            CanvasRepresentable(canvas: canvas, empty: $empty)
                .background(Color.white)
                .ignoresSafeArea(edges: .bottom)
                .navigationTitle("Drawing")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                    ToolbarItem(placement: .topBarLeading) {
                        Button { canvas.drawing = PKDrawing(); empty = true } label: { Label("Clear", systemImage: "trash") }
                            .disabled(empty)
                    }
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Attach") {
                            if let png = render() { onAttach(png) }
                            dismiss()
                        }
                        .disabled(empty)
                        .accessibilityIdentifier("drawing-attach")
                    }
                }
        }
        .interactiveDismissDisabled(!empty)
    }

    /// The drawing on a white page the size of the canvas, as PNG.
    private func render() -> Data? {
        let bounds = canvas.bounds.isEmpty ? CGRect(x: 0, y: 0, width: 800, height: 600) : canvas.bounds
        var img = UIImage()
        UITraitCollection(userInterfaceStyle: .light).performAsCurrent { img = canvas.drawing.image(from: bounds, scale: 2) }
        let r = UIGraphicsImageRenderer(size: bounds.size)
        return r.pngData { ctx in
            UIColor.white.setFill()
            ctx.fill(CGRect(origin: .zero, size: bounds.size))
            img.draw(in: CGRect(origin: .zero, size: bounds.size))
        }
    }
}

private struct CanvasRepresentable: UIViewRepresentable {
    let canvas: PKCanvasView
    @Binding var empty: Bool

    func makeCoordinator() -> Coordinator { Coordinator(empty: $empty) }

    func makeUIView(context: Context) -> PKCanvasView {
        canvas.drawingPolicy = .anyInput
        canvas.backgroundColor = .white
        canvas.overrideUserInterfaceStyle = .light
        canvas.tool = PKInkingTool(.pen, color: .black, width: 4)
        canvas.delegate = context.coordinator
        canvas.accessibilityIdentifier = "drawing-canvas"
        let picker = context.coordinator.picker
        picker.setVisible(true, forFirstResponder: canvas)
        picker.addObserver(canvas)
        DispatchQueue.main.async { canvas.becomeFirstResponder() }
        return canvas
    }

    func updateUIView(_ uiView: PKCanvasView, context: Context) {}

    final class Coordinator: NSObject, PKCanvasViewDelegate {
        @Binding var empty: Bool
        let picker = PKToolPicker()
        init(empty: Binding<Bool>) { _empty = empty }
        func canvasViewDrawingDidChange(_ canvasView: PKCanvasView) {
            empty = canvasView.drawing.strokes.isEmpty
        }
    }
}
