import Foundation

/// Connexion au récepteur, corrections et état : équivalent de la partie « Connexions » de MainActivity.kt.
final class Receiver {
    let bluetooth = Bluetooth()
    private let emit: (String, Any) -> Void
    private var link: GnssLink?
    private var ntrip: NtripClient?
    private var ntripState = "off"
    private var timer: Timer?
    private let stream = SentenceStream()
    private let rtcm = RtcmCounter()
    private var rtcmBytes = 0, rxBytes = 0, rxLines = 0, ticks = 0
    private var startedAt = Date(), rawUntil = Date.distantPast
    private var linkText = ""
    private var attempt = 0
    private(set) var isConnected = false
    var onChange: (() -> Void)?
    // Liaison coupée par iOS pendant que l'application était en arrière-plan : rétablie au retour
    private var lastConfig: [String: Any] = [:]
    private var lostInBackground = false
    private var resumedAt = Date.distantPast
    var foreground = true {
        didSet {
            guard foreground, !oldValue else { return }
            resumedAt = Date()
            if lostInBackground { connect(lastConfig) }
        }
    }

    init(emit: @escaping (String, Any) -> Void) {
        self.emit = emit
        bluetooth.onDevices = { emit("btdevices", ["devices": $0, "text": $1]) }
    }

    func connect(_ cfg: [String: Any]) {
        reset()
        attempt += 1
        lastConfig = cfg
        lostInBackground = false
        let mine = attempt
        switch cfg["source"] as? String {
        case "tcp":
            let host = cfg["tcpHost"] as? String ?? "", port = cfg["tcpPort"] as? Int ?? 0
            guard !host.isEmpty, let p = UInt16(exactly: port), p > 0 else { status(false, "Connexion impossible : adresse ou port du récepteur invalide"); return }
            open(TcpLink(host: host, port: p), cfg, "Récepteur TCP \(host):\(port)")
        case "bt":
            bluetooth.link(id: cfg["btDevice"] as? String ?? "") { [weak self] result in
                guard let self, self.attempt == mine else { return }
                switch result {
                case .failure(let e): self.status(false, e.localizedDescription)
                case .success(let (l, name)):
                    self.status(false, "Connexion Bluetooth à \(name)…")
                    self.open(l, cfg, "Module Bluetooth \(name) connecté (BLE)")
                }
            }
        case "usb": status(false, "L’iPhone ne lit pas les récepteurs USB : choisis Bluetooth ou Wi-Fi (TCP).")
        default: status(false, "Source inconnue")
        }
    }

    func disconnect() {
        attempt += 1
        lostInBackground = false
        reset()
        status(false, "Déconnecté.")
    }

    func sendRaw(_ text: String) {
        rawUntil = Date().addingTimeInterval(8)
        link?.write(Data("\(text)\r\n".utf8))
    }

    private func open(_ l: GnssLink, _ cfg: [String: Any], _ text: String) {
        link = l
        l.onReady = { [weak self, weak l] error in
            guard let self, let l, self.link === l else { return }
            if let error { self.link = nil; self.status(false, "Connexion impossible : \(error.localizedDescription)"); return }
            self.started(cfg["ntrip"] as? [String: Any] ?? [:], text)
        }
        l.onClosed = { [weak self, weak l] in
            guard let self, let l, self.link === l else { return }
            self.reset()
            self.status(false, "Module déconnecté")
            // Au retour, iOS peut n'annoncer la coupure qu'après quelques instants
            if !self.foreground { self.lostInBackground = true }
            else if Date().timeIntervalSince(self.resumedAt) < 5 { self.connect(self.lastConfig) }
        }
        l.onData = { [weak self] in self?.process($0) }
        l.open()
    }

    private func started(_ cfg: [String: Any], _ text: String) {
        isConnected = true
        linkText = text
        startedAt = Date()
        status(true, text)
        if cfg["enabled"] as? Bool == true {
            let s = { (k: String) in cfg[k] as? String ?? "" }
            let client = NtripClient(NtripConfig(host: s("host"), port: cfg["port"] as? Int ?? 2101, mount: s("mount"), user: s("user"), pass: s("pass")),
                onRtcm: { [weak self] data in
                    guard let self else { return }
                    self.rtcmBytes += data.count
                    self.rtcm.push(data)
                    self.link?.write(data)
                },
                onStatus: { [weak self] text, state in
                    self?.ntripState = state
                    self?.emitNtrip(text)
                })
            ntrip = client
            ntripState = "connecting"
            client.start()
        }
        ticks = 0
        timer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in self?.tick() }
    }

    /// Voyants NTRIP chaque seconde ; octets et phrases reçus toutes les 2 s, pour repérer un mauvais port.
    private func tick() {
        ticks += 1
        if ntrip != nil { emitNtrip(nil) }
        guard ticks % 2 == 0 else { return }
        var hint = ""
        if Date().timeIntervalSince(startedAt) >= 6 {
            if rxBytes == 0 { hint = " · Rien n'arrive : vérifie que le récepteur envoie du NMEA sur ce port (ou sur ce Bluetooth)" }
            else if rxLines == 0 { hint = " · Données illisibles : mauvais débit, essaie 115200, 38400 ou 9600 bauds" }
        }
        status(true, "\(linkText) · reçu \(rxBytes) octets, \(rxLines) phrases NMEA\(hint)")
    }

    private func process(_ data: Data) {
        rxBytes += data.count
        for item in stream.push(data, keepText: Date() < rawUntil) {
            switch item {
            case .text(let t): emit("reply", t)
            case .sentence(let s):
                if s.hasPrefix("$") { rxLines += 1 }
                if s.dropFirst(3).hasPrefix("GGA,") { ntrip?.gga = s }
                emit("nmea", s)
            }
        }
    }

    private func reset() {
        timer?.invalidate()
        ntrip?.stop()
        ntrip = nil
        ntripState = "off"
        rtcmBytes = 0; rxBytes = 0; rxLines = 0
        rtcm.reset()
        stream.reset()
        let l = link
        link = nil
        l?.close()
        isConnected = false
        emitNtrip(nil)
    }

    private func status(_ connected: Bool, _ text: String) {
        emit("status", ["connected": connected, "text": text])
        onChange?()
    }

    private func emitNtrip(_ text: String?) {
        var o: [String: Any] = ["state": ntripState, "rtcmBytes": rtcmBytes,
            "rtcm": ["valid": rtcm.valid, "bad": rtcm.bad, "msgs": Dictionary(uniqueKeysWithValues: rtcm.messages.map { (String($0), $1) })]]
        if let text { o["text"] = text }
        emit("ntrip", o)
    }
}
