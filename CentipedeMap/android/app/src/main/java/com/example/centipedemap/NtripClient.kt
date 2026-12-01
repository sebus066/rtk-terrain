package com.example.centipedemap

import android.util.Base64
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.net.InetSocketAddress
import java.net.Socket

/**
 * Client NTRIP (v1/v2) : reçoit les corrections RTCM du caster et les transmet au récepteur.
 * Envoie la position GGA du récepteur toutes les 10 s (exigée par le point de montage NEAR).
 */
class NtripClient(
    private val host: String,
    private val port: Int,
    private val mount: String,
    private val user: String,
    private val pass: String,
    private val onRtcm: (ByteArray) -> Unit,
    private val onStatus: (text: String, state: String) -> Unit
) {
    @Volatile private var stopped = true
    @Volatile private var gga: String? = null
    @Volatile private var socket: Socket? = null
    private var thread: Thread? = null

    fun start() {
        stopped = false
        thread = Thread({ loop() }, "ntrip").apply { isDaemon = true; start() }
    }

    fun stop() {
        stopped = true
        try { socket?.close() } catch (_: Exception) { }
        thread?.interrupt()
    }

    fun setGga(line: String) {
        gga = line
    }

    private fun loop() {
        while (!stopped) {
            try {
                session()
            } catch (e: Exception) {
                if (stopped) break
                onStatus("erreur NTRIP : ${e.message}", "error")
            }
            if (stopped) break
            onStatus("coupure du caster, nouvelle tentative dans 5 s", "retry")
            try { Thread.sleep(5000) } catch (_: InterruptedException) { break }
        }
    }

    private fun session() {
        val s = Socket()
        socket = s
        onStatus("connexion au caster $host:$port/$mount…", "connecting")
        s.connect(InetSocketAddress(host, port), 10_000)

        val auth = Base64.encodeToString("$user:$pass".toByteArray(Charsets.ISO_8859_1), Base64.NO_WRAP)
        val request = "GET /$mount HTTP/1.1\r\n" +
            "Host: $host\r\n" +
            "Ntrip-Version: Ntrip/2.0\r\n" +
            "User-Agent: NTRIP RtkTerrain/1.0\r\n" +
            "Authorization: Basic $auth\r\n" +
            "Connection: close\r\n\r\n"
        s.getOutputStream().write(request.toByteArray(Charsets.ISO_8859_1))

        val input = s.getInputStream()
        val buf = ByteArray(4096)
        val acc = ByteArrayOutputStream()
        var end = -1
        // Lecture de l'en-tête de réponse (ICY 200 OK ou HTTP/1.x 200 OK)
        while (end < 0) {
            val n = input.read(buf)
            if (n < 0) throw IOException("caster fermé pendant la négociation")
            acc.write(buf, 0, n)
            val txt = acc.toString(Charsets.ISO_8859_1.name())
            if (!txt.contains("\r\n")) continue
            val first = txt.substringBefore("\r\n")
            if (!(first.startsWith("ICY 200") || Regex("^HTTP/1\\.[01] 200").containsMatchIn(first))) {
                stopped = true
                onStatus("caster refusé : $first", "error")
                s.close()
                return
            }
            end = if (first.startsWith("ICY")) {
                txt.indexOf("\r\n") + 2
            } else {
                val i = txt.indexOf("\r\n\r\n")
                if (i < 0) -1 else i + 4
            }
        }
        val all = acc.toByteArray()
        if (all.size > end) onRtcm(all.copyOfRange(end, all.size))
        onStatus("corrections RTCM reçues de $host/$mount", "streaming")

        // Envoi périodique de la position du récepteur (GGA)
        val ticker = Thread {
            try {
                while (!stopped && !s.isClosed) {
                    gga?.let { s.getOutputStream().write((it + "\r\n").toByteArray(Charsets.ISO_8859_1)) }
                    Thread.sleep(10_000)
                }
            } catch (_: Exception) { }
        }.apply { isDaemon = true; start() }

        try {
            while (!stopped) {
                val n = input.read(buf)
                if (n < 0) break
                onRtcm(buf.copyOf(n))
            }
        } finally {
            ticker.interrupt()
            s.close()
        }
    }
}
