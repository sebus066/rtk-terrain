package com.example.centipedemap

import com.hoho.android.usbserial.driver.UsbSerialPort
import java.net.Socket

/** Liaison bidirectionnelle avec le récepteur GNSS : NMEA en lecture, RTCM en écriture. */
interface Link {
    /** Retourne le nombre d'octets lus, 0 si rien (délai dépassé), -1 si fermé. */
    fun read(buf: ByteArray): Int
    fun write(bytes: ByteArray)
    fun close()
}

class UsbLink(private val port: UsbSerialPort) : Link {
    // Lecture bloquante (délai 0) : avec un délai, la bibliothèque USB peut perdre des octets.
    // La fermeture du port interrompt la lecture.
    override fun read(buf: ByteArray): Int = port.read(buf, 0)

    // Les corrections RTCM, les commandes et la relance écrivent depuis des fils différents
    @Synchronized
    override fun write(bytes: ByteArray) {
        port.write(bytes, 1000)
    }

    override fun close() {
        try { port.close() } catch (_: Exception) { }
    }
}

class TcpLink(private val socket: Socket) : Link {
    override fun read(buf: ByteArray): Int = socket.getInputStream().read(buf)

    override fun write(bytes: ByteArray) {
        val out = socket.getOutputStream()
        out.write(bytes)
        out.flush()
    }

    override fun close() {
        try { socket.close() } catch (_: Exception) { }
    }
}
