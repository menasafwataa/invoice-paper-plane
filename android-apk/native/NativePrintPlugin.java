package com.almandoub.app;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.util.Base64;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import androidx.core.content.FileProvider;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;

/**
 * What an Android WebView cannot do by itself: window.print() does nothing in it, and it has no
 * share sheet for files. The web app calls these two methods when it runs inside the APK.
 *
 * printHtml: opens Android's own print window (printers, "Save as PDF") with the document.
 * sharePdf: opens the share sheet (WhatsApp and the rest) with a file attached.
 * openUrl: opens a link in the app that handles it (WhatsApp, a browser, RawBT). The WebView ignores
 * window.open and cannot follow "intent:" links, which is how the receipt reaches RawBT.
 */
@CapacitorPlugin(name = "NativePrint")
public class NativePrintPlugin extends Plugin {
    // The WebView must outlive the call or the print job loses its content.
    private WebView printView;

    private static int mils(double mm) {
        return (int) Math.round(mm / 25.4 * 1000.0);
    }

    @PluginMethod
    public void printHtml(final PluginCall call) {
        final String html = call.getString("html");
        if (html == null || html.isEmpty()) {
            call.reject("empty document");
            return;
        }
        final String jobName = call.getString("name", "document");
        final double widthMm = call.getDouble("widthMm", 210.0);
        final double heightMm = call.getDouble("heightMm", 297.0);
        final boolean a4 = widthMm >= 200.0;

        getActivity().runOnUiThread(new Runnable() {
            @Override
            public void run() {
                try {
                    final WebView view = new WebView(getActivity());
                    view.getSettings().setAllowFileAccess(false);
                    view.setWebViewClient(new WebViewClient() {
                        @Override
                        public void onPageFinished(final WebView v, String url) {
                            // Let fonts and the logo finish before the page is captured for printing.
                            new Handler(Looper.getMainLooper()).postDelayed(new Runnable() {
                                @Override
                                public void run() {
                                    try {
                                        PrintManager pm = (PrintManager) getActivity().getSystemService(Context.PRINT_SERVICE);
                                        PrintDocumentAdapter adapter = v.createPrintDocumentAdapter(jobName);
                                        PrintAttributes.Builder attrs = new PrintAttributes.Builder();
                                        attrs.setMinMargins(PrintAttributes.Margins.NO_MARGINS);
                                        if (a4) {
                                            attrs.setMediaSize(PrintAttributes.MediaSize.ISO_A4);
                                        } else {
                                            attrs.setMediaSize(new PrintAttributes.MediaSize("roll", "Roll", mils(widthMm), mils(heightMm)));
                                        }
                                        pm.print(jobName, adapter, attrs.build());
                                        call.resolve();
                                    } catch (Exception e) {
                                        call.reject("print failed: " + e.getMessage());
                                    }
                                }
                            }, 900);
                        }
                    });
                    printView = view;
                    view.loadDataWithBaseURL("https://localhost/", html, "text/html", "utf-8", null);
                } catch (Exception e) {
                    call.reject("print window failed: " + e.getMessage());
                }
            }
        });
    }

    @PluginMethod
    public void sharePdf(PluginCall call) {
        String data = call.getString("base64");
        String name = call.getString("name", "document.pdf");
        String title = call.getString("title", name);
        String mime = call.getString("mime", "application/pdf");
        if (data == null || data.isEmpty()) {
            call.reject("empty file");
            return;
        }
        try {
            // A plain file name: whatever the web app sent must not point outside the cache folder.
            String safe = new File(name).getName();
            File dir = new File(getContext().getCacheDir(), "shared");
            if (!dir.exists() && !dir.mkdirs()) {
                call.reject("cannot create folder");
                return;
            }
            File file = new File(dir, safe);
            FileOutputStream out = new FileOutputStream(file);
            try {
                out.write(Base64.decode(data, Base64.DEFAULT));
            } finally {
                out.close();
            }
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", file);
            Intent send = new Intent(Intent.ACTION_SEND);
            send.setType(mime);
            send.putExtra(Intent.EXTRA_STREAM, uri);
            send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            Intent chooser = Intent.createChooser(send, title);
            chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            getActivity().startActivity(chooser);
            call.resolve();
        } catch (Exception e) {
            call.reject("share failed: " + e.getMessage());
        }
    }

    @PluginMethod
    public void openUrl(PluginCall call) {
        String url = call.getString("url");
        if (url == null || url.isEmpty()) {
            call.reject("empty link");
            return;
        }
        try {
            Intent intent;
            if (url.startsWith("intent:")) {
                // The same reading Chrome gives these links: scheme, package and data together.
                intent = Intent.parseUri(url, Intent.URI_INTENT_SCHEME);
                intent.setComponent(null);
                intent.setSelector(null);
            } else {
                intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            }
            getActivity().startActivity(intent);
            call.resolve();
        } catch (android.content.ActivityNotFoundException e) {
            call.reject("no app", "NO_APP");
        } catch (Exception e) {
            call.reject("open failed: " + e.getMessage());
        }
    }
}
