package com.example.centipedemap

import org.junit.Assert.assertEquals
import org.junit.Test

class SentenceStreamTest {
    private fun sentence(body: String): String {
        var x = 0
        for (c in body) x = x xor c.code
        return "\$" + body + "*" + x.toString(16).uppercase().padStart(2, '0')
    }

    @Test
    fun extractsSentencesGluedToBinaryData() {
        val gga = sentence("GNGGA,211113.00,4226.37654996,N,00201.92639098,E,4,16,1.1,1351.1025,M,50.7080,M,1.0,0")
        val binary = byteArrayOf(0xD3.toByte(), 0, 5, 1, 10, 2, '$'.code.toByte(), 0x7F, 3)
        val data = binary + (gga + "\r\n").toByteArray(Charsets.ISO_8859_1) + binary +
            (gga + "\r\n").toByteArray(Charsets.ISO_8859_1)
        for (size in listOf(data.size, 7, 1)) {
            val stream = SentenceStream()
            val got = ArrayList<String>()
            var i = 0
            while (i < data.size) {
                val chunk = data.copyOfRange(i, minOf(i + size, data.size))
                got.addAll(stream.push(chunk, chunk.size))
                i += size
            }
            assertEquals(listOf(gga, gga), got)
        }
    }

    @Test
    fun keepsPlainTextRepliesOnlyAfterACommand() {
        val gga = sentence("GNGGA,211113.00,4226.37654996,N,00201.92639098,E,1,16,1.1,1351.1025,M,50.7080,M,,")
        val data = ("OK\r\n" + gga + "\r\nVersion R2000R2.0.0Build6021\r\n").toByteArray(Charsets.ISO_8859_1) +
            byteArrayOf(0xD3.toByte(), 0, 5, 1, 10, '\n'.code.toByte())
        assertEquals(listOf(gga), SentenceStream().push(data, data.size))
        assertEquals(
            listOf(SentenceStream.TEXT + "OK", gga, SentenceStream.TEXT + "Version R2000R2.0.0Build6021"),
            SentenceStream().push(data, data.size, keepText = true)
        )
    }
}
