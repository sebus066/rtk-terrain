import CoreHaptics
import UIKit
import WebKit

/// Écran unique : la page commune à toutes les versions, et les fonctions de l'iPhone qu'elle appelle.
final class MainController: UIViewController, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    private var web: WKWebView!
    private lazy var receiver = Receiver { [weak self] in self?.emit($0, $1) }
    private lazy var phoneGps = PhoneGps(onLine: { [weak self] in self?.emit("phonenmea", $0) },
                                         onState: { [weak self] in self?.emit("phonegps", ["state": $0]) })
    private var phoneGpsWanted = false
    private var foreground = true
    private var pieces: [String: URL] = [:]
    private var pdf: PdfMaker?
    private var haptics: CHHapticEngine?
    private let disk = DispatchQueue(label: "fichiers", qos: .utility)

    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(red: 0x0B / 255, green: 0x1B / 255, blue: 0x2E / 255, alpha: 1)
        let c = WKWebViewConfiguration()
        c.setURLSchemeHandler(PageHandler(), forURLScheme: PageHandler.scheme)
        c.mediaTypesRequiringUserActionForPlayback = []   // sons d'alerte
        c.allowsInlineMediaPlayback = true
        let version = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? ""
        let bridge = try! String(contentsOf: Bundle.main.url(forResource: "bridge", withExtension: "js")!, encoding: .utf8)
        c.userContentController.addUserScript(WKUserScript(source: bridge.replacingOccurrences(of: "%VERSION%", with: version),
                                                           injectionTime: .atDocumentStart, forMainFrameOnly: true))
        c.userContentController.add(self, name: "rtk")
        web = WKWebView(frame: .zero, configuration: c)
        web.navigationDelegate = self
        web.uiDelegate = self
        web.isOpaque = false
        web.backgroundColor = view.backgroundColor
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.scrollView.bounces = false
        web.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(web)
        let s = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            web.topAnchor.constraint(equalTo: s.topAnchor), web.bottomAnchor.constraint(equalTo: s.bottomAnchor),
            web.leadingAnchor.constraint(equalTo: s.leadingAnchor), web.trailingAnchor.constraint(equalTo: s.trailingAnchor)
        ])
        #if DEBUG
        web.isInspectable = true
        TestHook.start(web)
        #endif
        receiver.onChange = { [weak self] in self?.updatePhoneGps() }
        let nc = NotificationCenter.default
        nc.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in
            self?.foreground = false; self?.receiver.foreground = false; self?.updatePhoneGps()
        }
        nc.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main) { [weak self] _ in
            self?.foreground = true; self?.receiver.foreground = true; self?.updatePhoneGps()
        }
        // Restes d'une écriture interrompue ou d'un partage précédent
        try? FileManager.default.removeItem(at: Self.temp)
        web.load(URLRequest(url: PageHandler.home))
    }

    // MARK: Vers la page

    private func emit(_ type: String, _ payload: Any) {
        // Écran éteint : la page est suspendue par iOS, les positions s'empileraient et arriveraient périmées
        if !foreground && (type == "nmea" || type == "phonenmea") { return }
        guard let data = try? JSONSerialization.data(withJSONObject: ["__native": true, "type": type, "payload": payload]),
              let json = String(data: data, encoding: .utf8) else { return }
        web.evaluateJavaScript("window.postMessage(\(json), '*')", completionHandler: nil)
    }

    private func updatePhoneGps() { phoneGps.update(wanted: phoneGpsWanted && foreground && !receiver.isConnected) }

    // MARK: Appels de la page

    private static func isOurs(_ frame: WKFrameInfo) -> Bool { frame.isMainFrame && frame.securityOrigin.protocol == PageHandler.scheme }
    private static func object(_ arg: Any?) -> [String: Any] {
        guard let s = arg as? String, let o = try? JSONSerialization.jsonObject(with: Data(s.utf8)) as? [String: Any] else { return [:] }
        return o
    }

    func userContentController(_ u: WKUserContentController, didReceive message: WKScriptMessage) {
        guard Self.isOurs(message.frameInfo), let m = message.body as? [String: Any], let name = m["name"] as? String else { return }
        let arg = m["arg"]
        switch name {
        case "connect": receiver.connect(Self.object(arg))
        case "disconnect": receiver.disconnect()
        case "listBluetooth": receiver.bluetooth.list(scan: arg as? Bool ?? false)
        case "sendRaw": receiver.sendRaw(arg as? String ?? "")
        case "sourceTable":
            let o = Self.object(arg)
            SourceTable.fetch(NtripConfig(host: o["host"] as? String ?? "", port: o["port"] as? Int ?? 2101,
                                          user: o["user"] as? String ?? "", pass: o["pass"] as? String ?? "")) { [weak self] ok, text in
                self?.emit("sourcetable", ["ok": ok, "text": text])
            }
        case "phoneGps": phoneGpsWanted = arg as? Bool ?? false; updatePhoneGps()
        case "vibrate": vibrate(arg as? String ?? "[]")
        case "saveFile": saveFile(Self.object(arg))
        case "autoBackup":
            let o = Self.object(arg)
            backup(name: o["name"] as? String ?? "", from: .data(Data((o["content"] as? String ?? "").utf8)))
        case "fileEnd": fileEnd(Self.object(arg))
        case "fileAbort": if let u = pieces.removeValue(forKey: arg as? String ?? "") { Self.discard(u) }
        case "printPdf": printPdf(Self.object(arg))
        case "openMap": if let a = arg as? [Double], a.count == 2 { openMap(a[0], a[1]) }
        case "openAntennaPage": UIApplication.shared.open(URL(string: "http://192.168.10.1/")!)
        default: break
        }
    }

    // MARK: Fichiers

    private static let temp = FileManager.default.temporaryDirectory.appendingPathComponent("rtkterrain")

    private static func tempFile(_ name: String) throws -> URL {
        let dir = temp.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appendingPathComponent(safe(name))
    }
    /// Supprime un fichier temporaire avec son dossier.
    private static func discard(_ file: URL) { try? FileManager.default.removeItem(at: file.deletingLastPathComponent()) }
    private static func safe(_ name: String) -> String {
        let n = name.replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: ":", with: "_")
        return n.isEmpty || n.hasPrefix(".") ? "fichier" : n
    }

    private enum Source { case data(Data), file(URL) }

    /// Copie dans le dossier de l'application, visible dans Fichiers › Sur mon iPhone › RTK Terrain (remplacée si elle existe).
    private func backup(name: String, from source: Source, then: (() -> Void)? = nil) {
        disk.async { [weak self] in
            var result: [String: Any]
            do {
                let to = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent(Self.safe(name))
                switch source {
                case .data(let d): try d.write(to: to, options: .atomic)
                case .file(let f):
                    let part = to.appendingPathExtension("part")
                    try? FileManager.default.removeItem(at: part)
                    try FileManager.default.copyItem(at: f, to: part)
                    // L'ancienne sauvegarde n'est remplacée qu'une fois la nouvelle entièrement écrite
                    if FileManager.default.fileExists(atPath: to.path) { _ = try FileManager.default.replaceItemAt(to, withItemAt: part) }
                    else { try FileManager.default.moveItem(at: part, to: to) }
                }
                let size = (try? FileManager.default.attributesOfItem(atPath: to.path)[.size] as? Int) ?? 0
                result = ["ok": true, "text": "Fichiers/RTK Terrain/\(to.lastPathComponent), \(size / 1024) ko"]
            } catch { result = ["ok": false, "text": error.localizedDescription] }
            DispatchQueue.main.async { self?.emit("backup", result); then?() }
        }
    }

    private func saveFile(_ o: [String: Any]) {
        let content = o["content"] as? String ?? ""
        let data = o["base64"] as? Bool == true ? Data(base64Encoded: content) : Data(content.utf8)
        do {
            guard let data else { throw LinkError("fichier illisible") }
            let f = try Self.tempFile(o["name"] as? String ?? "")
            try data.write(to: f)
            share(f)
        } catch { emit("toast", "Export impossible : \(error.localizedDescription)") }
    }

    private func fileEnd(_ o: [String: Any]) {
        guard let part = pieces.removeValue(forKey: o["id"] as? String ?? "") else { return }
        do {
            let f = try Self.tempFile(o["name"] as? String ?? "")
            try FileManager.default.moveItem(at: part, to: f)
            Self.discard(part)
            let shareIt = o["share"] as? Bool == true
            let next = { [weak self] in if shareIt { self?.share(f) } else { Self.discard(f) } }
            if o["backup"] as? Bool == true { backup(name: f.lastPathComponent, from: .file(f), then: { next() }) } else { next() }
        } catch { emit("backup", ["ok": false, "text": error.localizedDescription]) }
    }

    /// Appels synchrones de bridge.js.
    private func answer(_ name: String, _ arg: String) -> String? {
        switch name {
        case "fileBegin":
            let id = UUID().uuidString
            guard let f = try? Self.tempFile("\(id).part"), FileManager.default.createFile(atPath: f.path, contents: nil) else { return nil }
            pieces[id] = f
            return id
        case "fileAppend":
            guard let nl = arg.firstIndex(of: "\n"), let f = pieces[String(arg[..<nl])], let h = try? FileHandle(forWritingTo: f) else { return nil }
            defer { try? h.close() }
            do { try h.seekToEnd(); try h.write(contentsOf: Data(arg[arg.index(after: nl)...].utf8)); return "ok" } catch { return nil }
        default: return nil
        }
    }

    private func share(_ file: URL) {
        let a = UIActivityViewController(activityItems: [file], applicationActivities: nil)
        a.completionWithItemsHandler = { _, _, _, _ in Self.discard(file) }
        showSheet(a)
    }

    private func showSheet(_ c: UIViewController) {
        c.popoverPresentationController?.sourceView = view
        c.popoverPresentationController?.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.maxY - 60, width: 1, height: 1)
        var top: UIViewController = self
        while let p = top.presentedViewController, !p.isBeingDismissed { top = p }
        top.present(c, animated: true)
    }

    private func printPdf(_ o: [String: Any]) {
        let name = o["name"] as? String ?? "rapport"
        pdf = PdfMaker(html: o["html"] as? String ?? "") { [weak self] data in
            guard let self else { return }
            self.pdf = nil
            guard let data, let f = try? Self.tempFile(name.lowercased().hasSuffix(".pdf") ? name : "\(name).pdf"), (try? data.write(to: f)) != nil else {
                self.emit("toast", "Rapport impossible"); return
            }
            self.share(f)
        }
    }

    // MARK: Téléphone

    /// Motif [marche, pause, marche…] en millisecondes.
    private func vibrate(_ json: String) {
        guard CHHapticEngine.capabilitiesForHardware().supportsHaptics,
              let pattern = try? JSONSerialization.jsonObject(with: Data(json.utf8)) as? [Double] else { return }
        var events: [CHHapticEvent] = [], t = 0.0
        for (i, ms) in pattern.prefix(40).enumerated() {
            if i % 2 == 0 {
                events.append(CHHapticEvent(eventType: .hapticContinuous, parameters: [
                    CHHapticEventParameter(parameterID: .hapticIntensity, value: 1), CHHapticEventParameter(parameterID: .hapticSharpness, value: 0.6)],
                    relativeTime: t, duration: ms / 1000))
            }
            t += ms / 1000
        }
        do {
            if haptics == nil { haptics = try CHHapticEngine(); haptics?.isAutoShutdownEnabled = true; haptics?.playsHapticsOnly = true }
            try haptics?.start()
            try haptics?.makePlayer(with: CHHapticPattern(events: events, parameters: [])).start(atTime: 0)
        } catch { haptics = nil }
    }

    /// Ouvre une position dans Plans, Google Maps ou Waze, selon les applications installées.
    private func openMap(_ lat: Double, _ lon: Double) {
        guard lat.isFinite, lon.isFinite, abs(lat) <= 90, abs(lon) <= 180 else { return }
        let ll = String(format: "%.7f,%.7f", locale: Locale(identifier: "en_US_POSIX"), lat, lon)
        let apps = [("Plans", "maps://?daddr=\(ll)"), ("Google Maps", "comgooglemaps://?daddr=\(ll)"), ("Waze", "waze://?ll=\(ll)&navigate=yes")]
            .compactMap { name, u in URL(string: u).map { (name, $0) } }.filter { UIApplication.shared.canOpenURL($0.1) }
        guard !apps.isEmpty else { emit("toast", "Aucune application de carte"); return }
        if apps.count == 1 { UIApplication.shared.open(apps[0].1); return }
        let sheet = UIAlertController(title: nil, message: nil, preferredStyle: .actionSheet)
        for (name, url) in apps { sheet.addAction(UIAlertAction(title: name, style: .default) { _ in UIApplication.shared.open(url) }) }
        sheet.addAction(UIAlertAction(title: NSLocalizedString("Annuler", comment: ""), style: .cancel))
        showSheet(sheet)
    }

    // MARK: WebKit

    func webView(_ w: WKWebView, decidePolicyFor a: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = a.request.url else { decisionHandler(.cancel); return }
        // La page reste la seule affichée ; les liens s'ouvrent dans Safari
        if url.scheme == PageHandler.scheme || url.scheme == "about" || url.scheme == "blob" { decisionHandler(.allow); return }
        decisionHandler(.cancel)
        if a.navigationType == .linkActivated { openOutside(url) }
    }

    func webView(_ w: WKWebView, createWebViewWith c: WKWebViewConfiguration, for a: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let u = a.request.url { openOutside(u) }
        return nil
    }

    private func openOutside(_ url: URL) {
        if ["http", "https", "mailto", "tel"].contains(url.scheme?.lowercased() ?? "") { UIApplication.shared.open(url) }
    }

    /// iOS a fermé la page (mémoire) : elle est rechargée, et la liaison repart de zéro pour rester d'accord avec elle.
    func webViewWebContentProcessDidTerminate(_ w: WKWebView) {
        receiver.disconnect()
        w.load(URLRequest(url: PageHandler.home))
    }

    func webView(_ w: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping (String?) -> Void) {
        completionHandler(Self.isOurs(frame) && prompt.hasPrefix("rtk:") ? answer(String(prompt.dropFirst(4)), defaultText ?? "") : nil)
    }

    func webView(_ w: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() })
        showSheet(a)
    }

    func webView(_ w: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: NSLocalizedString("Annuler", comment: ""), style: .cancel) { _ in completionHandler(false) })
        a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
        showSheet(a)
    }
}

#if DEBUG
/// Essais dans le simulateur : exécute Documents/essai.js dans la page et écrit le résultat dans Documents/essai.json. Absent des versions publiées.
enum TestHook {
    static func start(_ web: WKWebView) {
        let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        let script = docs.appendingPathComponent("essai.js")
        Timer.scheduledTimer(withTimeInterval: 0.5, repeats: true) { _ in
            guard let js = try? String(contentsOf: script, encoding: .utf8) else { return }
            try? FileManager.default.removeItem(at: script)
            web.callAsyncJavaScript("return JSON.stringify(await (async () => {\(js)\n})(), null, 1)", in: nil, in: .page) { r in
                let text: String
                switch r { case .success(let v): text = v as? String ?? "null"; case .failure(let e): text = "ERREUR \((e as NSError).userInfo)" }
                try? Data(text.utf8).write(to: docs.appendingPathComponent("essai.json"), options: .atomic)
            }
        }
    }
}
#endif
