package com.almandoub.app;

import android.Manifest;
import android.app.PendingIntent;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothSocket;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.hardware.usb.UsbConstants;
import android.hardware.usb.UsbDevice;
import android.hardware.usb.UsbDeviceConnection;
import android.hardware.usb.UsbEndpoint;
import android.hardware.usb.UsbInterface;
import android.hardware.usb.UsbManager;
import android.os.Build;
import android.util.Base64;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.annotation.ActivityCallback;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.util.Set;
import java.util.UUID;

/**
 * Printing a receipt from inside the app, on the three connections a shop actually has:
 *
 *   - Bluetooth Classic SPP, what an Xprinter and every cheap 58/80mm ESC/POS printer speaks.
 *   - A network printer on the shop's Wi-Fi, addressed by IP and the usual raw port 9100.
 *   - USB over OTG, for a printer plugged into the phone.
 *
 * The document is drawn and captured as a bitmap in the web app, so Arabic prints as pixels instead
 * of through a printer code page. This class only moves bytes.
 *
 * Failures come back as short codes the screen turns into a sentence: BT_OFF, BT_NO_PERMISSION,
 * BT_NO_DEVICE, BT_CONNECT_FAILED, BT_WRITE_FAILED, NET_CONNECT_FAILED, NET_WRITE_FAILED,
 * USB_NOT_FOUND, USB_NO_PERMISSION, USB_WRITE_FAILED.
 */
@CapacitorPlugin(
    name = "ReceiptPrinter",
    permissions = { @Permission(alias = "connect", strings = { Manifest.permission.BLUETOOTH_CONNECT }) }
)
public class ReceiptPrinterPlugin extends Plugin {
    /** The standard serial port profile every SPP thermal printer advertises. */
    private static final UUID SPP_UUID = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB");
    /**
     * أقصى وقت للاتصال بالطابعة (٢٤ ديسمبر ٢٠٢٦). `BluetoothSocket.connect()` من غير مهلة: طابعة
     * مشتركة مع جهاز تاني أو مقفولة بتخلي النداء معلّق، والواجهة بتفضل مستنية من غير رسالة.
     */
    private static final long BT_CONNECT_TIMEOUT_MS = 12000;
    private static final String USB_PERMISSION = "com.almandoub.app.USB_PERMISSION";

    private BluetoothSocket socket;
    private String connectedAddress;

    private BluetoothAdapter adapter() {
        try {
            return BluetoothAdapter.getDefaultAdapter();
        } catch (Exception e) {
            return null;
        }
    }

