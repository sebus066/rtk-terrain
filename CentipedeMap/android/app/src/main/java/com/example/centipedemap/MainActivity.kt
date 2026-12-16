package com.example.centipedemap

import android.app.Activity
import android.app.PendingIntent
import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothManager
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanResult
import android.content.pm.PackageManager
import android.provider.Settings
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ApplicationInfo
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbManager
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.webkit.WebViewClient
import android.content.ContentValues
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.VibrationEffect
import android.os.Vibrator
import android.print.PrintAttributes
import android.print.PrintManager
import android.provider.MediaStore
import android.widget.FrameLayout
import android.window.OnBackInvokedDispatcher
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import com.hoho.android.usbserial.driver.UsbSerialPort
import com.hoho.android.usbserial.driver.UsbSerialProber
import org.json.JSONArray
import org.json.JSONObject
import android.util.Base64
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.net.InetSocketAddress
import java.net.Socket
import java.util.concurrent.Executors

private const val ACTION_USB_PERMISSION = "com.example.centipedemap.USB_PERMISSION"
private const val REQ_FILE = 41
private const val REQ_BT = 43
private const val REQ_LOC = 44
private const val BACKUP_DIR = "RTK Terrain"
private val GGA_LINE = Regex("^\\$[A-Z]{2}GGA,")
private val CRLF = "\r\n".toByteArray(Charsets.ISO_8859_1)

class MainActivity : Activity() {
    private lateinit var web: WebView
    private val usb by lazy { getSystemService(USB_SERVICE) as UsbManager }
    private val btAdapter: BluetoothAdapter? by lazy { (getSystemService(BLUETOOTH_SERVICE) as BluetoothManager?)?.adapter }
    // Modules Bluetooth connus (appairés ou trouvés par la recherche BLE) : identifiant → nom
    private val btSeen = LinkedHashMap<String, String>()
    private var btAfterPermission: (() -> Unit)? = null
    private var bleScanning = false
    private val mainHandler = Handler(Looper.getMainLooper())
    // GPS du téléphone : relais quand aucun module n'est connecté (réglage de la page, écran au premier plan)
    private val phoneGps by lazy { PhoneGps(this, mainHandler) { line -> emit("phonenmea", line) } }
    @Volatile private var phoneGpsWanted = false
    private var foreground = false
    private var locationAsked = false

    @Volatile private var link: Link? = null
    @Volatile private var ntrip: NtripClient? = null
    @Volatile private var pendingUsb: JSONObject? = null
    private var permissionAskedAt = 0L
    // Connexions, déconnexions et commandes : un seul fil, dans l'ordre des appels
    private val io = Executors.newSingleThreadExecutor()
    @Volatile private var lastRxAt = 0L
    private val stream = SentenceStream()   // extrait les phrases d'un flux mêlé de binaire
    @Volatile private var lastRtcmAt = 0L
    @Volatile private var rtcmBytes = 0L
    @Volatile private var rxBytes = 0L      // octets reçus du module
    @Volatile private var rxLines = 0L      // phrases NMEA reçues du module
    @Volatile private var rawUntil = 0L     // fin de la fenêtre où le texte simple du module est montré (après une commande)
    @Volatile private var linkStartAt = 0L  // début de la connexion (diagnostic)
    private var linkText = ""
    /** Statut du module toutes les 2 s : octets et phrases reçus, pour diagnostiquer un mauvais port ou débit. */
    private val rxTick = object : Runnable {
        override fun run() {
            if (link != null) {
                val secs = (SystemClock.elapsedRealtime() - linkStartAt) / 1000
                val hint = when {
                    secs < 6 -> ""
                    rxBytes == 0L -> " · Rien n'arrive : vérifie que le récepteur envoie du NMEA sur ce port (ou sur ce Bluetooth)"
                    rxLines == 0L -> " · Données illisibles : mauvais débit, essaie 115200, 38400 ou 9600 bauds"
                    else -> ""
                }
                status(true, "$linkText · reçu $rxBytes octets, $rxLines phrases NMEA$hint")
                mainHandler.postDelayed(this, 2000)
            }
        }
    }
    private val rtcm = RtcmCounter()
    // Choix de fichier (import, restauration, photo) demandé par la page
    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private var cameraUri: Uri? = null
    private var printView: WebView? = null
    @Volatile private var ntripState = "off"

    /** Compteur d'octets et état NTRIP envoyés à l'interface chaque seconde (voyants). */
    private val ntripTick = object : Runnable {
        override fun run() {
            if (ntrip != null) {
                emit("ntrip", ntripPayload(ntripState, null))
                mainHandler.postDelayed(this, 1000)
            }
        }
    }

