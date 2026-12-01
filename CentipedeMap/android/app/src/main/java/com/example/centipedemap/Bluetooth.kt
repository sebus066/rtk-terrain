package com.example.centipedemap

import android.annotation.SuppressLint
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothProfile
import android.bluetooth.BluetoothSocket
import android.content.Context
import android.os.Build
import java.io.IOException
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.Semaphore
import java.util.concurrent.TimeUnit

/** Port série Bluetooth classique (profil SPP) : modules HC-05, adaptateurs GNSS Bluetooth… */
val SPP_UUID: UUID = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB")

@SuppressLint("MissingPermission")   // autorisations vérifiées par MainActivity avant tout appel
class BtClassicLink(private val socket: BluetoothSocket) : Link {
    override fun read(buf: ByteArray): Int = socket.inputStream.read(buf)

    @Synchronized
    override fun write(bytes: ByteArray) {
        socket.outputStream.write(bytes)
        socket.outputStream.flush()
    }

    override fun close() {
        try { socket.close() } catch (_: Exception) { }
    }

    companion object {
        /** Connexion SPP : sécurisée, puis non sécurisée, puis canal 1 (certains modules ne publient pas le service). */
        fun open(device: BluetoothDevice): BtClassicLink {
            val attempts = listOf<() -> BluetoothSocket>(
                { device.createRfcommSocketToServiceRecord(SPP_UUID) },
                { device.createInsecureRfcommSocketToServiceRecord(SPP_UUID) },
                { device.javaClass.getMethod("createRfcommSocket", Int::class.javaPrimitiveType).invoke(device, 1) as BluetoothSocket }
            )
            var last: Exception? = null
            for (make in attempts) {
                val s = try { make() } catch (e: Exception) { last = e; continue }
                try {
                    s.connect()
                    return BtClassicLink(s)
                } catch (e: Exception) {
                    last = e
                    try { s.close() } catch (_: Exception) { }
                }
            }
            throw IOException("module Bluetooth injoignable (${last?.message ?: "erreur"}). Vérifie qu'il est allumé et appairé.")
        }
    }
}

/**
 * Liaison série sur Bluetooth basse consommation (BLE) : service Nordic UART (ESP32, modules RTK BLE)
 * ou service FFE0/FFE1 (modules HM-10 et compatibles).
 */
@SuppressLint("MissingPermission")
class BleLink private constructor() : Link {
    private val incoming = LinkedBlockingQueue<ByteArray>()
    private val writeSlot = Semaphore(1)
    private var pending: ByteArray? = null
    private var pendingOffset = 0
    @Volatile private var closed = false
    private var gatt: BluetoothGatt? = null
    private var rx: BluetoothGattCharacteristic? = null    // écriture vers le module
    private var tx: BluetoothGattCharacteristic? = null    // notifications venant du module
    @Volatile private var mtu = 23
    private val ready = CountDownLatch(1)
    @Volatile private var failure: String? = null

    private var leftover: ByteArray? = null   // reste d'un paquet plus grand que le tampon de lecture
    private var leftOff = 0

    override fun read(buf: ByteArray): Int {
        var chunk = leftover
        var off = leftOff
        if (chunk == null) {
            chunk = incoming.poll(500, TimeUnit.MILLISECONDS) ?: return if (closed) -1 else 0
            off = 0
        }
        val n = minOf(buf.size, chunk.size - off)
        System.arraycopy(chunk, off, buf, 0, n)
        if (off + n < chunk.size) { leftover = chunk; leftOff = off + n } else { leftover = null; leftOff = 0 }
        return n
    }

    /** Envoi découpé à la taille des paquets BLE ; chaque paquet attend l'accusé du précédent. */
    @Synchronized
    override fun write(bytes: ByteArray) {
        val g = gatt ?: throw IOException("BLE fermé")
        val ch = rx ?: throw IOException("BLE fermé")
        val size = (mtu - 3).coerceAtLeast(20)
        var off = 0
        val noResponse = ch.properties and BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE != 0
        val type = if (noResponse) BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE else BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT
        while (off < bytes.size && !closed) {
            val part = bytes.copyOfRange(off, minOf(bytes.size, off + size))
            if (!writeSlot.tryAcquire(2, TimeUnit.SECONDS)) {
                writeSlot.release()   // accusé perdu : on continue plutôt que de bloquer les corrections
                if (!writeSlot.tryAcquire(1, TimeUnit.SECONDS)) throw IOException("BLE : écriture bloquée")
            }
            val ok = if (Build.VERSION.SDK_INT >= 33) {
                g.writeCharacteristic(ch, part, type) == BluetoothStatusCodes_SUCCESS
            } else {
                @Suppress("DEPRECATION")
                run { ch.writeType = type; ch.value = part; g.writeCharacteristic(ch) }
            }
            if (!ok) { writeSlot.release(); Thread.sleep(20); continue }
            off += part.size
        }
    }

    override fun close() {
        closed = true
        try { gatt?.disconnect() } catch (_: Exception) { }
        try { gatt?.close() } catch (_: Exception) { }
        gatt = null
        writeSlot.release()
    }

