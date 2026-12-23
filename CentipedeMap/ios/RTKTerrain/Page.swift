import UIKit
import UniformTypeIdentifiers
import WebKit

/// Sert l'interface embarquée (dossier www) sous une adresse fixe : projets, photos et cartes restent attachés à cette adresse.
final class PageHandler: NSObject, WKURLSchemeHandler {
    static let scheme = "rtkterrain"
    static let home = URL(string: "rtkterrain://app/index.html")!
    private let root = Bundle.main.resourceURL!.appendingPathComponent("www").standardizedFileURL

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url else { return }
        let file = root.appendingPathComponent(url.path).standardizedFileURL
        guard file.path.hasPrefix(root.path + "/"), let data = try? Data(contentsOf: file) else {
            task.didFailWithError(URLError(.fileDoesNotExist)); return
        }
        let type = UTType(filenameExtension: file.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
        let text = type.hasPrefix("text/") || type.contains("javascript") || type.contains("json")
        task.didReceive(HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: [
            "Content-Type": text ? "\(type); charset=utf-8" : type, "Content-Length": "\(data.count)", "Cache-Control": "no-store"])!)
        task.didReceive(data)
        task.didFinish()
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}

/// Rapport HTML converti en PDF A4 (les marges viennent de la page, comme sur ordinateur).
final class PdfMaker: NSObject, WKNavigationDelegate {
    private final class A4: UIPrintPageRenderer {
        override var paperRect: CGRect { CGRect(x: 0, y: 0, width: 595.28, height: 841.89) }
        override var printableRect: CGRect { paperRect.insetBy(dx: 26, dy: 40) }   // WebKit ajoute 14 pt de chaque côté : 14 mm en tout
    }
    private let web: WKWebView
    private let done: (Data?) -> Void

    init(html: String, done: @escaping (Data?) -> Void) {
        let c = WKWebViewConfiguration()
        c.defaultWebpagePreferences.allowsContentJavaScript = false
        c.websiteDataStore = .nonPersistent()
        web = WKWebView(frame: CGRect(x: 0, y: 0, width: 794, height: 1123), configuration: c)
        self.done = done
        super.init()
        web.navigationDelegate = self
        // Le cadre des plans compte dans leur largeur, sinon son bord droit est coupé
        web.loadHTMLString(html.replacingOccurrences(of: "</head>", with: "<style>svg{box-sizing:border-box}</style></head>"), baseURL: nil)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        let r = A4()
        r.addPrintFormatter(webView.viewPrintFormatter(), startingAtPageAt: 0)
        let data = NSMutableData()
        UIGraphicsBeginPDFContextToData(data, r.paperRect, nil)
        r.prepare(forDrawingPages: NSRange(location: 0, length: r.numberOfPages))
        for i in 0..<r.numberOfPages {
            UIGraphicsBeginPDFPage()
            r.drawPage(at: i, in: r.paperRect)
        }
        UIGraphicsEndPDFContext()
        done(r.numberOfPages > 0 ? data as Data : nil)
    }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { done(nil) }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { done(nil) }
}
