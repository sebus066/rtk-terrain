import CoreBluetooth
import Foundation
import Network

struct LinkError: LocalizedError {
    let errorDescription: String?
    init(_ text: String) { errorDescription = text }
}

extension NWError {
    /// Raison lisible : le texte d'iOS n'est qu'un numéro d'erreur en anglais.
    var clearText: String {
        switch self {
        case .dns: return "serveur introuvable : vérifie l'adresse et Internet"
        case .posix(.ECONNREFUSED): return "connexion refusée : vérifie l'adresse et le port"
        case .posix(.ETIMEDOUT): return "pas de réponse du serveur"
        case .posix(.ENETDOWN), .posix(.ENETUNREACH), .posix(.EHOSTUNREACH), .posix(.ENOTCONN): return "réseau indisponible"
        default: return localizedDescription
        }
    }
}

/// Liaison bidirectionnelle avec le récepteur GNSS : NMEA en lecture, RTCM en écriture. Tout se passe sur le fil principal.
protocol GnssLink: AnyObject {
    var onData: ((Data) -> Void)? { get set }
    /// nil : liaison prête ; sinon la raison de l'échec. Appelé une seule fois.
    var onReady: ((Error?) -> Void)? { get set }
    /// Liaison perdue après avoir été prête.
    var onClosed: (() -> Void)? { get set }
    func open()
    func write(_ data: Data)
    func close()
}

/// Récepteur en réseau : Wi-Fi de l'antenne ou réseau local.
final class TcpLink: GnssLink {
    var onData: ((Data) -> Void)?
    var onReady: ((Error?) -> Void)?
    var onClosed: (() -> Void)?
    private let connection: NWConnection
    private var ready = false, closed = false
    private var lastError: String?

    init(host: String, port: UInt16) {
        let tcp = NWProtocolTCP.Options()
        tcp.noDelay = true
        tcp.enableKeepalive = true
        tcp.keepaliveIdle = 10
        connection = NWConnection(host: NWEndpoint.Host(host), port: NWEndpoint.Port(rawValue: port) ?? 9001, using: NWParameters(tls: nil, tcp: tcp))
    }

    func open() {
        connection.stateUpdateHandler = { [weak self] state in
            guard let self, !self.closed else { return }
            switch state {
            case .ready:
                self.ready = true
                self.finish(nil)
                self.receive()
            case .waiting(let e):
                // L'autorisation « réseau local » peut être en cours : attente jusqu'au délai, sauf refus net du récepteur
                self.lastError = Self.explain(e, self.connection.currentPath)
                if case .posix(.ECONNREFUSED) = e { self.fail(self.lastError ?? "") }
            case .failed(let e): self.fail(Self.explain(e, self.connection.currentPath))
            default: break
            }
        }
        connection.start(queue: .main)
        DispatchQueue.main.asyncAfter(deadline: .now() + 12) { [weak self] in
            guard let self, !self.ready, !self.closed else { return }
            self.fail(self.lastError ?? "le récepteur ne répond pas")
        }
    }

    static func explain(_ e: NWError, _ path: NWPath?) -> String {
        if path?.unsatisfiedReason == .localNetworkDenied {
            return "accès au réseau local refusé : active-le dans Réglages › RTK Terrain › Réseau local"
        }
        if case .posix(.ECONNREFUSED) = e { return "connexion refusée par le récepteur (vérifie le port)" }
        return e.clearText
    }

    private func finish(_ e: Error?) { let f = onReady; onReady = nil; f?(e) }

    private func fail(_ text: String) {
        let was = ready
        close()
        if was { onClosed?() } else { finish(LinkError(text)) }
    }

    private func receive() {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 16384) { [weak self] data, _, done, error in
            guard let self, !self.closed else { return }
            if let data, !data.isEmpty { self.onData?(data) }
            if self.closed { return }
            if done || error != nil { self.fail("connexion perdue"); return }
            self.receive()
        }
    }

    func write(_ data: Data) { if ready && !closed { connection.send(content: data, completion: .contentProcessed { _ in }) } }

    func close() {
        guard !closed else { return }
        closed = true
        connection.cancel()
    }
}

/// Recherche et connexion des modules Bluetooth basse consommation. (iOS n'ouvre pas le Bluetooth classique « SPP » aux applications.)
final class Bluetooth: NSObject, CBCentralManagerDelegate {
    private var central: CBCentralManager?
    private var seen: [UUID: (peripheral: CBPeripheral, name: String, rssi: Int)] = [:]
    private var order: [UUID] = []
    private var scanning = false
    private var whenReady: [(String?) -> Void] = []
    fileprivate weak var active: BleLink?
    var onDevices: (([[String: String]], String) -> Void)?

    /// Accès déjà demandé et accordé : la liste peut se préparer sans faire surgir la fenêtre d'autorisation.
    static var authorized: Bool { CBCentralManager.authorization == .allowedAlways }

