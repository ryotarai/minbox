import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

// Files attached in a reply box or the New message sheet (web/src/lib/uploads.ts): each one uploaded at
// once (POST /api/uploads), kept in the box's draft (DraftStore, outside the views) with its state, sent
// as `uploads` when the message goes.

@MainActor
struct FileAttacher {
    let store: AppStore
    let draftKey: String

    private var drafts: DraftStore { store.drafts }

    func addPhoto(_ item: PhotosPickerItem, index: Int) {
        let type = item.supportedContentTypes.first
        let ext = type?.preferredFilenameExtension ?? "jpg"
        let stamp = Int(Date().timeIntervalSince1970)
        let name = "photo-\(stamp)-\(index + 1).\(ext)"
        let f = ComposeFile(name: name, size: 0, isImage: true)
        drafts.update(draftKey) { $0.files.append(f) }
        Task {
            guard let data = try? await item.loadTransferable(type: Data.self) else {
                setState(f.id, .failed("Could not read the photo"))
                return
            }
            let thumb = UIImage(data: data)?.preparingThumbnail(of: CGSize(width: 96, height: 96))?.jpegData(compressionQuality: 0.7)
            drafts.update(draftKey) { d in
                if let i = d.files.firstIndex(where: { $0.id == f.id }) { d.files[i].size = data.count; d.files[i].thumbnail = thumb }
            }
            await upload(f.id, name: name, data: data)
        }
    }

    func addFile(_ url: URL) {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        guard let data = try? Data(contentsOf: url) else { return }
        let isImage = UTType(filenameExtension: url.pathExtension)?.conforms(to: .image) ?? false
        let thumb = isImage ? UIImage(data: data)?.preparingThumbnail(of: CGSize(width: 96, height: 96))?.jpegData(compressionQuality: 0.7) : nil
        let f = ComposeFile(name: url.lastPathComponent, size: data.count, isImage: isImage, thumbnail: thumb)
        drafts.update(draftKey) { $0.files.append(f) }
        Task { await upload(f.id, name: f.name, data: data) }
    }

    /// A drawing made in the reply box (Draw): a PNG, uploaded at once as any file.
    func addDrawing(_ png: Data) {
        let name = "drawing-\(Int(Date().timeIntervalSince1970)).png"
        let thumb = UIImage(data: png)?.preparingThumbnail(of: CGSize(width: 96, height: 96))?.jpegData(compressionQuality: 0.7)
        let f = ComposeFile(name: name, size: png.count, isImage: true, thumbnail: thumb)
        drafts.update(draftKey) { $0.files.append(f) }
        Task { await upload(f.id, name: name, data: png) }
    }

    private func upload(_ id: UUID, name: String, data: Data) async {
        do {
            let u = try await store.service.upload(name: name, data: data)
            setState(id, .done(uploadId: u.uploadId))
        } catch {
            setState(id, .failed(error.localizedDescription))
        }
    }

    private func setState(_ id: UUID, _ s: ComposeFile.State) {
        drafts.update(draftKey) { d in
            if let i = d.files.firstIndex(where: { $0.id == id }) { d.files[i].state = s }
        }
    }
}

/// The attached files as tiles: a thumbnail, the name, the size or the upload's state, and remove.
struct ComposeFileTiles: View {
    let draftKey: String
    @Environment(AppStore.self) private var store

    var body: some View {
        let drafts = store.drafts
        ScrollView(.horizontal) {
            HStack(spacing: 8) {
                ForEach(drafts.draft(draftKey).files) { f in
                    HStack(spacing: 8) {
                        Group {
                            if let d = f.thumbnail, let img = UIImage(data: d) {
                                Image(uiImage: img).resizable().scaledToFill()
                            } else {
                                Image(systemName: f.isImage ? "photo" : "doc").foregroundStyle(MB.fg2)
                            }
                        }
                        .frame(width: 36, height: 36)
                        .background(MB.chip)
                        .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
                        VStack(alignment: .leading, spacing: 2) {
                            Text(f.name).font(MBFont.meta.weight(.semibold)).foregroundStyle(MB.fg).lineLimit(1).truncationMode(.middle)
                            switch f.state {
                            case .uploading: Text("Uploading…").font(MBFont.meta).foregroundStyle(MB.subtle)
                            case .done: Text(ByteCountFormatter.string(fromByteCount: Int64(f.size), countStyle: .file)).font(MBFont.meta).foregroundStyle(MB.subtle)
                            case .failed: Text("Could not upload").font(MBFont.meta).foregroundStyle(MB.danger)
                            }
                        }
                        .frame(maxWidth: 140, alignment: .leading)
                        Button {
                            drafts.update(draftKey) { d in d.files.removeAll { $0.id == f.id } }
                        } label: {
                            Image(systemName: "xmark").font(.caption.weight(.bold)).foregroundStyle(MB.subtle).frame(width: 32, height: 44)
                        }
                        .accessibilityLabel("Remove \(f.name)")
                    }
                    .padding(.leading, 6)
                    .background(MB.surface, in: RoundedRectangle(cornerRadius: MB.radiusRow, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: MB.radiusRow, style: .continuous).strokeBorder(MB.line2))
                    .accessibilityElement(children: .contain)
                    .accessibilityIdentifier("compose-file")
                }
            }
        }
        .scrollIndicators(.hidden)
    }
}