    /** Android 12 and up asks the user before an app may talk to paired devices. */
    private boolean needsPermission() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
            && getPermissionState("connect") != PermissionState.GRANTED;
    }

    @PluginMethod
    public void status(PluginCall call) {
        BluetoothAdapter a = adapter();
        boolean enabled = false;
        try {
            enabled = a != null && a.isEnabled();
        } catch (SecurityException ignored) {
            // Reading the adapter state needs the permission on 12+; treated as off until granted.
        }
        JSObject ret = new JSObject();
        ret.put("supported", a != null);
        ret.put("enabled", enabled);
        ret.put("permission", needsPermission() ? "prompt" : "granted");
        call.resolve(ret);
    }

    @PluginMethod
    public void btList(PluginCall call) {
        if (needsPermission()) {
            requestPermissionForAlias("connect", call, "listPermissionCallback");
            return;
        }
        doBtList(call);
    }

    @PermissionCallback
    private void listPermissionCallback(PluginCall call) {
        if (needsPermission()) {
            call.reject("BT_NO_PERMISSION");
            return;
        }
        doBtList(call);
    }

    private void doBtList(PluginCall call) {
        BluetoothAdapter a = adapter();
        if (a == null) {
            call.reject("BT_UNSUPPORTED");
            return;
        }
        try {
            if (!a.isEnabled()) {
                call.reject("BT_OFF");
                return;
            }
        } catch (SecurityException e) {
            call.reject("BT_NO_PERMISSION");
            return;
        }
        JSArray arr = new JSArray();
        try {
            Set<BluetoothDevice> bonded = a.getBondedDevices();
            if (bonded != null) {
                for (BluetoothDevice d : bonded) {
                    JSObject o = new JSObject();
                    String name = d.getName();
                    o.put("name", name == null ? "" : name);
                    o.put("address", d.getAddress());
                    arr.put(o);
                }
            }
        } catch (SecurityException e) {
            call.reject("BT_NO_PERMISSION");
            return;
        }
        JSObject ret = new JSObject();
        ret.put("devices", arr);
        call.resolve(ret);
    }

    /**
     * **بيسأل أندرويد يشغّل البلوتوث** (٢٢ ديسمبر ٢٠٢٦، منقول ٢٤ ديسمبر): الكود ده كان في نسخة
     * `android/app/...` اللي **مش بتتبني** — `build.sh` بينسخ `android-apk/native/*.java`، فـ
     * `askBluetoothOn()` في الـJS كانت بتنادي دالة مش موجودة في أي APK. اتنقلت هنا.
     */
    @PluginMethod
    public void requestEnable(PluginCall call) {
        BluetoothAdapter a = adapter();
        if (a == null) {
            call.reject("BT_UNSUPPORTED");
            return;
        }
        try {
            if (a.isEnabled()) {
                JSObject ret = new JSObject();
                ret.put("enabled", true);
                call.resolve(ret);
                return;
            }
        } catch (SecurityException e) {
            call.reject("BT_NO_PERMISSION");
            return;
        }
        try {
            Intent intent = new Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE);
            startActivityForResult(call, intent, "enableResult");
        } catch (Exception e) {
            call.reject("BT_ENABLE_FAILED", String.valueOf(e.getMessage()));
        }
    }

    @ActivityCallback
    private void enableResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        BluetoothAdapter a = adapter();
        boolean on = false;
        try {
            on = a != null && a.isEnabled();
        } catch (SecurityException ignored) {
            // مش مسموح يقرا الحالة: بنعتبرها مقفولة.
        }
        JSObject ret = new JSObject();
        ret.put("enabled", on);
        call.resolve(ret);
    }

    @PluginMethod
    public void btPrint(PluginCall call) {
        if (needsPermission()) {
            requestPermissionForAlias("connect", call, "printPermissionCallback");
            return;
        }
        doBtPrint(call);
    }

    @PermissionCallback
    private void printPermissionCallback(PluginCall call) {
        if (needsPermission()) {
            call.reject("BT_NO_PERMISSION");
            return;
        }
        doBtPrint(call);
    }

    /** Connects when needed, then writes the receipt off the UI thread. */
    private void doBtPrint(final PluginCall call) {
        final byte[] bytes = bytesOf(call);
        final String address = call.getString("address");
        if (bytes == null) return;
        if (address == null || address.isEmpty()) {
            call.reject("BT_NO_DEVICE");
            return;
        }
        final BluetoothAdapter a = adapter();
        if (a == null) {
            call.reject("BT_UNSUPPORTED");
            return;
        }
        try {
            if (!a.isEnabled()) {
                call.reject("BT_OFF");
                return;
            }
        } catch (SecurityException e) {
            call.reject("BT_NO_PERMISSION");
            return;
        }

        new Thread(new Runnable() {
            @Override
            public void run() {
                BluetoothSocket s = socket;
                if (s == null || !s.isConnected() || connectedAddress == null || !connectedAddress.equals(address)) {
                    closeBluetooth();
                    final boolean[] timedOut = { false };
                    try {
                        BluetoothDevice device = a.getRemoteDevice(address);
                        try {
                            a.cancelDiscovery();
                        } catch (SecurityException ignored) {
                            // Discovery is best-effort; a running scan only slows the connect.
                        }
                        // طابعة مش مقترنة: الرسالة تقول له يقترنها، مش «مقدرتش أوصل».
                        if (device.getBondState() != BluetoothDevice.BOND_BONDED) {
                            closeBluetooth();
                            call.reject("BT_NOT_PAIRED");
                            return;
                        }
                        s = device.createRfcommSocketToServiceRecord(SPP_UUID);
                        final BluetoothSocket pending = s;
                        final java.util.Timer watchdog = new java.util.Timer();
                        watchdog.schedule(new java.util.TimerTask() {
                            @Override
                            public void run() {
                                timedOut[0] = true;
                                try {
                                    pending.close();
                                } catch (Exception ignored) {
                                    // Already closed.
                                }
                            }
                        }, BT_CONNECT_TIMEOUT_MS);
                        try {
                            s.connect();
                        } finally {
                            watchdog.cancel();
                        }
                        if (timedOut[0]) {
                            closeBluetooth();
                            call.reject("BT_CONNECT_TIMEOUT");
                            return;
                        }
                        socket = s;
                        connectedAddress = address;
                    } catch (SecurityException e) {
                        closeBluetooth();
                        call.reject("BT_NO_PERMISSION");
                        return;
                    } catch (Exception e) {
                        closeBluetooth();
                        call.reject(timedOut[0] ? "BT_CONNECT_TIMEOUT" : "BT_CONNECT_FAILED", String.valueOf(e.getMessage()));
                        return;
                    }
                }
                try {
                    writeInChunks(s.getOutputStream(), bytes);
                    resolveBytes(call, bytes.length);
                } catch (Exception e) {
                    closeBluetooth();
                    call.reject("BT_WRITE_FAILED", String.valueOf(e.getMessage()));
                }
            }
        }).start();
    }

    /** A raw ESC/POS printer on the LAN: the usual port 9100, no driver involved. */
    @PluginMethod
    public void tcpPrint(final PluginCall call) {
        final byte[] bytes = bytesOf(call);
        final String host = call.getString("host");
        final int port = call.getInt("port", 9100);
        if (bytes == null) return;
        if (host == null || host.trim().isEmpty()) {
            call.reject("NET_CONNECT_FAILED", "no host");
            return;
        }
        new Thread(new Runnable() {
            @Override
            public void run() {
                Socket s = new Socket();
                try {
                    s.connect(new InetSocketAddress(host.trim(), port), 6000);
                } catch (Exception e) {
                    closeQuietly(s);
                    call.reject("NET_CONNECT_FAILED", String.valueOf(e.getMessage()));
                    return;
                }
                try {
                    writeInChunks(s.getOutputStream(), bytes);
                    resolveBytes(call, bytes.length);
                } catch (Exception e) {
                    call.reject("NET_WRITE_FAILED", String.valueOf(e.getMessage()));
                } finally {
                    closeQuietly(s);
                }
            }
        }).start();
    }

    private UsbManager usb() {
        return (UsbManager) getActivity().getSystemService(Context.USB_SERVICE);
    }

    @PluginMethod
    public void usbList(PluginCall call) {
        UsbManager um = usb();
        if (um == null) {
            call.reject("USB_NOT_FOUND");
            return;
        }
        JSArray arr = new JSArray();
        for (UsbDevice d : um.getDeviceList().values()) {
            JSObject o = new JSObject();
            o.put("deviceId", d.getDeviceId());
            o.put("name", d.getProductName() == null ? d.getDeviceName() : d.getProductName());
            o.put("vendorId", d.getVendorId());
            o.put("productId", d.getProductId());
            o.put("granted", um.hasPermission(d));
            arr.put(o);
        }
        JSObject ret = new JSObject();
        ret.put("devices", arr);
        call.resolve(ret);
    }

    /** Android asks the user once per device before an app may write to it. */
    @PluginMethod
    public void usbRequest(final PluginCall call) {
        final UsbManager um = usb();
        final int deviceId = call.getInt("deviceId", -1);
        UsbDevice target = null;
        if (um != null) {
            for (UsbDevice d : um.getDeviceList().values()) {
                if (d.getDeviceId() == deviceId) target = d;
            }
        }
        if (um == null || target == null) {
            call.reject("USB_NOT_FOUND");
            return;
        }
        if (um.hasPermission(target)) {
            JSObject ret = new JSObject();
            ret.put("granted", true);
            call.resolve(ret);
            return;
        }
        final PluginCall pending = call;
        final BroadcastReceiver receiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                try {
                    getActivity().unregisterReceiver(this);
                } catch (Exception ignored) {
                    // Already gone: the answer still arrives.
                }
                boolean granted = intent.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false);
                JSObject ret = new JSObject();
                ret.put("granted", granted);
                pending.resolve(ret);
            }
        };
        IntentFilter filter = new IntentFilter(USB_PERMISSION);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            getActivity().registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED);
        } else {
            getActivity().registerReceiver(receiver, filter);
        }
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) flags |= PendingIntent.FLAG_IMMUTABLE;
        PendingIntent pi = PendingIntent.getBroadcast(
            getActivity(),
            0,
            new Intent(USB_PERMISSION).setPackage(getActivity().getPackageName()),
            flags
        );
        um.requestPermission(target, pi);
    }

    @PluginMethod
    public void usbPrint(final PluginCall call) {
        final byte[] bytes = bytesOf(call);
        final int deviceId = call.getInt("deviceId", -1);
        if (bytes == null) return;
        final UsbManager um = usb();
        UsbDevice target = null;
        if (um != null) {
            for (UsbDevice d : um.getDeviceList().values()) {
                if (d.getDeviceId() == deviceId) target = d;
            }
        }
        if (um == null || target == null) {
            call.reject("USB_NOT_FOUND");
            return;
        }
        if (!um.hasPermission(target)) {
            call.reject("USB_NO_PERMISSION");
            return;
        }
        final UsbDevice device = target;
        new Thread(new Runnable() {
            @Override
            public void run() {
                UsbDeviceConnection conn = um.openDevice(device);
                if (conn == null) {
                    call.reject("USB_NO_PERMISSION");
                    return;
                }
                try {
                    UsbInterface iface = null;
                    UsbEndpoint out = null;
                    for (int i = 0; i < device.getInterfaceCount() && out == null; i++) {
                        UsbInterface candidate = device.getInterface(i);
                        for (int j = 0; j < candidate.getEndpointCount(); j++) {
                            UsbEndpoint ep = candidate.getEndpoint(j);
                            if (ep.getDirection() == UsbConstants.USB_DIR_OUT && ep.getType() == UsbConstants.USB_ENDPOINT_XFER_BULK) {
                                iface = candidate;
                                out = ep;
                                break;
                            }
                        }
                    }
                    if (iface == null || out == null) {
                        call.reject("USB_WRITE_FAILED", "no bulk out endpoint");
                        return;
                    }
                    conn.claimInterface(iface, true);
                    int packet = out.getMaxPacketSize() > 0 ? out.getMaxPacketSize() : 64;
                    int chunk = Math.min(packet, 4096);
                    for (int i = 0; i < bytes.length; i += chunk) {
                        int len = Math.min(chunk, bytes.length - i);
                        byte[] slice = new byte[len];
                        System.arraycopy(bytes, i, slice, 0, len);
                        int sent = conn.bulkTransfer(out, slice, len, 5000);
                        if (sent < 0) {
                            call.reject("USB_WRITE_FAILED", "bulk transfer refused");
                            return;
                        }
                    }
                    resolveBytes(call, bytes.length);
                } catch (Exception e) {
                    call.reject("USB_WRITE_FAILED", String.valueOf(e.getMessage()));
                } finally {
                    conn.close();
                }
            }
        }).start();
    }

    @PluginMethod
    public void disconnect(PluginCall call) {
        closeBluetooth();
        call.resolve();
    }

    /**
     * Hands the receipt to the printer in pieces. Bluetooth SPP already pushes back when the printer's
     * buffer is full (the write blocks), so the pause only has to be long enough not to overrun a
     * cheap controller: 1KB then a breath. The old 256 bytes every 20ms turned a long receipt into
     * several seconds of waiting before the app could even say it had sent it.
     */
    private void writeInChunks(OutputStream out, byte[] bytes) throws Exception {
        final int chunk = 1024;
        for (int i = 0; i < bytes.length; i += chunk) {
            int len = Math.min(chunk, bytes.length - i);
            out.write(bytes, i, len);
            out.flush();
            try {
                Thread.sleep(4);
            } catch (InterruptedException ignored) {
                // Nothing to clean up: the loop ends with the data.
            }
        }
        out.flush();
    }

    private byte[] bytesOf(PluginCall call) {
        String data = call.getString("data");
        if (data == null || data.isEmpty()) {
            call.reject("BT_EMPTY");
            return null;
        }
        try {
            return Base64.decode(data, Base64.DEFAULT);
        } catch (IllegalArgumentException e) {
            call.reject("BT_EMPTY", "bad base64");
            return null;
        }
    }

    private void resolveBytes(PluginCall call, int count) {
        JSObject ret = new JSObject();
        ret.put("bytes", count);
        call.resolve(ret);
    }

    private void closeQuietly(Socket s) {
        try {
            s.close();
        } catch (Exception ignored) {
            // Already closed.
        }
    }

    private void closeBluetooth() {
        BluetoothSocket s = socket;
        socket = null;
        connectedAddress = null;
        if (s != null) {
            try {
                s.close();
            } catch (Exception ignored) {
                // Already closed or the printer went away.
            }
        }
    }
}
