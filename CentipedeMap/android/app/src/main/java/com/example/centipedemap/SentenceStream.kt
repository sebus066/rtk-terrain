package com.example.centipedemap

// Phrase « $....*XX » ou réponse « #....*XXXXXXXX », composée uniquement de caractères imprimables
private val SENTENCE = Regex(
    """\$[A-Za-z]{3,10},[\x20-\x23\x25-\x7e]*\*[0-9A-Fa-f]{2}|#[A-Z][A-Z0-9]{2,20},[\x20-\x7e]*\*[0-9A-Fa-f]{8}"""
)

/**
 * Extrait les phrases d'un flux qui mélange du texte (NMEA, réponses) et du binaire (RTCM, journaux Unicore).
 * Le binaire arrive souvent juste avant une phrase, sans saut de ligne.
 */
class SentenceStream {
    companion object {
        /** Repère d'une ligne de texte simple (réponse d'un module qui ne parle pas en phrases NMEA). */
        const val TEXT = "\u0001"
    }

    private val buf = StringBuilder()

    @Synchronized
    fun reset() {
        buf.setLength(0)
    }

    /**
     * [keepText] : juste après une commande manuelle, les lignes de texte simple (« OK », version du module…)
     * sont aussi rendues, précédées de [TEXT], pour les modules qui ne répondent pas en phrases NMEA.
     */
    @Synchronized
    fun push(bytes: ByteArray, n: Int, keepText: Boolean = false): List<String> {
        buf.append(String(bytes, 0, n, Charsets.ISO_8859_1))
        val end = buf.lastIndexOf("\n")
        val out = ArrayList<String>()
        if (end >= 0) {
            val done = buf.substring(0, end + 1)
            buf.delete(0, end + 1)
            for (part in done.split('\n')) {
                var found = false
                for (match in SENTENCE.findAll(part)) {
                    val s = match.value
                    found = true
                    if (s.startsWith("#") || s.startsWith("\$command") || checksumOk(s)) out.add(s)
                }
                if (!found && keepText) {
                    val t = part.trim()
                    if (t.isNotEmpty() && t.length <= 300 && t.all { it in ' '..'~' }) out.add(TEXT + t)
                }
            }
        }
        if (buf.length > 8192) buf.delete(0, buf.length - 2048)
        return out
    }

    private fun checksumOk(s: String): Boolean {
        val star = s.lastIndexOf('*')
        var x = 0
        for (i in 1 until star) x = x xor s[i].code
        return x == s.substring(star + 1).toInt(16)
    }
}