    private val callback = object : BluetoothGattCallback() {
        override fun onConnectionStateChange(g: BluetoothGatt, status: Int, newState: Int) {
            if (newState == BluetoothProfile.STATE_CONNECTED) {
                g.requestMtu(247)
            } else if (newState == BluetoothProfile.STATE_DISCONNECTED) {
                if (ready.count > 0) failure = "connexion BLE refusée (code $status)"
                closed = true
                ready.countDown()
                writeSlot.release()
            }
        }

        override fun onMtuChanged(g: BluetoothGatt, value: Int, status: Int) {
            if (status == BluetoothGatt.GATT_SUCCESS) mtu = value
            g.discoverServices()
        }

        override fun onServicesDiscovered(g: BluetoothGatt, status: Int) {
            val pair = findSerial(g)
            if (pair == null) {
                failure = "ce module BLE n'a pas de service série (Nordic UART ou FFE0)"
                ready.countDown()
                return
            }
            rx = pair.first
            tx = pair.second
            val t = pair.second
            g.setCharacteristicNotification(t, true)
            val cccd = t.getDescriptor(CCCD)
            if (cccd == null) { ready.countDown(); return }
            val value = if (t.properties and BluetoothGattCharacteristic.PROPERTY_NOTIFY != 0)
                BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE else BluetoothGattDescriptor.ENABLE_INDICATION_VALUE
            if (Build.VERSION.SDK_INT >= 33) {
                g.writeDescriptor(cccd, value)
            } else {
                @Suppress("DEPRECATION")
                run { cccd.value = value; g.writeDescriptor(cccd) }
            }
        }

        override fun onDescriptorWrite(g: BluetoothGatt, d: BluetoothGattDescriptor, status: Int) {
            ready.countDown()
        }

        override fun onCharacteristicWrite(g: BluetoothGatt, c: BluetoothGattCharacteristic, status: Int) {
            writeSlot.release()
        }

        // Android 13 et plus
        override fun onCharacteristicChanged(g: BluetoothGatt, c: BluetoothGattCharacteristic, value: ByteArray) {
            if (value.isNotEmpty()) incoming.put(value)
        }

        // Android 12 et moins
        @Deprecated("Deprecated in Java")
        override fun onCharacteristicChanged(g: BluetoothGatt, c: BluetoothGattCharacteristic) {
            if (Build.VERSION.SDK_INT >= 33) return
            @Suppress("DEPRECATION")
            val v = c.value
            if (v != null && v.isNotEmpty()) incoming.put(v.copyOf())
        }
    }

    companion object {
        private const val BluetoothStatusCodes_SUCCESS = 0
        private val CCCD = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb")
        private val NUS = UUID.fromString("6e400001-b5a3-f393-e0a9-e50e24dcca9e")
        private val NUS_RX = UUID.fromString("6e400002-b5a3-f393-e0a9-e50e24dcca9e")
        private val NUS_TX = UUID.fromString("6e400003-b5a3-f393-e0a9-e50e24dcca9e")
        private val HM10 = UUID.fromString("0000ffe0-0000-1000-8000-00805f9b34fb")
        private val HM10_CH = UUID.fromString("0000ffe1-0000-1000-8000-00805f9b34fb")

        /** Caractéristiques [écriture, notification] du service série du module. */
        private fun findSerial(g: BluetoothGatt): Pair<BluetoothGattCharacteristic, BluetoothGattCharacteristic>? {
            g.getService(NUS)?.let { s ->
                val r = s.getCharacteristic(NUS_RX); val t = s.getCharacteristic(NUS_TX)
                if (r != null && t != null) return r to t
            }
            g.getService(HM10)?.getCharacteristic(HM10_CH)?.let { return it to it }
            // Autre service propriétaire : une caractéristique en écriture et une en notification
            val canWrite = BluetoothGattCharacteristic.PROPERTY_WRITE or BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE
            val canNotify = BluetoothGattCharacteristic.PROPERTY_NOTIFY or BluetoothGattCharacteristic.PROPERTY_INDICATE
            for (s in g.services) {
                if (s.uuid.toString().endsWith("-0000-1000-8000-00805f9b34fb") && s.uuid.toString().startsWith("000018")) continue
                val w = s.characteristics.firstOrNull { it.properties and canWrite != 0 }
                val n = s.characteristics.firstOrNull { it.properties and canNotify != 0 }
                if (w != null && n != null) return w to n
            }
            return null
        }

        fun open(context: Context, device: BluetoothDevice): BleLink {
            val link = BleLink()
            link.gatt = device.connectGatt(context, false, link.callback, BluetoothDevice.TRANSPORT_LE)
            if (!link.ready.await(20, TimeUnit.SECONDS)) {
                link.close()
                throw IOException("le module BLE ne répond pas (allumé ? à portée ?)")
            }
            link.failure?.let { link.close(); throw IOException(it) }
            if (link.rx == null) { link.close(); throw IOException("connexion BLE perdue") }
            return link
        }
    }
}