    private val permissionReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (intent.action != ACTION_USB_PERMISSION) return
            val cfg = pendingUsb ?: return
            pendingUsb = null
            if (intent.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false)) {
                io.execute { runCatching { connectUsb(cfg) }.onFailure { status(false, "Erreur USB : ${it.message}") } }
            } else {
                // stopAuto : la page ne redemande pas l'accès toute seule
                emit("status", JSONObject().put("connected", false).put("stopAuto", true)
                    .put("text", "Accès USB refusé. Appuie sur « Connecter » pour réessayer."))
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)   // usage terrain : écran allumé
        // Inspection de la page depuis un ordinateur, uniquement pour les versions de test
        if (applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0) WebView.setWebContentsDebuggingEnabled(true)
        web = WebView(this)
        // Android 15+ dessine sous les barres système : la page est décalée de leur hauteur (et du clavier)
        val root = FrameLayout(this).apply { setBackgroundColor(0xFF0B1B2E.toInt()) }
        root.addView(web, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
        setContentView(root)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        WindowCompat.getInsetsController(window, root).apply {
            isAppearanceLightStatusBars = false
            isAppearanceLightNavigationBars = false
        }
        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime()
            )
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            WindowInsetsCompat.CONSUMED
        }
        // Retour (Android 13+, geste prédictif) : ferme d'abord le menu ou la fenêtre de la page
        if (Build.VERSION.SDK_INT >= 33) {
            onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT) { handleBack() }
        }
        web.settings.javaScriptEnabled = true
        web.settings.domStorageEnabled = true   // les projets sont stockés dans le navigateur intégré
        web.settings.mediaPlaybackRequiresUserGesture = false   // sons d'alerte
        // Interface toujours active en arrière-plan (suivi, alertes), avec le service de premier plan
        web.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false)
        web.webViewClient = WebViewClient()
        web.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams
            ): Boolean = openFileChooser(callback, params)
        }
        web.addJavascriptInterface(NativeBridge(this), "native")
        web.loadUrl("file:///android_asset/www/index.html")
        ContextCompat.registerReceiver(
            this, permissionReceiver, IntentFilter(ACTION_USB_PERMISSION), ContextCompat.RECEIVER_NOT_EXPORTED
        )
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission("android.permission.POST_NOTIFICATIONS") != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf("android.permission.POST_NOTIFICATIONS"), 42)
        }
    }

    // ---------- Fichiers choisis dans la page (import, restauration, photos) ----------

    private fun openFileChooser(callback: ValueCallback<Array<Uri>>, params: WebChromeClient.FileChooserParams): Boolean {
        fileCallback?.onReceiveValue(null)
        fileCallback = callback
        cameraUri = null
        val images = params.acceptTypes.any { it.startsWith("image") }
        val pick = Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType(if (images) "image/*" else "*/*")
        if (params.mode == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE) pick.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
        var intent = Intent.createChooser(pick, getString(if (images) R.string.chooser_photo else R.string.chooser_file))
        if (images) {
            // Appareil photo proposé en premier ; la photo est écrite dans le cache de l'application
            val dir = File(cacheDir, "photos").apply { mkdirs() }
            val file = File(dir, "photo_${System.currentTimeMillis()}.jpg")
            val uri = FileProvider.getUriForFile(this, "$packageName.fileprovider", file)
            cameraUri = uri
            val camera = Intent(MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT, uri)
                .addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
            // Autorise chaque application d'appareil photo à écrire la photo
            packageManager.queryIntentActivities(camera, 0).forEach {
                grantUriPermission(it.activityInfo.packageName, uri,
                    Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            intent = if (params.isCaptureEnabled) {
                Intent.createChooser(camera, getString(R.string.chooser_photo)).putExtra(Intent.EXTRA_INITIAL_INTENTS, arrayOf(pick))
            } else {
                intent.putExtra(Intent.EXTRA_INITIAL_INTENTS, arrayOf(camera))
            }
        }
        return try {
            startActivityForResult(intent, REQ_FILE)
            true
        } catch (e: Exception) {
            fileCallback = null
            false
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != REQ_FILE) return
        val cb = fileCallback ?: return
        fileCallback = null
        var result: Array<Uri>? = null
        if (resultCode == RESULT_OK) {
            val clip = data?.clipData
            result = when {
                clip != null && clip.itemCount > 0 -> Array(clip.itemCount) { clip.getItemAt(it).uri }
                data?.data != null -> arrayOf(data.data!!)
                else -> null
            }
            // Photo prise avec l'appareil : le fichier a été écrit à l'adresse fournie
            if (result == null && cameraUri != null) {
                val f = File(File(cacheDir, "photos"), cameraUri!!.lastPathSegment ?: "")
                if (f.exists() && f.length() > 0) result = arrayOf(cameraUri!!)
            }
        }
        cb.onReceiveValue(result)
    }

    /** « Retour » ferme d'abord le menu ; sinon l'application passe en arrière-plan sans couper la connexion. */
    @Deprecated("Deprecated in Java")
    override fun onBackPressed() = handleBack()

    /** « Retour » ferme d'abord le menu ; sinon l'application passe en arrière-plan sans couper la connexion. */
    private fun handleBack() {
        web.evaluateJavascript("!!(window.CentipedeMap && window.CentipedeMap.back())") { handled ->
            if (handled != "true") moveTaskToBack(true)
        }
    }

    override fun onStart() {
        super.onStart()
        foreground = true
        updatePhoneGps()
    }

    override fun onStop() {
        foreground = false
        updatePhoneGps()
        super.onStop()
    }

    override fun onDestroy() {
        phoneGps.stop()
        io.shutdownNow()
        disconnectInternal()
        runCatching { unregisterReceiver(permissionReceiver) }
        super.onDestroy()
    }

    // ---------- Appels venant de la page (thread du WebView) ----------

    fun connectFromJs(json: String) {
        io.execute {
            runCatching {
                disconnectInternal()
                val cfg = JSONObject(json)
                when (cfg.getString("source")) {
                    "usb" -> connectUsb(cfg)
                    "tcp" -> connectTcp(cfg)
                    "bt" -> connectBt(cfg)
                    else -> status(false, "Source inconnue")
                }
            }.onFailure { status(false, "Connexion impossible : ${it.message}") }
        }
    }

    fun disconnectFromJs() {
        io.execute {
            disconnectInternal()
            status(false, "Déconnecté.")
        }
    }

    fun listPortsFromJs() {
        val arr = JSONArray()
        UsbSerialProber.getDefaultProber().findAllDrivers(usb).forEach { driver ->
            val label = "${driver.device.productName ?: "Module GNSS"} " +
                "(${Integer.toHexString(driver.device.vendorId)}:${Integer.toHexString(driver.device.productId)})"
            driver.ports.indices.forEach { i ->
                val name = if (driver.ports.size > 1) "$label, port ${i + 1}/${driver.ports.size}" else label
                arr.put(JSONObject().put("id", "${driver.device.deviceId}:$i").put("name", name))
            }
        }
        emit("ports", arr)
    }

    /** Commande texte envoyée au récepteur (ex. « gngga 1 »). */
    fun sendRawFromJs(text: String) {
        rawUntil = SystemClock.elapsedRealtime() + 8000
        io.execute { runCatching { link?.write("$text\r\n".toByteArray(Charsets.ISO_8859_1)) } }
    }

    /** Table des sources du caster (liste des stations) : requête « GET / », réponse SOURCETABLE … ENDSOURCETABLE. */
    fun sourceTableFromJs(json: String) {
        Thread {
            val (ok, text) = try {
                val o = JSONObject(json)
                val host = o.getString("host")
                val s = Socket()
                s.connect(InetSocketAddress(host, o.getInt("port")), 8_000)
                s.soTimeout = 8_000
                val auth = Base64.encodeToString(
                    "${o.getString("user")}:${o.getString("pass")}".toByteArray(Charsets.ISO_8859_1), Base64.NO_WRAP
                )
                val request = "GET / HTTP/1.1\r\nHost: $host\r\nNtrip-Version: Ntrip/2.0\r\n" +
                    "User-Agent: NTRIP RtkTerrain/1.0\r\nAuthorization: Basic $auth\r\nConnection: close\r\n\r\n"
                s.getOutputStream().write(request.toByteArray(Charsets.ISO_8859_1))
                val acc = ByteArrayOutputStream()
                val buf = ByteArray(4096)
                while (true) {
                    val n = try { s.getInputStream().read(buf) } catch (_: java.net.SocketTimeoutException) { -1 }
                    if (n < 0) break
                    acc.write(buf, 0, n)
                    if (acc.toString(Charsets.ISO_8859_1.name()).contains("ENDSOURCETABLE")) break
                }
                s.close()
                val all = acc.toString(Charsets.ISO_8859_1.name())
                // NTRIP 1 : « SOURCETABLE 200 OK » ; NTRIP 2 : « HTTP/1.1 200 OK » puis les lignes CAS/NET/STR.
                // La réponse entière est transmise : l'interface ne garde que les lignes STR.
                val first = all.substringBefore("\r\n")
                if (!(first.startsWith("SOURCETABLE 200") || Regex("^HTTP/1\\.[01] 200").containsMatchIn(first)) || !all.contains("STR;")) {
                    throw IOException(first.ifEmpty { "réponse vide du caster" })
                }
                // Seules les lignes STR servent à l'interface : réponse allégée (la table complète dépasse 290 ko)
                val sep = all.indexOf("\r\n\r\n")
                var body = if (sep >= 0) all.substring(sep + 4) else all
                if (sep >= 0 && Regex("(?i)transfer-encoding:\\s*chunked").containsMatchIn(all.substring(0, sep))) {
                    // NTRIP 2 en blocs : « taille en hexadécimal », données, …, « 0 »
                    val out = StringBuilder()
                    var i = 0
                    while (i < body.length) {
                        val eol = body.indexOf("\r\n", i)
                        if (eol < 0) break
                        val n = body.substring(i, eol).trim().toIntOrNull(16) ?: break
                        if (n <= 0) break
                        out.append(body, eol + 2, minOf(body.length, eol + 2 + n))
                        i = eol + 2 + n + 2
                    }
                    body = out.toString()
                }
                Pair(true, body.split("\r\n", "\n").filter { it.startsWith("STR;") }.joinToString("\n"))
            } catch (e: Exception) {
                Pair(false, e.message ?: "erreur")
            }
            emit("sourcetable", JSONObject().put("ok", ok).put("text", text))
        }.start()
    }

    /** Vibration : motif [marche, pause, marche…] en millisecondes. */
    fun vibrateFromJs(json: String) {
        runCatching {
            val arr = JSONArray(json)
            val timings = LongArray(arr.length() + 1) { if (it == 0) 0L else arr.getLong(it - 1) }
            val v = getSystemService(VIBRATOR_SERVICE) as Vibrator
            v.vibrate(VibrationEffect.createWaveform(timings, -1))
        }
    }

    /** Sauvegarde automatique dans Téléchargements/RTK Terrain (gardée si l'application est désinstallée). */
    fun autoBackupFromJs(json: String) {
        Thread {
            try {
                val o = JSONObject(json)
                val name = o.getString("name")
                val bytes = o.getString("content").toByteArray(Charsets.UTF_8)
                val where = writeToDownloads(name) { it.write(bytes) }
                emit("backup", JSONObject().put("ok", true).put("text", "$where, ${bytes.size / 1024} ko"))
            } catch (e: Throwable) {
                // Mémoire insuffisante comprise : la sauvegarde échoue, l'application reste ouverte
                emit("backup", JSONObject().put("ok", false).put("text", e.message ?: e.javaClass.simpleName))
            }
        }.start()
    }

    /** Copie un fichier dans Téléchargements/RTK Terrain (remplacé s'il existe) ; renvoie l'endroit, pour le message. */
    private fun writeToDownloads(name: String, write: (java.io.OutputStream) -> Unit): String {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val rel = "${Environment.DIRECTORY_DOWNLOADS}/$BACKUP_DIR/"
            val coll = MediaStore.Downloads.EXTERNAL_CONTENT_URI
            var uri: Uri? = null
            contentResolver.query(
                coll, arrayOf(MediaStore.MediaColumns._ID),
                "${MediaStore.MediaColumns.DISPLAY_NAME}=? AND ${MediaStore.MediaColumns.RELATIVE_PATH}=?",
                arrayOf(name, rel), null
            )?.use { c -> if (c.moveToFirst()) uri = Uri.withAppendedPath(coll, c.getLong(0).toString()) }
            if (uri == null) {
                val values = ContentValues().apply {
                    put(MediaStore.MediaColumns.DISPLAY_NAME, name)
                    put(MediaStore.MediaColumns.MIME_TYPE, "application/json")
                    put(MediaStore.MediaColumns.RELATIVE_PATH, rel)
                }
                uri = contentResolver.insert(coll, values) ?: throw IOException("dossier Téléchargements inaccessible")
            }
            contentResolver.openOutputStream(uri!!, "wt")!!.use(write)
            return "Téléchargements/$BACKUP_DIR/$name"
        }
        val dir = File(getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), BACKUP_DIR).apply { mkdirs() }
        File(dir, name).outputStream().use(write)
        return "dossier de l'application/$BACKUP_DIR/$name"
    }

    // ---------- Gros fichiers écrits morceau par morceau (sauvegarde avec photos, envoi du projet) ----------
    // Tout le fichier en une seule chaîne (photos en base64 comprises) dépassait la mémoire et fermait
    // l'application au-delà de quelques dizaines de photos : la page l'envoie maintenant par morceaux.
    private val pieceFiles = java.util.concurrent.ConcurrentHashMap<String, File>()

    /** Ouvre un fichier temporaire ; renvoie son identifiant, ou "" en cas d'échec. */
    fun fileBeginFromJs(): String = runCatching {
        val dir = File(cacheDir, "pieces").apply { mkdirs() }
        // Restes d'une écriture interrompue (application fermée en cours de route)
        if (pieceFiles.isEmpty()) dir.listFiles()?.forEach { it.delete() }
        val id = java.util.UUID.randomUUID().toString()
        pieceFiles[id] = File(dir, "$id.part").apply { writeBytes(ByteArray(0)) }
        id
    }.getOrDefault("")

    /** Ajoute un morceau de texte au fichier ; false si l'écriture a échoué. */
    fun fileAppendFromJs(id: String, text: String): Boolean = runCatching {
        val f = pieceFiles[id] ?: return false
        java.io.FileOutputStream(f, true).use { it.write(text.toByteArray(Charsets.UTF_8)) }
        true
    }.getOrDefault(false)

    /**
     * Termine le fichier : {id, name, mime, backup: copie dans Téléchargements/RTK Terrain, share: fenêtre de partage}.
     * Le résultat de la copie revient par l'événement « backup ».
     */
    fun fileEndFromJs(json: String) {
        val o = JSONObject(json)
        val id = o.getString("id")
        val f = pieceFiles.remove(id) ?: return
        val name = o.getString("name")
        Thread {
            try {
                if (o.optBoolean("backup", false)) {
                    val where = writeToDownloads(name) { out -> f.inputStream().use { it.copyTo(out) } }
                    emit("backup", JSONObject().put("ok", true).put("text", "$where, ${f.length() / 1024} ko"))
                }
                if (o.optBoolean("share", false)) {
                    val dir = File(cacheDir, "exports").apply { mkdirs() }
                    val file = File(dir, name)
                    f.copyTo(file, overwrite = true)
                    val uri = FileProvider.getUriForFile(this, "$packageName.fileprovider", file)
                    val send = Intent(Intent.ACTION_SEND).apply {
                        type = o.optString("mime", "application/json")
                        putExtra(Intent.EXTRA_STREAM, uri)
                        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    }
                    mainHandler.post { startActivity(Intent.createChooser(send, getString(R.string.chooser_export))) }
                }
            } catch (e: Throwable) {
                emit("backup", JSONObject().put("ok", false).put("text", e.message ?: e.javaClass.simpleName))
            } finally {
                f.delete()
            }
        }.start()
    }

    /** Abandonne un fichier commencé. */
    fun fileAbortFromJs(id: String) { pieceFiles.remove(id)?.delete() }

    /** Rapport : la page HTML est imprimée par Android (choisir « Enregistrer au format PDF »). */
    fun printPdfFromJs(json: String) {
        val o = JSONObject(json)
        val name = o.getString("name").removeSuffix(".pdf")
        val html = o.getString("html")
        mainHandler.post {
            val w = WebView(this)
            printView = w
            w.webViewClient = object : WebViewClient() {
                override fun onPageFinished(view: WebView, url: String?) {
                    val pm = getSystemService(PRINT_SERVICE) as PrintManager
                    pm.print(name, view.createPrintDocumentAdapter(name),
                        PrintAttributes.Builder().setMediaSize(PrintAttributes.MediaSize.ISO_A4).build())
                }
            }
            w.loadDataWithBaseURL(null, html, "text/html", "utf-8", null)
        }
    }

    fun saveFromJs(json: String) {
        val o = JSONObject(json)
        val dir = File(cacheDir, "exports").apply { mkdirs() }
        val file = File(dir, o.getString("name"))
        if (o.optBoolean("base64", false)) {
            file.writeBytes(Base64.decode(o.getString("content"), Base64.DEFAULT))
        } else {
            file.writeText(o.getString("content"), Charsets.UTF_8)
        }
        val uri = FileProvider.getUriForFile(this, "$packageName.fileprovider", file)
        val send = Intent(Intent.ACTION_SEND).apply {
            type = o.getString("mime")
            putExtra(Intent.EXTRA_STREAM, uri)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        mainHandler.post { startActivity(Intent.createChooser(send, getString(R.string.chooser_export))) }
    }

    // ---------- Mise à jour depuis GitHub ----------

    fun appVersionFromJs(): String = runCatching { packageManager.getPackageInfo(packageName, 0).versionName ?: "" }.getOrDefault("")

    /**
     * Télécharge l'APK de la nouvelle version (adresse GitHub uniquement), vérifie qu'il s'agit bien de
     * cette application et de la version annoncée, puis ouvre l'installateur d'Android.
     */
    fun installUpdateFromJs(json: String) {
        Thread {
            try {
                val o = JSONObject(json)
                val url = o.getString("url")
                val expected = o.optString("version")
                if (!url.startsWith("https://github.com/sebus066/rtk-terrain/releases/download/")) throw IOException("adresse de téléchargement refusée")
                if (Build.VERSION.SDK_INT >= 26 && !packageManager.canRequestPackageInstalls()) {
                    emit("update", JSONObject().put("state", "permission").put("text",
                        "Autorise « RTK Terrain » à installer des applications dans la fenêtre qui s'ouvre, reviens, puis appuie de nouveau sur « Mettre à jour »."))
                    mainHandler.post {
                        runCatching { startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:$packageName"))) }
                    }
                    return@Thread
                }
                val dir = File(cacheDir, "updates").apply { mkdirs(); listFiles()?.forEach { it.delete() } }
                val file = File(dir, "RTK-Terrain-$expected.apk")
                var link = java.net.URL(url)
                var conn: java.net.HttpURLConnection
                var hops = 0
                while (true) {
                    conn = link.openConnection() as java.net.HttpURLConnection
                    conn.instanceFollowRedirects = false
                    conn.connectTimeout = 15_000
                    conn.readTimeout = 30_000
                    conn.setRequestProperty("User-Agent", "RtkTerrain/${appVersionFromJs()}")
                    val code = conn.responseCode
                    if (code in 300..399 && hops < 5) {
                        val next = java.net.URL(link, conn.getHeaderField("Location"))
                        if (next.protocol != "https") throw IOException("redirection non sécurisée")
                        conn.disconnect(); link = next; hops++; continue
                    }
                    if (code != 200) throw IOException("téléchargement refusé (code $code)")
                    break
                }
                val total = conn.contentLengthLong
                var done = 0L
                var lastPct = -1
                conn.inputStream.use { input ->
                    file.outputStream().use { out ->
                        val buf = ByteArray(64 * 1024)
                        while (true) {
                            val n = input.read(buf)
                            if (n < 0) break
                            out.write(buf, 0, n)
                            done += n
                            val pct = if (total > 0) (done * 100 / total).toInt() else 0
                            if (pct != lastPct) { lastPct = pct; emit("update", JSONObject().put("state", "progress").put("percent", pct)) }
                        }
                    }
                }
                conn.disconnect()
                if (total > 0 && done != total) throw IOException("fichier incomplet")
                // Contrôle du paquet : même application, version annoncée (Android vérifie ensuite la signature)
                @Suppress("DEPRECATION")
                val info = packageManager.getPackageArchiveInfo(file.path, 0) ?: throw IOException("fichier APK illisible")
                if (info.packageName != packageName) throw IOException("ce fichier n'est pas une mise à jour de cette application (${info.packageName})")
                if (expected.isNotEmpty() && info.versionName != expected) throw IOException("version ${info.versionName} au lieu de $expected")
                val uri = FileProvider.getUriForFile(this, "$packageName.fileprovider", file)
                val install = Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive")
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
                emit("update", JSONObject().put("state", "ready"))
                mainHandler.post { startActivity(install) }
            } catch (e: Exception) {
                emit("update", JSONObject().put("state", "error").put("text", e.message ?: "erreur"))
            }
        }.start()
    }

    // ---------- Bluetooth ----------

    /** Autorisations Bluetooth : « appareils à proximité » (Android 12+) ou localisation pour la recherche BLE (Android 11 et moins). */
    private fun btPermissions(scan: Boolean): Array<String> = if (Build.VERSION.SDK_INT >= 31) {
        if (scan) arrayOf("android.permission.BLUETOOTH_CONNECT", "android.permission.BLUETOOTH_SCAN")
        else arrayOf("android.permission.BLUETOOTH_CONNECT")
    } else if (scan) arrayOf("android.permission.ACCESS_FINE_LOCATION") else emptyArray()

    /** Lance « action » quand les autorisations sont accordées (fenêtre Android si besoin). */
    private fun withBtPermission(scan: Boolean, action: () -> Unit) {
        val missing = btPermissions(scan).filter { checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }
        if (missing.isEmpty()) { action(); return }
        btAfterPermission = action
        mainHandler.post { requestPermissions(missing.toTypedArray(), REQ_BT) }
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == REQ_LOC) {
            // Demande annulée (autre fenêtre d'autorisation déjà ouverte) : nouvel essai un peu plus tard
            if (grantResults.isEmpty()) { locationAsked = false; mainHandler.postDelayed({ updatePhoneGps() }, 1500) } else updatePhoneGps()
            return
        }
        if (requestCode != REQ_BT) return
        val action = btAfterPermission
        btAfterPermission = null
        if (grantResults.isNotEmpty() && grantResults.all { it == PackageManager.PERMISSION_GRANTED }) action?.invoke()
        else emit("btdevices", JSONObject().put("devices", btList()).put("text",
            "Autorisation Bluetooth refusée : active-la dans Réglages › Applications › RTK Terrain › Autorisations."))
    }

    @SuppressLint("MissingPermission")
    private fun btList(): JSONArray {
        val arr = JSONArray()
        btSeen.forEach { (id, name) -> arr.put(JSONObject().put("id", id).put("name", name)) }
        return arr
    }

    /** Modules appairés (classique et BLE), puis recherche BLE de 8 s si « scan ». */
    @SuppressLint("MissingPermission")
    fun listBluetoothFromJs(scan: Boolean) {
        val adapter = btAdapter
        if (adapter == null) {
            emit("btdevices", JSONObject().put("devices", JSONArray()).put("text", "Ce téléphone n'a pas de Bluetooth."))
            return
        }
        withBtPermission(scan) {
            if (!adapter.isEnabled) {
                emit("btdevices", JSONObject().put("devices", btList()).put("text", "Le Bluetooth est désactivé : active-le, puis appuie sur « Rechercher »."))
                return@withBtPermission
            }
            adapter.bondedDevices.orEmpty().forEach { d ->
                val le = d.type == BluetoothDevice.DEVICE_TYPE_LE
                btSeen[(if (le) "ble:" else "spp:") + d.address] = "${d.name ?: d.address} (${if (le) "BLE" else "appairé"})"
            }
            if (!scan || bleScanning) {
                emit("btdevices", JSONObject().put("devices", btList()).put("text",
                    if (btSeen.isEmpty()) "Aucun module appairé. Appaire-le dans les réglages Bluetooth d'Android ou appuie sur « Rechercher »." else ""))
                return@withBtPermission
            }
            val scanner = adapter.bluetoothLeScanner
            if (scanner == null) { emit("btdevices", JSONObject().put("devices", btList()).put("text", "Recherche BLE indisponible.")); return@withBtPermission }
            val cb = object : ScanCallback() {
                override fun onScanResult(callbackType: Int, result: ScanResult) {
                    val d = result.device
                    val name = result.scanRecord?.deviceName ?: d.name ?: return   // appareils sans nom ignorés
                    val id = "ble:${d.address}"
                    if (btSeen.containsKey(id) || btSeen.containsKey("spp:${d.address}")) return
                    btSeen[id] = "$name (BLE, ${result.rssi} dBm)"
                    emit("btdevices", JSONObject().put("devices", btList()).put("text", "Recherche en cours…"))
                }
            }
            bleScanning = true
            emit("btdevices", JSONObject().put("devices", btList()).put("text", "Recherche des modules BLE pendant 8 s…"))
            runCatching { scanner.startScan(cb) }.onFailure {
                bleScanning = false
                emit("btdevices", JSONObject().put("devices", btList()).put("text", "Recherche impossible : ${it.message}"))
                return@withBtPermission
            }
            mainHandler.postDelayed({
                runCatching { scanner.stopScan(cb) }
                bleScanning = false
                emit("btdevices", JSONObject().put("devices", btList()).put("text",
                    if (btSeen.isEmpty()) "Aucun module trouvé. Un module Bluetooth classique doit d'abord être appairé dans les réglages d'Android." else "Recherche terminée."))
            }, 8000)
        }
    }

    /** Ouvre une position dans l'application de carte choisie (Google Maps, Waze…), via une adresse geo:. */
    fun openMapFromJs(lat: Double, lon: Double) {
        if (!lat.isFinite() || !lon.isFinite() || Math.abs(lat) > 90 || Math.abs(lon) > 180) return
        val ll = String.format(java.util.Locale.US, "%.7f,%.7f", lat, lon)
        mainHandler.post {
            runCatching { startActivity(Intent.createChooser(Intent(Intent.ACTION_VIEW, Uri.parse("geo:$ll?q=$ll")), "Ouvrir avec")) }
                .onFailure { emit("toast", "Aucune application de carte") }
        }
    }

    fun openWifiSettingsFromJs() {
        mainHandler.post { runCatching { startActivity(Intent(Settings.ACTION_WIFI_SETTINGS)) } }
    }

    /** Page de réglage de l'antenne GeoMax Zenith60 (adresse fixe sur son propre Wi-Fi), dans le navigateur. */
    fun openAntennaPageFromJs() {
        mainHandler.post {
            runCatching { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("http://192.168.10.1/"))) }
                .onFailure { emit("toast", "Aucun navigateur : ouvre http://192.168.10.1") }
        }
    }

    fun openBluetoothSettingsFromJs() {
        mainHandler.post { runCatching { startActivity(Intent(Settings.ACTION_BLUETOOTH_SETTINGS)) } }
    }

    @SuppressLint("MissingPermission")
    private fun connectBt(cfg: JSONObject) {
        val id = cfg.optString("btDevice")
        val adapter = btAdapter
        if (adapter == null || !id.contains(":")) { status(false, "Choisis un module Bluetooth."); return }
        if (Build.VERSION.SDK_INT >= 31 && checkSelfPermission("android.permission.BLUETOOTH_CONNECT") != PackageManager.PERMISSION_GRANTED) {
            withBtPermission(false) { io.execute { runCatching { connectBt(cfg) }.onFailure { status(false, "Bluetooth : ${it.message}") } } }
            status(false, "Autorise l'accès Bluetooth dans la fenêtre Android")
            return
        }
        if (!adapter.isEnabled) { status(false, "Le Bluetooth est désactivé."); return }
        val kind = id.substringBefore(":")
        val device = adapter.getRemoteDevice(id.substringAfter(":"))
        val name = btSeen[id]?.substringBefore(" (") ?: device.name ?: device.address
        status(false, "Connexion Bluetooth à $name…")
        runCatching { adapter.cancelDiscovery() }
        val l: Link = if (kind == "ble") BleLink.open(this, device) else BtClassicLink.open(device)
        startLink(l, cfg.getJSONObject("ntrip"), "Module Bluetooth $name connecté${if (kind == "ble") " (BLE)" else ""}")
    }

    // ---------- Connexions ----------

    private fun connectUsb(cfg: JSONObject) {
        val (deviceId, portIndex) = cfg.getString("port").split(":").let { it[0].toInt() to it[1].toInt() }
        val driver = UsbSerialProber.getDefaultProber().findAllDrivers(usb)
            .firstOrNull { it.device.deviceId == deviceId }
        if (driver == null) {
            status(false, "Module introuvable (débranché ?)")
            return
        }
        if (!usb.hasPermission(driver.device)) {
            val now = SystemClock.elapsedRealtime()
            // Une seule fenêtre d'autorisation à la fois
            if (pendingUsb != null && now - permissionAskedAt < 60_000) {
                status(false, "Autorise l'accès USB dans la fenêtre Android")
                return
            }
            permissionAskedAt = now
            pendingUsb = cfg
            val pi = PendingIntent.getBroadcast(
                this, 0, Intent(ACTION_USB_PERMISSION).setPackage(packageName), PendingIntent.FLAG_MUTABLE
            )
            usb.requestPermission(driver.device, pi)
            status(false, "Autorise l'accès USB dans la fenêtre Android")
            return
        }
        val connection = usb.openDevice(driver.device)
        if (connection == null) {
            status(false, "Ouverture USB refusée")
            return
        }
        val baud = cfg.optInt("baud", 115200)
        val port: UsbSerialPort = driver.ports[portIndex]
        port.open(connection)
        port.setParameters(baud, 8, UsbSerialPort.STOPBITS_1, UsbSerialPort.PARITY_NONE)
        // Beaucoup de récepteurs en USB natif (CDC) n'envoient rien tant que DTR n'est pas levé (le Mac le fait d'office)
        runCatching { port.setDTR(true) }
        runCatching { port.setRTS(true) }
        startLink(UsbLink(port), cfg.getJSONObject("ntrip"), "Module USB connecté ($baud bauds)")
    }

    private fun connectTcp(cfg: JSONObject) {
        val host = cfg.getString("tcpHost")
        val port = cfg.getInt("tcpPort")
        val socket = Socket()
        socket.connect(InetSocketAddress(host, port), 8_000)
        startLink(TcpLink(socket), cfg.getJSONObject("ntrip"), "Récepteur TCP $host:$port")
    }

    private fun startLink(l: Link, ntripCfg: JSONObject, text: String) {
        link = l
        runCatching { ContextCompat.startForegroundService(this, Intent(this, GnssService::class.java).putExtra("text", text)) }
        linkText = text
        rxBytes = 0
        rxLines = 0
        linkStartAt = SystemClock.elapsedRealtime()
        status(true, text)
        mainHandler.post(rxTick)
        lastRxAt = SystemClock.elapsedRealtime()
        Thread({ readLoop(l) }, "gnss-read").apply { isDaemon = true; start() }
        if (l is UsbLink) Thread({ keepAlive(l) }, "gnss-keepalive").apply { isDaemon = true; start() }
        if (ntripCfg.optBoolean("enabled", false)) {
            val client = NtripClient(
                host = ntripCfg.getString("host"),
                port = ntripCfg.getInt("port"),
                mount = ntripCfg.getString("mount"),
                user = ntripCfg.getString("user"),
                pass = ntripCfg.getString("pass"),
                onRtcm = { bytes ->
                    rtcmBytes += bytes.size
                    rtcm.push(bytes)
                    lastRtcmAt = SystemClock.elapsedRealtime()
                    link?.write(bytes)
                },
                onStatus = { t, state ->
                    ntripState = state
                    emit("ntrip", ntripPayload(state, t))
                }
            )
            ntrip = client
            ntripState = "connecting"
            client.start()
            mainHandler.post(ntripTick)
        }
    }

    private fun readLoop(l: Link) {
        val buf = ByteArray(4096)
        try {
            while (link === l) {
                val n = l.read(buf)
                if (n < 0) break
                if (n > 0) {
                    lastRxAt = SystemClock.elapsedRealtime()
                    processBytes(buf, n)
                }
            }
        } catch (_: Exception) {
            // port débranché ou erreur d'E/S : traité ci-dessous
        }
        if (link === l) {
            link = null
            ntrip?.stop()
            ntrip = null
            stopService(Intent(this, GnssService::class.java))
            status(false, "Module déconnecté")
        }
    }

    /** Relance d'un adaptateur USB-série muet quand aucune correction ne lui est envoyée (voir la version Mac). */
    private fun keepAlive(l: Link) {
        try {
            while (link === l) {
                Thread.sleep(250)
                val now = SystemClock.elapsedRealtime()
                if (link === l && now - lastRxAt > 700 && now - lastRtcmAt > 1500) {
                    l.write(CRLF)
                    lastRxAt = now
                }
            }
        } catch (_: Exception) {
            // port fermé : la boucle de lecture signale la déconnexion
        }
    }

    private fun processBytes(buf: ByteArray, n: Int) {
        rxBytes += n
        for (line in stream.push(buf, n, SystemClock.elapsedRealtime() < rawUntil)) {
            if (line.startsWith(SentenceStream.TEXT)) { emit("reply", line.substring(1)); continue }
            if (line.startsWith("\$")) rxLines++
            if (GGA_LINE.containsMatchIn(line)) ntrip?.setGga(line)
            emit("nmea", line)
        }
    }

    private fun disconnectInternal() {
        mainHandler.removeCallbacks(rxTick)
        mainHandler.removeCallbacks(ntripTick)
        ntrip?.stop()
        ntrip = null
        rtcmBytes = 0
        ntripState = "off"
        rtcm.reset()
        emit("ntrip", ntripPayload("off", null))
        link?.close()
        link = null
        stream.reset()
        stopService(Intent(this, GnssService::class.java))
    }

    // ---------- Vers la page ----------

    private fun status(connected: Boolean, text: String) {
        emit("status", JSONObject().put("connected", connected).put("text", text))
        mainHandler.post { updatePhoneGps() }
    }

    // ---------- GPS du téléphone (relais) ----------

    fun phoneGpsFromJs(enable: Boolean) {
        phoneGpsWanted = enable
        mainHandler.post { updatePhoneGps() }
    }

    /** Démarre le GPS du téléphone s'il est demandé, sans module connecté et l'écran au premier plan ; l'arrête sinon. */
    private fun updatePhoneGps() {
        val want = phoneGpsWanted && link == null && foreground
        if (!want) {
            if (phoneGps.running) { phoneGps.stop(); emit("phonegps", JSONObject().put("state", "off")) }
            return
        }
        if (phoneGps.running) return
        if (checkSelfPermission("android.permission.ACCESS_FINE_LOCATION") != PackageManager.PERMISSION_GRANTED) {
            if (!locationAsked) {
                locationAsked = true
                requestPermissions(arrayOf("android.permission.ACCESS_FINE_LOCATION", "android.permission.ACCESS_COARSE_LOCATION"), REQ_LOC)
            } else emit("phonegps", JSONObject().put("state", "denied"))
            return
        }
        if (!phoneGps.providerEnabled()) { emit("phonegps", JSONObject().put("state", "disabled")); return }
        emit("phonegps", JSONObject().put("state", if (phoneGps.start()) "on" else "error"))
    }

    /** État NTRIP, compteur d'octets et messages RTCM, au format attendu par la page. */
    private fun ntripPayload(state: String, text: String?): JSONObject {
        val (valid, bad, msgs) = rtcm.snapshot()
        val m = JSONObject()
        msgs.forEach { (k, v) -> m.put(k.toString(), v) }
        val o = JSONObject().put("state", state).put("rtcmBytes", rtcmBytes)
            .put("rtcm", JSONObject().put("valid", valid).put("bad", bad).put("msgs", m))
        if (text != null) o.put("text", text)
        return o
    }

    /** Envoie un message à la page sous la forme attendue par app.js (window.postMessage). */
    private fun emit(type: String, payload: Any) {
        val msg = JSONObject().put("__native", true).put("type", type).put("payload", payload)
        mainHandler.post { web.evaluateJavascript("window.postMessage($msg, '*')", null) }
    }

    /** Objet exposé à JavaScript sous le nom « native » (même contrat que la version Mac). */
    class NativeBridge(private val activity: MainActivity) {
        @JavascriptInterface fun connect(json: String) = activity.connectFromJs(json)
        @JavascriptInterface fun disconnect() = activity.disconnectFromJs()
        @JavascriptInterface fun listPorts() = activity.listPortsFromJs()
        @JavascriptInterface fun saveFile(json: String) = activity.saveFromJs(json)
        @JavascriptInterface fun sendRaw(text: String) = activity.sendRawFromJs(text)
        @JavascriptInterface fun sourceTable(json: String) = activity.sourceTableFromJs(json)
        @JavascriptInterface fun vibrate(json: String) = activity.vibrateFromJs(json)
        @JavascriptInterface fun autoBackup(json: String) = activity.autoBackupFromJs(json)
        @JavascriptInterface fun fileBegin(): String = activity.fileBeginFromJs()
        @JavascriptInterface fun fileAppend(id: String, text: String): Boolean = activity.fileAppendFromJs(id, text)
        @JavascriptInterface fun fileEnd(json: String) = activity.fileEndFromJs(json)
        @JavascriptInterface fun fileAbort(id: String) = activity.fileAbortFromJs(id)
        @JavascriptInterface fun printPdf(json: String) = activity.printPdfFromJs(json)
        @JavascriptInterface fun appVersion(): String = activity.appVersionFromJs()
        @JavascriptInterface fun installUpdate(json: String) = activity.installUpdateFromJs(json)
        @JavascriptInterface fun listBluetooth(scan: Boolean) = activity.listBluetoothFromJs(scan)
        @JavascriptInterface fun openWifiSettings() = activity.openWifiSettingsFromJs()
        @JavascriptInterface fun openAntennaPage() = activity.openAntennaPageFromJs()
        @JavascriptInterface fun openBluetoothSettings() = activity.openBluetoothSettingsFromJs()
        @JavascriptInterface fun openMap(lat: Double, lon: Double) = activity.openMapFromJs(lat, lon)
        @JavascriptInterface fun phoneGps(enable: Boolean) = activity.phoneGpsFromJs(enable)
    }
}
