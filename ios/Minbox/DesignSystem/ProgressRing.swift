import SwiftUI

// A checklist's progress as a small ring (web/src/v3/ProgressRing.tsx, the same geometry): a grey track
// and an arc for the done part in the task's status colour, from 12 o'clock clockwise, 2 pt stroke, butt
// caps; all done, a full green ring with a check. Static (nothing to animate under Reduce Motion). Its
// words ("2 of 10 steps") are its accessibility label.

struct ProgressRing: View {
    var done: Int
    var all: Int
    var tone: StateTone = .idle
    var size: CGFloat = 14
    var goal = false

    private var full: Bool { all > 0 && done >= all }
    private var fraction: Double { all > 0 ? min(1, max(0, Double(done) / Double(all))) : 0 }

    var body: some View {
        let sw: CGFloat = 2
        ZStack {
            Circle()
                .inset(by: sw / 2)
                .stroke(full ? MB.ok : MB.faint.opacity(0.4), lineWidth: sw)
            if !full, fraction > 0 {
                Circle()
                    .inset(by: sw / 2)
                    .trim(from: 0, to: fraction)
                    .stroke(tone.color, style: StrokeStyle(lineWidth: sw, lineCap: .butt))
                    .rotationEffect(.degrees(-90))
            }
            if full {
                Path { p in
                    p.move(to: CGPoint(x: size * 0.3, y: size * 0.52))
                    p.addLine(to: CGPoint(x: size * 0.45, y: size * 0.66))
                    p.addLine(to: CGPoint(x: size * 0.71, y: size * 0.36))
                }
                .stroke(MB.ok, style: StrokeStyle(lineWidth: 1.6, lineCap: .round, lineJoin: .round))
            }
        }
        .frame(width: size, height: size)
        .accessibilityElement()
        .accessibilityLabel(TaskState.progressText(done: done, all: all, goal: goal))
    }
}

#Preview {
    HStack(spacing: 12) {
        ProgressRing(done: 0, all: 3, tone: .working)
        ProgressRing(done: 1, all: 3, tone: .working)
        ProgressRing(done: 2, all: 3, tone: .needsYou)
        ProgressRing(done: 3, all: 3, tone: .done)
    }
    .padding()
}
