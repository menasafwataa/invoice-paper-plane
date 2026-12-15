package com.almandoub.app;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.content.pm.SigningInfo;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.HashSet;
import java.util.Set;

/**
 * Updating the app from inside the app.
 *
 * Android will not let an app replace itself silently — only the Play Store and the Amazon Appstore
 * can do that. What an app may do is download the new APK and hand it to the system installer, which
 * shows its own "تحديث التطبيق؟" sheet and does the install. That is the whole of what this plugin
 * adds: the download (the WebView cannot write a file the installer can read) and the hand-off.
 *
 * Two things this refuses to do, because both end in the "لم يتم تثبيت التطبيق" message a rep reads
 * as "the app is broken":
 *   - hand over a file that is not this app (a wrong download, an HTML error page);
 *   - hand over a build older than the one already installed, which Android refuses as a downgrade.
 *
 * installApk answers {needsPermission: true} instead of downloading when the phone has not yet allowed
 * this app to install apps. The screen asks for that once, in Settings, and the next tap installs.
 *
 * It also answers {signingMismatch: true} — the one refusal Android will never let any app get past —
 * when the download carries a different signing certificate from the copy on the phone. That happens
 * for every copy already out there the day the releases start being signed with the release key.
 * Nothing here can install over it; what the screen can do is say so plainly, once, instead of
 * handing over a file the installer will reject with "لم يتم تثبيت التطبيق".
 */
@CapacitorPlugin(name = "AppUpdate")
public class AppUpdatePlugin extends Plugin {
    private static final String APK_NAME = "almandoub-update.apk";
    /** Anything smaller than this is an error page, not the app. The APK is about 10 MB. */
    private static final long SMALLEST_APK = 4L * 1024 * 1024;

    /** Where the installer's answer is kept, so it outlives the app restart an install causes. */
    static final String PREFS = "almandoub-update";
    private static final String KEY_STATUS = "install-status";
    private static final String KEY_CODE = "install-code";
    private static final String KEY_MESSAGE = "install-message";
    private static final String KEY_AT = "install-at";
    static final String ACTION_INSTALL_STATUS = "com.almandoub.app.INSTALL_STATUS";
    static final String EXTRA_SESSION = "session";

    /** The download is signed with a key that cannot go over the copy installed here. */
    private static class SigningMismatch extends Exception {
        SigningMismatch() {
            super("the download is signed with a different key from the copy on this phone");
        }
    }

    /** Where this copy came from: "amazon", "play", "sideload", or the installer's own package name. */
    @PluginMethod
    public void installerSource(PluginCall call) {
        JSObject out = new JSObject();
        out.put("source", installerSource());
        call.resolve(out);
    }

