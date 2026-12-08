package com.almandoub.app;

import android.content.Intent;
import android.content.pm.PackageInfo;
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
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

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
 */
@CapacitorPlugin(name = "AppUpdate")
public class AppUpdatePlugin extends Plugin {
    private static final String APK_NAME = "almandoub-update.apk";
    /** Anything smaller than this is an error page, not the app. The APK is about 10 MB. */
    private static final long SMALLEST_APK = 4L * 1024 * 1024;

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
     * Downloads the APK and opens the system installer. Answers {started: true} once the installer is
     * on screen, or {needsPermission: true} when the phone has not allowed installs from this app yet.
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
                } catch (final Exception e) {
                    call.reject("download failed: " + e.getMessage());
                    return;
                }
                getActivity().runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        try {
                            openInstaller(apk);
                            JSObject out = new JSObject();
                            out.put("started", true);
                            call.resolve(out);
                        } catch (Exception e) {
                            call.reject("the installer did not open: " + e.getMessage());
                        }
                    }
                });
            }
        }).start();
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
        if (!dir.exists() && !dir.mkdirs()) throw new Exception("cannot make the update folder");
        File target = new File(dir, APK_NAME);
        if (target.exists() && !target.delete()) throw new Exception("cannot replace the old download");

        HttpURLConnection connection = (HttpURLConnection) new URL(link).openConnection();
        connection.setConnectTimeout(20000);
        connection.setReadTimeout(60000);
        connection.setInstanceFollowRedirects(true);
        connection.setRequestProperty("Accept", "application/octet-stream");
        try {
            int code = connection.getResponseCode();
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

    /** Refuses anything that is not this app, or is not newer than the copy already on the phone. */
    private void check(File apk) throws Exception {
        if (apk.length() < SMALLEST_APK) throw new Exception("the download is too small to be the app");
        PackageInfo info = getContext().getPackageManager().getPackageArchiveInfo(apk.getAbsolutePath(), 0);
        if (info == null) throw new Exception("the download is not an app");
        if (!getContext().getPackageName().equals(info.packageName)) {
            throw new Exception("the download is a different app (" + info.packageName + ")");
        }
        long downloaded = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? info.getLongVersionCode() : info.versionCode;
        PackageInfo current = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
        long installed = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? current.getLongVersionCode() : current.versionCode;
        if (downloaded < installed) {
            throw new Exception("the download is older than the copy on this phone");
        }
    }
}
