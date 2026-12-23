import Foundation
import Network

struct NtripConfig {
    let host: String, port: UInt16, mount: String, user: String, pass: String

    init(host: String, port: Int, mount: String = "", user: String, pass: String) {
        self.host = host; self.port = UInt16(exactly: port) ?? 2101; self.mount = mount; self.user = user; self.pass = pass
    }

    func request(_ path: String) -> Data {
        let pair = "\(user):\(pass)"
        let auth = (pair.data(using: .isoLatin1) ?? Data(pair.utf8)).base64EncodedString()
        // Un retour à la ligne dans un réglage ne doit pas pouvoir ajouter une ligne à la requête
        let clean = { (s: String) in s.components(separatedBy: .newlines).joined() }
        return Data(("GET /\(clean(path)) HTTP/1.1\r\nHost: \(clean(host))\r\nNtrip-Version: Ntrip/2.0\r\n" +
            "User-Agent: NTRIP RtkTerrain/1.0\r\nAuthorization: Basic \(auth)\r\nConnection: close\r\n\r\n").utf8)
    }

    func connection() -> NWConnection {
        let tcp = NWProtocolTCP.Options()
        tcp.connectionTimeout = 10
        tcp.enableKeepalive = true
        tcp.keepaliveIdle = 15
        return NWConnection(host: NWEndpoint.Host(host), port: NWEndpoint.Port(rawValue: port) ?? 2101, using: NWParameters(tls: nil, tcp: tcp))
    }

    static func accepted(_ firstLine: String) -> Bool {
        firstLine.hasPrefix("ICY 200") || firstLine.hasPrefix("HTTP/1.1 200") || firstLine.hasPrefix("HTTP/1.0 200")
    }
}

/// Client NTRIP (v1/v2) : reçoit les corrections RTCM du caster et les transmet au récepteur.
/// Envoie la position GGA du récepteur toutes les 10 s (exigée par le point de montage NEAR).
final class NtripClient {
    private let config: NtripConfig
    private let onRtcm: (Data) -> Void
    private let onStatus: (String, String) -> Void
    private var connection: NWConnection?
    private var stopped = true
    private var header: Data? = Data()
    private var ggaTimer: Timer?
    private var lastData = Date()
    var gga: String?

    init(_ config: NtripConfig, onRtcm: @escaping (Data) -> Void, onStatus: @escaping (String, String) -> Void) {
        self.config = config; self.onRtcm = onRtcm; self.onStatus = onStatus
    }

    func start() { stopped = false; session() }

    func stop() {
        stopped = true
        ggaTimer?.invalidate()
        connection?.cancel()
        connection = nil
    }

    private func session() {
        guard !stopped else { return }
        header = Data()
        onStatus("connexion au caster \(config.host):\(config.port)/\(config.mount)…", "connecting")
        let c = config.connection()
        connection = c
        c.stateUpdateHandler = { [weak self, weak c] state in
            guard let self, let c, self.connection === c else { return }
            switch state {
            case .ready:
                c.send(content: self.config.request(self.config.mount), completion: .contentProcessed { _ in })
                self.receive(c)
            case .waiting(let e), .failed(let e): self.retry("erreur NTRIP : \(e.clearText)")
            default: break
            }
        }
        c.start(queue: .main)
        lastData = Date()
        ggaTimer?.invalidate()
        var ticks = 0
        ggaTimer = Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { [weak self] _ in
            guard let self else { return }
            // Plus rien depuis 40 s : liaison morte sans coupure annoncée (changement de réseau, zone blanche)
            if Date().timeIntervalSince(self.lastData) > 40 { self.retry("erreur NTRIP : le caster n'envoie plus rien"); return }
            if self.header == nil, ticks % 5 == 0 { self.sendGga() }
            if self.header == nil { ticks += 1 }
        }
    }

    private func sendGga() {
        if let gga { connection?.send(content: Data("\(gga)\r\n".utf8), completion: .contentProcessed { _ in }) }
    }

    private func retry(_ error: String?) {
        ggaTimer?.invalidate()
        connection?.cancel()
        connection = nil
        guard !stopped else { return }
        if let error { onStatus(error, "error") }
        onStatus("coupure du caster, nouvelle tentative dans 5 s", "retry")
        DispatchQueue.main.asyncAfter(deadline: .now() + 5) { [weak self] in
            if let self, self.connection == nil { self.session() }
        }
    }