    private String installerSource() {
        try {
            String pkg = getContext().getPackageName();
            String installer;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                installer = getContext().getPackageManager().getInstallSourceInfo(pkg).getInstallingPackageName();
            } else {
                installer = getContext().getPackageManager().getInstallerPackageName(pkg);
            }
            if (installer == null || installer.isEmpty()) return "sideload";
            if ("com.amazon.venezia".equals(installer)) return "amazon";
            if ("com.android.vending".equals(installer)) return "play";
            return installer;
        } catch (Exception e) {
            return "sideload";
        }
    }

    /** versionCode/versionName of the copy actually installed, so an older download is never offered. */
    @PluginMethod
    public void appVersion(PluginCall call) {
        JSObject out = new JSObject();
        try {
            PackageInfo info = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
            long code = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? info.getLongVersionCode() : info.versionCode;
            out.put("versionCode", code);
            out.put("versionName", info.versionName == null ? "" : info.versionName);
            call.resolve(out);
        } catch (Exception e) {
            call.reject("no package info: " + e.getMessage());
        }
    }

    /** Opens the store that owns this copy, so an update from there keeps the same signature. */
    @PluginMethod
    public void openStorePage(PluginCall call) {
        String store = call.getString("store", "amazon");
        String pkg = getContext().getPackageName();
        String url = "play".equals(store) ? "market://details?id=" + pkg : "amzn://apps/android?p=" + pkg;
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("no store app: " + e.getMessage());
        }
    }

    /** The one-time "allow this app to install apps" switch, opened at the right page. */
    @PluginMethod
    public void openInstallSettings(PluginCall call) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                Intent intent = new Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + getContext().getPackageName()));
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(intent);
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("no settings page: " + e.getMessage());
        }
    }

    /**
     * The copy Android has installed right now: its lastUpdateTime and version code.
     *
     * lastUpdateTime is the only fact Android gives an app about an install it handed over. Reading it
     * before the hand-off and again afterwards says whether the copy was replaced, which is a fact,
     * unlike guessing from the app still running.
     */
    @PluginMethod
    public void installedAt(PluginCall call) {
        try {
            PackageInfo info = getContext().getPackageManager()
                    .getPackageInfo(getContext().getPackageName(), 0);
            JSObject out = new JSObject();
            out.put("lastUpdateTime", info.lastUpdateTime);
            out.put("versionCode", Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                    ? info.getLongVersionCode()
                    : info.versionCode);
            call.resolve(out);
        } catch (Exception e) {
            call.reject("cannot read the installed copy: " + e.getMessage());
        }
    }

    /**
     * What Android said about the last install this app handed over.
     *
     * "incompatible" is the signing refusal, read from Android rather than guessed at; "blocked" is
     * Play Protect or a device policy; "aborted" is him backing out of the sheet; "storage" is a full
     * phone. Anything else is "failed", with Android's own message alongside it.
     */
    @PluginMethod
    public void installStatus(PluginCall call) {
        SharedPreferences prefs = getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        JSObject out = new JSObject();
        out.put("status", statusName(prefs.getInt(KEY_STATUS, -1)));
        out.put("code", prefs.getInt(KEY_CODE, 0));
        out.put("message", prefs.getString(KEY_MESSAGE, ""));
        out.put("at", prefs.getLong(KEY_AT, 0));
        call.resolve(out);
    }

    /** Called from InstallResultReceiver, which runs in this app's own process. */
    static void storeResult(Context context, int status, int code, String message) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                .edit()
                .putInt(KEY_STATUS, status)
                .putInt(KEY_CODE, code)
                .putString(KEY_MESSAGE, message)
                .putLong(KEY_AT, System.currentTimeMillis())
                .apply();
    }

    private static String statusName(int status) {
        if (status < 0) return "none";
        if (status == PackageInstaller.STATUS_SUCCESS) return "success";
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) return "pending";
        if (status == PackageInstaller.STATUS_FAILURE_INCOMPATIBLE) return "incompatible";
        if (status == PackageInstaller.STATUS_FAILURE_ABORTED) return "aborted";
        if (status == PackageInstaller.STATUS_FAILURE_BLOCKED) return "blocked";
        if (status == PackageInstaller.STATUS_FAILURE_STORAGE) return "storage";
        return "failed";
    }

    /**
     * This app's own page in Settings, which is where a copy signed with another key is removed before
     * the new one is installed from a file.
     */
    @PluginMethod
    public void openAppSettings(PluginCall call) {
        try {
            Intent intent = new Intent(
                    Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.parse("package:" + getContext().getPackageName()));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("no settings page: " + e.getMessage());
        }
    }

    /**
     * Downloads the APK and opens the system installer. Answers {started: true} once the installer is
     * on screen, {needsPermission: true} when the phone has not allowed installs from this app yet, or
     * {signingMismatch: true} when the download is signed with a key that cannot replace this copy.
     */
    @PluginMethod
    public void installApk(final PluginCall call) {
        final String link = call.getString("url");
        if (link == null || !link.startsWith("https://")) {
            call.reject("the update link is missing or is not https");
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                && !getContext().getPackageManager().canRequestPackageInstalls()) {
            JSObject out = new JSObject();
            out.put("needsPermission", true);
            call.resolve(out);
            return;
        }
        // The download is megabytes over a phone's connection: never on the thread that draws the app.
        new Thread(new Runnable() {
            @Override
            public void run() {
                final File apk;
                try {
                    apk = download(link);
                } catch (final SigningMismatch e) {
                    // Nothing to hand over: Android refuses this file over the copy on the phone. The
                    // screen says what to do instead, and the file is not left filling the cache.
                    discardDownload();
                    JSObject out = new JSObject();
                    out.put("signingMismatch", true);
                    out.put("url", link);
                    call.resolve(out);
                    return;
                } catch (final Exception e) {
                    call.reject("download failed: " + e.getMessage());
                    return;
                }
                getActivity().runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        try {
                            startSession(apk);
                            JSObject out = new JSObject();
                            out.put("started", true);
                            out.put("reported", true);
                            call.resolve(out);
                            return;
                        } catch (Exception e) {
                            // The session is how the app learns what happened. When it cannot be used,
                            // the old hand-off still installs the file; it just cannot say why not.
                        }
                        try {
                            openInstaller(apk);
                            JSObject out = new JSObject();
                            out.put("started", true);
                            out.put("reported", false);
                            call.resolve(out);
                        } catch (Exception e) {
                            call.reject("the installer did not open: " + e.getMessage());
                        }
                    }
                });
            }
        }).start();
    }

    /**
     * Installs through a PackageInstaller session, which is the only way Android tells an app what
     * happened to the file it handed over: success, the signing refusal, a cancel, a block, no space.
     */
    private void startSession(File apk) throws Exception {
        PackageManager pm = getContext().getPackageManager();
        PackageInstaller installer = pm.getPackageInstaller();
        if (installer == null) throw new Exception("this phone has no package installer");
        PackageInstaller.SessionParams params =
                new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        params.setAppPackageName(getContext().getPackageName());
        int sessionId = installer.createSession(params);
        PackageInstaller.Session session = installer.openSession(sessionId);
        try {
            InputStream in = new FileInputStream(apk);
            OutputStream out = session.openWrite(APK_NAME, 0, apk.length());
            try {
                byte[] buffer = new byte[64 * 1024];
                int read;
                while ((read = in.read(buffer)) > 0) out.write(buffer, 0, read);
                session.fsync(out);
            } finally {
                out.close();
                in.close();
            }
            // A result from an earlier attempt must not answer this one.
            storeResult(getContext(), -1, 0, "");
            Intent status = new Intent(getContext(), InstallResultReceiver.class)
                    .setAction(ACTION_INSTALL_STATUS)
                    .putExtra(EXTRA_SESSION, sessionId);
            int flags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) flags |= PendingIntent.FLAG_MUTABLE;
            PendingIntent pending = PendingIntent.getBroadcast(getContext(), sessionId, status, flags);
            // Commit on the session, not on the installer: PackageInstaller.commit(int, IntentSender) is
            // not in the public SDK, and that was the second compile error.
            session.commit(pending.getIntentSender());
        } finally {
            session.close();
        }
    }

    private void openInstaller(File apk) {
        Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", apk);
        Intent intent = new Intent(Intent.ACTION_VIEW);
        intent.setDataAndType(uri, "application/vnd.android.package-archive");
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(intent);
    }

    private File download(String link) throws Exception {
        File dir = new File(getContext().getCacheDir(), "update");
        // Nothing an earlier attempt left behind may be handed over as if it were this download.
        clearDownloads(dir);
        if (!dir.exists() && !dir.mkdirs()) throw new Exception("cannot make the update folder");
        File target = new File(dir, APK_NAME + "." + System.currentTimeMillis() + ".apk");

        HttpURLConnection connection = open(link, true);
        try {
            int code = connection.getResponseCode();
            if (code != HttpURLConnection.HTTP_OK) {
                // A host that does not like the cache-busting marker still gets the plain link.
                connection.disconnect();
                connection = open(link, false);
                code = connection.getResponseCode();
            }
            if (code != HttpURLConnection.HTTP_OK) throw new Exception("HTTP " + code);
            InputStream in = connection.getInputStream();
            FileOutputStream out = new FileOutputStream(target);
            try {
                byte[] buffer = new byte[64 * 1024];
                int read;
                while ((read = in.read(buffer)) > 0) out.write(buffer, 0, read);
            } finally {
                out.close();
                in.close();
            }
        } finally {
            connection.disconnect();
        }
        check(target);
        return target;
    }

    /**
     * A connection that asks for the file itself, never a copy a cache kept from an earlier build.
     *
     * The download page's address never changes while the file behind it does, so a cached answer can
     * be a build from before today — signed with a key this phone cannot take. The marker makes each
     * attempt its own address, and the headers say the same thing to anything in between.
     */
    private HttpURLConnection open(String link, boolean fresh) throws Exception {
        String address = link;
        if (fresh) address = link + (link.contains("?") ? "&" : "?") + "fresh=" + System.currentTimeMillis();
        HttpURLConnection connection = (HttpURLConnection) new URL(address).openConnection();
        connection.setConnectTimeout(20000);
        connection.setReadTimeout(60000);
        connection.setInstanceFollowRedirects(true);
        connection.setUseCaches(false);
        connection.setRequestProperty("Accept", "application/octet-stream");
        connection.setRequestProperty("Cache-Control", "no-cache, no-store, max-age=0");
        connection.setRequestProperty("Pragma", "no-cache");
        return connection;
    }

    /** Every file an earlier attempt left in the update folder. */
    private void clearDownloads(File dir) {
        try {
            File[] stale = dir.listFiles();
            if (stale == null) return;
            for (File file : stale) {
                if (file.isFile()) file.delete();
            }
        } catch (Exception e) {
            /* nothing to clean up, or nothing we may clean */
        }
    }

    /**
     * Refuses anything that is not this app, is signed with a key that cannot replace this copy, or is
     * not newer than the copy already on the phone.
     */
    private void check(File apk) throws Exception {
        if (apk.length() < SMALLEST_APK) throw new Exception("the download is too small to be the app");
        PackageInfo info = getContext().getPackageManager().getPackageArchiveInfo(apk.getAbsolutePath(), 0);
        if (info == null) throw new Exception("the download is not an app");
        if (!getContext().getPackageName().equals(info.packageName)) {
            throw new Exception("the download is a different app (" + info.packageName + ")");
        }
        if (!sameSigner(apk)) throw new SigningMismatch();
        long downloaded = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? info.getLongVersionCode() : info.versionCode;
        PackageInfo current = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
        long installed = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? current.getLongVersionCode() : current.versionCode;
        if (downloaded < installed) {
            throw new Exception("the download is older than the copy on this phone");
        }
    }

    /**
     * Whether the download carries the same signing certificate as the copy installed here.
     *
     * Android will not install over an app signed with another key, and no permission makes it. The
     * only way past it is one uninstall and a fresh install, so the answer has to reach the screen
     * before the installer does — otherwise the rep sees "لم يتم تثبيت التطبيق" and reads it as the app
     * being broken.
     *
     * A certificate that cannot be read on either side is not treated as a mismatch: the install is
     * attempted exactly as before rather than blocked on a guess.
     */
    private boolean sameSigner(File apk) {
        try {
            Set<String> downloaded = certificates(apk.getAbsolutePath(), true);
            Set<String> installed = certificates(getContext().getPackageName(), false);
            if (downloaded == null || installed == null) return true;
            if (downloaded.isEmpty() || installed.isEmpty()) return true;
            return installed.containsAll(downloaded);
        } catch (Exception e) {
            return true;
        }
    }

    /** SHA-256 of every certificate a package carries, or null when they cannot be read. */
    private Set<String> certificates(String pathOrPackage, boolean archive) throws Exception {
        PackageManager pm = getContext().getPackageManager();
        int flags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                ? PackageManager.GET_SIGNING_CERTIFICATES
                : PackageManager.GET_SIGNATURES;
        PackageInfo info = archive
                ? pm.getPackageArchiveInfo(pathOrPackage, flags)
                : pm.getPackageInfo(pathOrPackage, flags);
        if (info == null) return null;
        Signature[] signatures;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            SigningInfo signing = info.signingInfo;
            if (signing == null) {
                // A file signed the old way carries no signing block at all. Reading it through the
                // older field is what keeps a stale, differently-signed download from slipping past
                // the comparison as "cannot tell".
                info = archive
                        ? pm.getPackageArchiveInfo(pathOrPackage, PackageManager.GET_SIGNATURES)
                        : pm.getPackageInfo(pathOrPackage, PackageManager.GET_SIGNATURES);
                signatures = info == null ? null : info.signatures;
            } else {
                signatures = signing.hasMultipleSigners()
                        ? signing.getApkContentsSigners()
                        : signing.getSigningCertificateHistory();
            }
        } else {
            signatures = info.signatures;
        }
        if (signatures == null || signatures.length == 0) return null;
        Set<String> out = new HashSet<>();
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        for (Signature signature : signatures) {
            digest.reset();
            byte[] hash = digest.digest(signature.toByteArray());
            StringBuilder hex = new StringBuilder(hash.length * 2);
            for (byte b : hash) hex.append(String.format("%02X", b));
            out.add(hex.toString());
        }
        return out;
    }

    /** The download that cannot be installed is of no use to anyone; the screen offers the link instead. */
    private void discardDownload() {
        clearDownloads(new File(getContext().getCacheDir(), "update"));
    }
}