    var devices: [[String: String]] {
        order.compactMap { id in seen[id].map { ["id": "ble:\(id.uuidString)", "name": "\($0.name) (BLE, \($0.rssi) dBm)"] } }
    }

    private func problem(_ state: CBManagerState) -> String? {
        switch state {
        case .poweredOn: return nil
        case .poweredOff: return "Le Bluetooth est désactivé : active-le, puis appuie sur « Rechercher »."
        case .unauthorized: return "Autorisation Bluetooth refusée : active-la dans Réglages › RTK Terrain › Bluetooth."
        default: return "Bluetooth indisponible sur cet appareil."
        }
    }

    /// Attend que le Bluetooth soit prêt ; « action » reçoit la raison en cas d'échec.
    private func prepare(_ action: @escaping (String?) -> Void) {
        if let c = central, c.state != .unknown, c.state != .resetting { action(problem(c.state)); return }
        whenReady.append(action)
        if central == nil { central = CBCentralManager(delegate: self, queue: .main) }
    }

    func centralManagerDidUpdateState(_ c: CBCentralManager) {
        guard c.state != .unknown, c.state != .resetting else { return }
        let waiting = whenReady
        whenReady = []
        waiting.forEach { $0(problem(c.state)) }
        if c.state != .poweredOn { scanning = false; active?.lost("Bluetooth désactivé") }
    }

    func list(scan: Bool) {
        guard scan else {
            onDevices?(devices, order.isEmpty ? "Allume le module, puis appuie sur « Rechercher »." : "")
            return
        }
        prepare { [weak self] error in
            guard let self, let c = self.central else { return }
            if let error { self.onDevices?(self.devices, error); return }
            if self.scanning { return }
            self.scanning = true
            self.seen = [:]
            self.order = []
            self.onDevices?([], "Recherche des modules BLE pendant 8 s…")
            c.scanForPeripherals(withServices: nil)
            DispatchQueue.main.asyncAfter(deadline: .now() + 8) {
                guard self.scanning else { return }
                self.scanning = false
                if c.state == .poweredOn { c.stopScan() }
                self.onDevices?(self.devices, self.order.isEmpty
                    ? "Aucun module trouvé. L’iPhone voit seulement les modules BLE, pas le Bluetooth classique." : "Recherche terminée.")
            }
        }
    }

    func centralManager(_ c: CBCentralManager, didDiscover p: CBPeripheral, advertisementData ad: [String: Any], rssi: NSNumber) {
        guard let name = ad[CBAdvertisementDataLocalNameKey] as? String ?? p.name, !name.isEmpty else { return }   // appareils sans nom ignorés
        let isNew = seen[p.identifier] == nil
        seen[p.identifier] = (p, name, rssi.intValue)
        if isNew { order.append(p.identifier); onDevices?(devices, "Recherche en cours…") }
    }

    /// Prépare la liaison avec un module trouvé ou déjà utilisé (identifiant « ble:UUID »).
    func link(id: String, done: @escaping (Result<(BleLink, String), Error>) -> Void) {
        guard id.hasPrefix("ble:"), let uuid = UUID(uuidString: String(id.dropFirst(4))) else {
            done(.failure(LinkError("Choisis un module Bluetooth."))); return
        }
        prepare { [weak self] error in
            guard let self, let c = self.central else { return }
            if let error { done(.failure(LinkError(error))); return }
            guard let p = self.seen[uuid]?.peripheral ?? c.retrievePeripherals(withIdentifiers: [uuid]).first else {
                done(.failure(LinkError("Module introuvable : appuie sur « Rechercher »."))); return
            }
            let l = BleLink(central: c, peripheral: p)
            self.active = l
            done(.success((l, self.seen[uuid]?.name ?? p.name ?? "BLE")))
        }
    }

    func centralManager(_ c: CBCentralManager, didConnect p: CBPeripheral) {
        if active?.peripheral === p { active?.connected() } else { c.cancelPeripheralConnection(p) }
    }
    func centralManager(_ c: CBCentralManager, didFailToConnect p: CBPeripheral, error: Error?) {
        if active?.peripheral === p { active?.lost("connexion BLE refusée (code \((error as NSError?)?.code ?? 0))") }
    }
    func centralManager(_ c: CBCentralManager, didDisconnectPeripheral p: CBPeripheral, error: Error?) {
        if active?.peripheral === p { active?.lost(error?.localizedDescription ?? "connexion BLE perdue") }
    }
}

/// Liaison série sur BLE : service Nordic UART (ESP32, modules RTK BLE), service FFE0/FFE1 (HM-10 et compatibles),
/// ou autre service propriétaire avec une caractéristique en écriture et une en notification.
final class BleLink: NSObject, GnssLink, CBPeripheralDelegate {
    var onData: ((Data) -> Void)?
    var onReady: ((Error?) -> Void)?
    var onClosed: (() -> Void)?
    let peripheral: CBPeripheral
    private weak var central: CBCentralManager?
    private var rx: CBCharacteristic?
    private var pendingServices = 0
    private var ready = false, closed = false, waitingAck = false
    private var queue = Data()

