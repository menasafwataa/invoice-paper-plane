package com.almandoub.app;

import android.app.ActivityManager;
import android.content.Context;
import android.os.Debug;
import android.os.Process;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "Memory")
public class MemoryPlugin extends Plugin {
    @PluginMethod
    public void usage(PluginCall call) {
        int pssKb = 0;
        try {
            Context ctx = getContext();
            ActivityManager am = (ActivityManager) ctx.getSystemService(Context.ACTIVITY_SERVICE);
            Debug.MemoryInfo[] infos = am.getProcessMemoryInfo(new int[] { Process.myPid() });
            if (infos != null && infos.length > 0) {
                pssKb = infos[0].getTotalPss();
            }
        } catch (Exception ignored) {
        }
        Runtime rt = Runtime.getRuntime();
        long javaMb = Math.round((rt.totalMemory() - rt.freeMemory()) / (1024.0 * 1024.0));
        JSObject ret = new JSObject();
        ret.put("pssMB", Math.round(pssKb / 1024.0));
        ret.put("javaMB", javaMb);
        call.resolve(ret);
    }
}
