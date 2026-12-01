import Foundation

/// A message's address in the web app (web TaskMenu.tsx messageLink): its agent's stream, scrolled to it.
enum MessageLink {
    static func url(base: URL?, session: String, message: String) -> URL? {
        guard let base, var c = URLComponents(url: base, resolvingAgainstBaseURL: false) else { return nil }
        let q = CharacterSet.urlQueryAllowed.subtracting(CharacterSet(charactersIn: "&=#+"))
        let s = session.addingPercentEncoding(withAllowedCharacters: q) ?? session
        let m = message.addingPercentEncoding(withAllowedCharacters: q) ?? message
        if c.path.isEmpty { c.path = "/" }
        c.query = nil
        c.percentEncodedFragment = "v=agent&s=\(s)&m=\(m)"
        return c.url
    }
}