    private static let nus = CBUUID(string: "6E400001-B5A3-F393-E0A9-E50E24DCCA9E")
    private static let nusRx = CBUUID(string: "6E400002-B5A3-F393-E0A9-E50E24DCCA9E")
    private static let nusTx = CBUUID(string: "6E400003-B5A3-F393-E0A9-E50E24DCCA9E")
    private static let hm10 = CBUUID(string: "FFE0")
    private static let hm10Ch = CBUUID(string: "FFE1")

    init(central: CBCentralManager, peripheral: CBPeripheral) {
        self.central = central
        self.peripheral = peripheral
        super.init()
        peripheral.delegate = self
    }

    func open() {
        central?.connect(peripheral)
        DispatchQueue.main.asyncAfter(deadline: .now() + 20) { [weak self] in
            guard let self, !self.ready, !self.closed else { return }
            self.lost("le module BLE ne répond pas (allumé ? à portée ?)")
        }
    }

    fileprivate func connected() { if !closed { peripheral.discoverServices(nil) } }

    fileprivate func lost(_ reason: String) {
        guard !closed else { return }
        let was = ready
        close()
        if was { onClosed?() } else { let f = onReady; onReady = nil; f?(LinkError(reason)) }
    }

    func peripheral(_ p: CBPeripheral, didDiscoverServices error: Error?) {
        let services = p.services ?? []
        pendingServices = services.count
        if services.isEmpty { lost("ce module BLE n'a pas de service série (Nordic UART ou FFE0)"); return }
        services.forEach { p.discoverCharacteristics(nil, for: $0) }
    }

    func peripheral(_ p: CBPeripheral, didDiscoverCharacteristicsFor service: CBService, error: Error?) {
        pendingServices -= 1
        guard pendingServices == 0, !closed else { return }
        guard let (w, n) = findSerial(p) else { lost("ce module BLE n'a pas de service série (Nordic UART ou FFE0)"); return }
        rx = w
        p.setNotifyValue(true, for: n)
    }

    private func findSerial(_ p: CBPeripheral) -> (CBCharacteristic, CBCharacteristic)? {
        let services = p.services ?? []
        if let s = services.first(where: { $0.uuid == Self.nus }),
           let r = s.characteristics?.first(where: { $0.uuid == Self.nusRx }), let t = s.characteristics?.first(where: { $0.uuid == Self.nusTx }) { return (r, t) }
        if let c = services.first(where: { $0.uuid == Self.hm10 })?.characteristics?.first(where: { $0.uuid == Self.hm10Ch }) { return (c, c) }
        for s in services where !(s.uuid.uuidString.count == 4 && s.uuid.uuidString.hasPrefix("18")) {   // 18xx : services standards (batterie, infos…)
            let w = s.characteristics?.first { !$0.properties.isDisjoint(with: [.write, .writeWithoutResponse]) }
            let n = s.characteristics?.first { !$0.properties.isDisjoint(with: [.notify, .indicate]) }
            if let w, let n { return (w, n) }
        }
        return nil
    }

    func peripheral(_ p: CBPeripheral, didUpdateNotificationStateFor c: CBCharacteristic, error: Error?) {
        guard !closed, !ready else { return }
        if let error { lost("réception BLE refusée (\(error.localizedDescription))"); return }
        ready = true
        let f = onReady; onReady = nil; f?(nil)
    }

    func peripheral(_ p: CBPeripheral, didUpdateValueFor c: CBCharacteristic, error: Error?) {
        if !closed, let v = c.value, !v.isEmpty { onData?(v) }
    }

    /// Envoi découpé à la taille des paquets BLE, au rythme accepté par le module.
    func write(_ data: Data) {
        guard ready, !closed else { return }
        // Module trop lent : les corrections en attente sont périmées, seules les nouvelles comptent
        if queue.count > 32768 { queue = Data() }
        queue.append(data)
        flush()
    }

    private func flush() {
        guard let rx, !closed else { return }
        let noResponse = rx.properties.contains(.writeWithoutResponse)
        let size = max(20, peripheral.maximumWriteValueLength(for: noResponse ? .withoutResponse : .withResponse))
        while !queue.isEmpty {
            if noResponse ? !peripheral.canSendWriteWithoutResponse : waitingAck { return }
            let part = Data(queue.prefix(size))
            queue = Data(queue.dropFirst(part.count))
            peripheral.writeValue(part, for: rx, type: noResponse ? .withoutResponse : .withResponse)
            if !noResponse { waitingAck = true }
        }
    }

    func peripheralIsReady(toSendWriteWithoutResponse p: CBPeripheral) { flush() }
    func peripheral(_ p: CBPeripheral, didWriteValueFor c: CBCharacteristic, error: Error?) { waitingAck = false; flush() }

    func close() {
        guard !closed else { return }
        closed = true
        if central?.state == .poweredOn { central?.cancelPeripheralConnection(peripheral) }
    }
}
