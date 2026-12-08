package com.almandoub.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.os.Build;

/**
 * What Android says happened to an install it was handed.
 *
 * An install that goes through a PackageInstaller session reports its outcome here: success, a refusal
 * (the file cannot replace this copy, which is the signing case), a cancel, a block by Play Protect, a
 * storage failure. The plain intent hand-off says nothing at all, which is why the screen used to have
 * to guess. This is the answer instead of the guess.
 *
 * The outcome is stored where the plugin reads it, so it survives the app being restarted by the
 * install itself.
 */
public class InstallResultReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, -1);
        String message = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);
        // The legacy package-manager code (EXTRA_LEGACY_STATUS) is a system API, not in the public SDK:
        // referring to it is what stopped the Android build. The status itself names every case this
        // screen cares about, so nothing here needs it.
        AppUpdatePlugin.storeResult(context, status, 0, message == null ? "" : message);

        // A session does not put the "install this app?" sheet on screen by itself: the app has to
        // open the intent it was handed. Until that happens nothing is installed and nothing is lost.
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            Intent confirm = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                    ? intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent.class)
                    : (Intent) intent.getParcelableExtra(Intent.EXTRA_INTENT);
            if (confirm != null) {
                confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                try {
                    context.startActivity(confirm);
                } catch (Exception e) {
                    // Nothing left to try: the status stays "pending", and the screen falls back to
                    // asking whether the copy on the phone changed.
                }
            }
        }
    }
}
