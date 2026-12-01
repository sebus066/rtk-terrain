package com.example.centipedemap

/** Compteur de trames RTCM 3 : numéro de message et contrôle CRC-24Q. */
class RtcmCounter {
    private var buf = ByteArray(0)
    private val msgs = HashMap<Int, Int>()
    private var valid = 0
    private var bad = 0

    @Synchronized
    fun reset() {
        buf = ByteArray(0)
        msgs.clear()
        valid = 0
        bad = 0
    }

    @Synchronized
    fun push(chunk: ByteArray) {
        buf += chunk
        while (true) {
            val i = buf.indexOfFirst { it == 0xD3.toByte() }
            if (i < 0) { buf = ByteArray(0); return }
            if (i > 0) buf = buf.copyOfRange(i, buf.size)
            if (buf.size < 3) return
            val len = ((buf[1].toInt() and 0x03) shl 8) or (buf[2].toInt() and 0xFF)
            val total = 3 + len + 3
            if (buf.size < total) return
            val given = ((buf[total - 3].toInt() and 0xFF) shl 16) or
                ((buf[total - 2].toInt() and 0xFF) shl 8) or (buf[total - 1].toInt() and 0xFF)
            if (crc24q(buf, total - 3) == given) {
                valid++
                if (len >= 2) {
                    val msg = ((buf[3].toInt() and 0xFF) shl 4) or ((buf[4].toInt() and 0xFF) shr 4)
                    msgs[msg] = (msgs[msg] ?: 0) + 1
                }
            } else {
                bad++
            }
            buf = buf.copyOfRange(total, buf.size)
        }
    }

    @Synchronized
    fun snapshot(): Triple<Int, Int, Map<Int, Int>> = Triple(valid, bad, HashMap(msgs))

    private fun crc24q(b: ByteArray, len: Int): Int {
        var crc = 0
        for (i in 0 until len) {
            crc = crc xor ((b[i].toInt() and 0xFF) shl 16)
            repeat(8) {
                crc = crc shl 1
                if ((crc and 0x1000000) != 0) crc = crc xor 0x1864CFB
            }
        }
        return crc and 0xFFFFFF
    }
}
