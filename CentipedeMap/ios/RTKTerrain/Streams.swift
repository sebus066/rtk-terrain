import Foundation

/// Extrait les phrases d'un flux qui mélange du texte (NMEA, réponses) et du binaire (RTCM, journaux Unicore).
/// Même comportement que SentenceStream.kt (Android) et nmea-stream.js (ordinateur).
final class SentenceStream {
    enum Item: Equatable { case sentence(String), text(String) }

    // Phrase « $....*XX » ou réponse « #....*XXXXXXXX », composée uniquement de caractères imprimables
    private static let sentence = try! NSRegularExpression(
        pattern: #"\$[A-Za-z]{3,10},[\x20-\x23\x25-\x7e]*\*[0-9A-Fa-f]{2}|#[A-Z][A-Z0-9]{2,20},[\x20-\x7e]*\*[0-9A-Fa-f]{8}"#)
    private var buf = Data()

    func reset() { buf = Data() }

    /// keepText : juste après une commande manuelle, les lignes de texte simple du module sont aussi rendues.
    func push(_ bytes: Data, keepText: Bool = false) -> [Item] {
        buf.append(bytes)
        var out: [Item] = []
        if let end = buf.lastIndex(of: 0x0A) {
            let done = Data(buf[buf.startIndex...end])
            buf = Data(buf[(end + 1)...])
            for line in done.split(separator: 0x0A) {
                let part = String(data: Data(line), encoding: .isoLatin1) ?? ""
                let ns = part as NSString
                var found = false
                for m in Self.sentence.matches(in: part, range: NSRange(location: 0, length: ns.length)) {
                    found = true
                    let s = ns.substring(with: m.range)
                    if s.hasPrefix("#") || s.hasPrefix("$command") || Self.checksumOk(s) { out.append(.sentence(s)) }
                }
                if !found && keepText {
                    let t = part.trimmingCharacters(in: .whitespacesAndNewlines)
                    if !t.isEmpty, t.count <= 300, t.unicodeScalars.allSatisfy({ (0x20...0x7E).contains($0.value) }) { out.append(.text(t)) }
                }
            }
        }
        if buf.count > 8192 { buf = Data(buf.suffix(2048)) }
        return out
    }

    static func checksum(_ body: some StringProtocol) -> UInt8 { body.utf8.reduce(0, ^) }

    private static func checksumOk(_ s: String) -> Bool {
        guard let star = s.lastIndex(of: "*"), let given = UInt8(s[s.index(after: star)...], radix: 16) else { return false }
        return checksum(s[s.index(after: s.startIndex)..<star]) == given
    }
}

/// Compteur de trames RTCM 3 : numéro de message et contrôle CRC-24Q.
final class RtcmCounter {
    private var buf: [UInt8] = []
    private(set) var messages: [Int: Int] = [:]
    private(set) var valid = 0
    private(set) var bad = 0

    func reset() { buf = []; messages = [:]; valid = 0; bad = 0 }

    func push(_ chunk: Data) {
        buf.append(contentsOf: chunk)
        var i = 0
        while let start = buf[i...].firstIndex(of: 0xD3) {
            i = start
            guard buf.count - i >= 3 else { break }
            let len = Int(buf[i + 1] & 0x03) << 8 | Int(buf[i + 2])
            let total = 3 + len + 3
            guard buf.count - i >= total else { break }
            let e = i + total
            let given = UInt32(buf[e - 3]) << 16 | UInt32(buf[e - 2]) << 8 | UInt32(buf[e - 1])
            if Self.crc24q(buf[i..<(e - 3)]) == given {
                valid += 1
                if len >= 2 { messages[Int(buf[i + 3]) << 4 | Int(buf[i + 4]) >> 4, default: 0] += 1 }
            } else {
                bad += 1
            }
            i = e
        }
        // Reste : trame incomplète, ou rien si aucun début de trame
        if i < buf.count, buf[i] == 0xD3 { buf.removeFirst(i) } else { buf.removeAll(keepingCapacity: true) }
    }

    static func crc24q(_ b: ArraySlice<UInt8>) -> UInt32 {
        var crc: UInt32 = 0
        for v in b {
            crc ^= UInt32(v) << 16
            for _ in 0..<8 {
                crc <<= 1
                if crc & 0x1000000 != 0 { crc ^= 0x1864CFB }
            }
        }
        return crc & 0xFFFFFF
    }
}
