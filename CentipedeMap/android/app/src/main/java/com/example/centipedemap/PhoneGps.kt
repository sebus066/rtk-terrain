package com.example.centipedemap

import android.annotation.SuppressLint
import android.content.Context
import android.location.GnssStatus
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import java.util.Calendar
import java.util.Locale
import java.util.TimeZone
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.sqrt

/**
 * GPS du téléphone, en relais quand aucun module GNSS n'est connecté.
 * Chaque position Android est convertie en phrases NMEA (GGA, GST, RMC) : la page les traite
 * comme celles d'un module, avec la qualité « GPS » (précision de quelques mètres, jamais RTK).
 */
class PhoneGps(
    private val context: Context,
    private val handler: Handler,
    private val onLine: (String) -> Unit
) {
    private val lm = context.getSystemService(LocationManager::class.java)
    private var usedSats = 0
    var running = false
        private set

    private val listener = object : LocationListener {
        override fun onLocationChanged(l: Location) = emitFix(l)
        override fun onProviderEnabled(provider: String) {}
        override fun onProviderDisabled(provider: String) {}
        @Deprecated("Deprecated in Java")
        override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}
    }

    private val satellites = object : GnssStatus.Callback() {
        override fun onSatelliteStatusChanged(status: GnssStatus) {
            var n = 0
            for (i in 0 until status.satelliteCount) if (status.usedInFix(i)) n++
            usedSats = n
        }
    }

    /** La localisation du téléphone est-elle activée ? */
    fun providerEnabled(): Boolean = runCatching { lm.isProviderEnabled(LocationManager.GPS_PROVIDER) }.getOrDefault(false)

    /** Démarre l'écoute (l'autorisation de localisation doit déjà être accordée). */
    @SuppressLint("MissingPermission")
    fun start(): Boolean {
        if (running) return true
        return runCatching {
            lm.requestLocationUpdates(LocationManager.GPS_PROVIDER, 1000L, 0f, listener, handler.looper)
            lm.registerGnssStatusCallback(satellites, handler)
            running = true
        }.isSuccess
    }

    fun stop() {
        if (!running) return
        runCatching { lm.removeUpdates(listener) }
        runCatching { lm.unregisterGnssStatusCallback(satellites) }
        running = false
    }

    private fun emitFix(l: Location) {
        val c = Calendar.getInstance(TimeZone.getTimeZone("UTC")).apply { timeInMillis = l.time }
        val t = String.format(Locale.US, "%02d%02d%02d.%02d", c.get(Calendar.HOUR_OF_DAY), c.get(Calendar.MINUTE),
            c.get(Calendar.SECOND), c.get(Calendar.MILLISECOND) / 10)
        val d = String.format(Locale.US, "%02d%02d%02d", c.get(Calendar.DAY_OF_MONTH), c.get(Calendar.MONTH) + 1, c.get(Calendar.YEAR) % 100)
        val lat = coord(abs(l.latitude), 2) + if (l.latitude >= 0) ",N" else ",S"
        val lon = coord(abs(l.longitude), 3) + if (l.longitude >= 0) ",E" else ",W"
        // Android donne la hauteur au-dessus de l'ellipsoïde WGS84 ; Android 14+ donne aussi l'altitude (géoïde)
        val ellips = if (l.hasAltitude()) l.altitude else 0.0
        val msl = if (Build.VERSION.SDK_INT >= 34 && l.hasMslAltitude()) l.mslAltitudeMeters else ellips
        val acc = if (l.hasAccuracy()) l.accuracy.toDouble() else 10.0
        val vacc = if (l.hasVerticalAccuracy()) l.verticalAccuracyMeters.toDouble() else acc * 1.5
        val sats = if (usedSats > 0) usedSats else 4
        val hdop = max(0.5, acc / 4)
        onLine(sentence(String.format(Locale.US, "GPGGA,%s,%s,%s,1,%02d,%.1f,%.3f,M,%.3f,M,,", t, lat, lon, sats, hdop, msl, ellips - msl)))
        // Écarts-types : la précision Android (rayon à 68 %) répartie sur latitude et longitude
        val s = acc / sqrt(2.0)
        onLine(sentence(String.format(Locale.US, "GPGST,%s,,,,,%.3f,%.3f,%.3f", t, s, s, vacc)))
        val knots = if (l.hasSpeed()) l.speed * 1.943844 else 0.0
        val course = if (l.hasBearing()) l.bearing.toDouble() else 0.0
        onLine(sentence(String.format(Locale.US, "GPRMC,%s,A,%s,%s,%.2f,%.1f,%s,,,A", t, lat, lon, knots, course, d)))
    }

    private fun coord(v: Double, degDigits: Int): String {
        val deg = v.toInt()
        val min = (v - deg) * 60
        return String.format(Locale.US, if (degDigits == 2) "%02d%010.7f" else "%03d%010.7f", deg, min)
    }

    private fun sentence(body: String): String {
        var x = 0
        for (ch in body) x = x xor ch.code
        return String.format(Locale.US, "$%s*%02X", body, x)
    }
}
