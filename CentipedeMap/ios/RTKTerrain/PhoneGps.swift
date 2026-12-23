import CoreLocation
import Foundation

/// GPS de l'iPhone, en relais quand aucun module GNSS n'est connecté. Chaque position est convertie en phrases NMEA
/// (GGA, GST, RMC) : la page les traite comme celles d'un module, avec la qualité « GPS », jamais RTK.
final class PhoneGps: NSObject, CLLocationManagerDelegate {
    private let manager = CLLocationManager()
    private let onLine: (String) -> Void
    private let onState: (String) -> Void
    private var wanted = false
    private var running = false

    init(onLine: @escaping (String) -> Void, onState: @escaping (String) -> Void) {
        self.onLine = onLine; self.onState = onState
        super.init()
        manager.desiredAccuracy = kCLLocationAccuracyBest
        manager.distanceFilter = kCLDistanceFilterNone
        manager.activityType = .otherNavigation
        manager.pausesLocationUpdatesAutomatically = false
        manager.delegate = self
    }

    func update(wanted: Bool) {
        self.wanted = wanted
        guard wanted else {
            if running { running = false; manager.stopUpdatingLocation(); onState("off") }
            return
        }
        guard !running else { return }
        switch manager.authorizationStatus {
        case .notDetermined: manager.requestWhenInUseAuthorization()
        case .authorizedWhenInUse, .authorizedAlways:
            running = true
            manager.startUpdatingLocation()
            onState("on")
            // Position approximative : demande la position exacte, sinon la précision affichée se compte en kilomètres
            if manager.accuracyAuthorization == .reducedAccuracy { manager.requestTemporaryFullAccuracyAuthorization(withPurposeKey: "Leve") }
        default:
            // Service coupé pour tout l'iPhone, ou refusé pour l'application seulement
            DispatchQueue.global().async { [onState] in
                let on = CLLocationManager.locationServicesEnabled()
                DispatchQueue.main.async { onState(on ? "denied" : "disabled") }
            }
        }
    }

    func locationManagerDidChangeAuthorization(_ m: CLLocationManager) {
        if m.authorizationStatus == .denied || m.authorizationStatus == .restricted { running = false; m.stopUpdatingLocation() }
        if m.authorizationStatus != .notDetermined { update(wanted: wanted) }
    }

    func locationManager(_ m: CLLocationManager, didFailWithError error: Error) {}

    func locationManager(_ m: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        // Une position gardée en mémoire par iOS n'est pas une mesure
        guard running, let l = locations.last, l.horizontalAccuracy >= 0, abs(l.timestamp.timeIntervalSinceNow) < 10 else { return }
        Self.sentences(l).forEach(onLine)
    }

    static func sentences(_ l: CLLocation) -> [String] {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: "UTC")!
        let c = cal.dateComponents([.year, .month, .day, .hour, .minute, .second, .nanosecond], from: l.timestamp)
        let f = { (s: String, a: [CVarArg]) in String(format: s, locale: Locale(identifier: "en_US_POSIX"), arguments: a) }
        let t = f("%02d%02d%02d.%02d", [c.hour!, c.minute!, c.second!, c.nanosecond! / 10_000_000])
        let d = f("%02d%02d%02d", [c.day!, c.month!, c.year! % 100])
        let coord = { (v: Double, fmt: String) in f(fmt, [Int(v), (v - Double(Int(v))) * 60]) }
        let lat = coord(abs(l.coordinate.latitude), "%02d%010.7f") + (l.coordinate.latitude >= 0 ? ",N" : ",S")
        let lon = coord(abs(l.coordinate.longitude), "%03d%010.7f") + (l.coordinate.longitude >= 0 ? ",E" : ",W")
        // iOS donne l'altitude au-dessus du niveau de la mer et la hauteur ellipsoïdale ; rien si l'altitude est invalide
        let alt = l.verticalAccuracy > 0 ? f("%.3f,M,%.3f,M", [l.altitude, l.ellipsoidalAltitude - l.altitude]) : ",M,,M"
        let acc = max(l.horizontalAccuracy, 0.1), s = acc / 2.0.squareRoot()
        let vacc = l.verticalAccuracy > 0 ? f("%.3f", [l.verticalAccuracy]) : ""
        // Nombre de satellites : iOS ne le donne pas, le champ reste vide
        return [
            "GPGGA,\(t),\(lat),\(lon),1,,\(f("%.1f", [max(0.5, acc / 4)])),\(alt),,",
            "GPGST,\(t),,,,,\(f("%.3f,%.3f", [s, s])),\(vacc)",
            "GPRMC,\(t),A,\(lat),\(lon),\(f("%.2f,%.1f", [max(0, l.speed) * 1.943844, max(0, l.course)])),\(d),,,A"
        ].map { "$\($0)*" + String(format: "%02X", SentenceStream.checksum($0)) }
    }
}