    private func receive(_ c: NWConnection) {
        c.receive(minimumIncompleteLength: 1, maximumLength: 16384) { [weak self] data, _, done, error in
            guard let self, self.connection === c, !self.stopped else { return }
            if let data, !data.isEmpty { self.lastData = Date(); self.handle(data) }
            guard self.connection === c, !self.stopped else { return }
            if done || error != nil { self.retry(self.header == nil ? nil : "erreur NTRIP : caster fermé pendant la négociation"); return }
            self.receive(c)
        }
    }

    private func handle(_ data: Data) {
        guard var h = header else { onRtcm(data); return }
        h.append(data)
        header = h
        guard let eol = h.range(of: Data("\r\n".utf8)) else { return }
        let first = String(data: h[..<eol.lowerBound], encoding: .isoLatin1) ?? ""
        guard NtripConfig.accepted(first) else {
            stop()
            onStatus("caster refusé : \(first)", "error")
            return
        }
        // NTRIP 1 (ICY) : les données suivent la première ligne ; NTRIP 2 : après la ligne vide
        guard let end = first.hasPrefix("ICY") ? eol.upperBound : h.range(of: Data("\r\n\r\n".utf8))?.upperBound else { return }
        header = nil
        onStatus("corrections RTCM reçues de \(config.host)/\(config.mount)", "streaming")
        if end < h.endIndex { onRtcm(Data(h[end...])) }
    }
}

/// Table des sources du caster (liste des stations).
enum SourceTable {
    static func fetch(_ config: NtripConfig, done: @escaping (Bool, String) -> Void) {
        let c = config.connection()
        var all = Data()
        var finished = false
        let marker = Data("ENDSOURCETABLE".utf8)
        func finish(_ error: String?) {
            guard !finished else { return }
            finished = true
            c.cancel()
            let (ok, text) = parse(all)
            if ok { done(true, text) } else { done(false, error ?? text) }
        }
        func receive() {
            c.receive(minimumIncompleteLength: 1, maximumLength: 65536) { data, _, end, error in
                if finished { return }
                if let data {
                    let from = max(all.count - marker.count, 0)
                    all.append(data)
                    if all.range(of: marker, in: from..<all.count) != nil { finish(nil); return }
                }
                if end || error != nil { finish(nil) } else { receive() }
            }
        }
        c.stateUpdateHandler = { state in
            switch state {
            case .ready: c.send(content: config.request(""), completion: .contentProcessed { _ in }); receive()
            case .waiting(let e), .failed(let e): finish(e.clearText)
            default: break
            }
        }
        c.start(queue: .main)
        DispatchQueue.main.asyncAfter(deadline: .now() + 20) { finish(nil) }
    }

    /// Ne garde que les lignes STR (la table complète dépasse 290 ko).
    static func parse(_ data: Data) -> (Bool, String) {
        let crlf = Data("\r\n".utf8)
        let first = data.range(of: crlf).map { String(data: data[..<$0.lowerBound], encoding: .isoLatin1) ?? "" } ?? ""
        guard first.hasPrefix("SOURCETABLE 200") || NtripConfig.accepted(first) else { return (false, first.isEmpty ? "réponse vide du caster" : first) }
        var body = data
        if let sep = data.range(of: Data("\r\n\r\n".utf8)) {
            let head = (String(data: data[..<sep.lowerBound], encoding: .isoLatin1) ?? "").lowercased()
            body = Data(data[sep.upperBound...])
            if head.range(of: #"transfer-encoding:\s*chunked"#, options: .regularExpression) != nil {
                // NTRIP 2 en blocs : « taille en hexadécimal », données, …, « 0 »
                var out = Data(), i = body.startIndex
                while let eol = body.range(of: crlf, in: i..<body.endIndex),
                      let n = Int((String(data: body[i..<eol.lowerBound], encoding: .isoLatin1) ?? "").trimmingCharacters(in: .whitespaces), radix: 16), n > 0 {
                    let stop = min(body.endIndex, eol.upperBound + n)
                    out.append(body[eol.upperBound..<stop])
                    i = min(body.endIndex, stop + 2)
                }
                body = out
            }
        }
        let text = String(data: body, encoding: .utf8) ?? String(data: body, encoding: .isoLatin1) ?? ""
        let rows = text.split(whereSeparator: \.isNewline).filter { $0.hasPrefix("STR;") }
        return rows.isEmpty ? (false, first) : (true, rows.joined(separator: "\n"))
    }
}
