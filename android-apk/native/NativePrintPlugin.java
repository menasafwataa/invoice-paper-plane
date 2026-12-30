package com.almandoub.app;

import android.content.Context;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.annotation.ActivityCallback;
import com.google.android.gms.auth.GoogleAuthUtil;
import com.google.android.gms.auth.UserRecoverableAuthException;
import com.google.android.gms.auth.api.signin.GoogleSignIn;
import com.google.android.gms.auth.api.signin.GoogleSignInAccount;
import com.google.android.gms.auth.api.signin.GoogleSignInClient;
import com.google.android.gms.auth.api.signin.GoogleSignInOptions;
import com.google.android.gms.common.api.ApiException;
import com.google.android.gms.common.api.Scope;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import android.content.Intent;
import android.content.ContentValues;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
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
 * shareText: the same sheet with plain text, for a report or a message.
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

    /**
     * The share sheet with plain text. The WebView has no navigator.share, so without this the app
     * could only copy to the clipboard and call it a share.
     */
    @PluginMethod
    public void shareText(PluginCall call) {
        String text = call.getString("text");
        String title = call.getString("title", "");
        if (text == null || text.isEmpty()) {
            call.reject("empty text");
            return;
        }
        try {
            Intent send = new Intent(Intent.ACTION_SEND);
            send.setType("text/plain");
            send.putExtra(Intent.EXTRA_TEXT, text);
            Intent chooser = Intent.createChooser(send, title);
            getActivity().startActivity(chooser);
            call.resolve();
        } catch (Exception e) {
            call.reject("share failed: " + e.getMessage());
        }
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

    /**
     * saveFile: writes the file into the phone's Downloads folder and answers with its path.
     *
     * Why it exists (٣٠ ديسمبر ٢٠٢٦): the share sheet is the only way the WebView had to hand a
     * backup to the user, and when it fails the file is simply gone. Downloads is a place the user
     * can find later with any file manager, and the answer carries the path so the screen can say
     * where the file went instead of «مفيش ملف».
     */
    @PluginMethod
    public void saveFile(PluginCall call) {
        String data = call.getString("base64");
        String name = call.getString("name", "document");
        String mime = call.getString("mime", "application/octet-stream");
        if (data == null || data.isEmpty()) {
            call.reject("empty file");
            return;
        }
        try {
            byte[] bytes = Base64.decode(data, Base64.DEFAULT);
            String safe = new File(name).getName();
            String path;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ContentValues values = new ContentValues();
                values.put(MediaStore.Downloads.DISPLAY_NAME, safe);
                values.put(MediaStore.Downloads.MIME_TYPE, mime);
                values.put(MediaStore.Downloads.IS_PENDING, 1);
                Uri uri = getContext().getContentResolver()
                        .insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                if (uri == null) {
                    call.reject("cannot create file");
                    return;
                }
                OutputStream out = getContext().getContentResolver().openOutputStream(uri);
                if (out == null) {
                    call.reject("cannot open file");
                    return;
                }
                try {
                    out.write(bytes);
                } finally {
                    out.close();
                }
                values.clear();
                values.put(MediaStore.Downloads.IS_PENDING, 0);
                getContext().getContentResolver().update(uri, values, null, null);
                path = "Downloads/" + safe;
            } else {
                File dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
                if (!dir.exists() && !dir.mkdirs()) {
                    call.reject("cannot create folder");
                    return;
                }
                File file = new File(dir, safe);
                FileOutputStream out = new FileOutputStream(file);
                try {
                    out.write(bytes);
                } finally {
                    out.close();
                }
                path = file.getAbsolutePath();
            }
            JSObject ret = new JSObject();
            ret.put("path", path);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("save failed: " + e.getMessage());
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

    /* ---------- Google Drive backup ----------
     * The app's own Google account authorises once, then every backup is written straight into a
     * folder called Almandoub in that account's Drive. The token comes from Play Services, so it is
     * renewed silently and nothing long-lived is stored on the phone.
     */

    private static final String DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
    private static final String DRIVE_FOLDER = "Almandoub";
    private static final int DRIVE_KEEP = 10;

    private GoogleSignInClient driveClient() {
        GoogleSignInOptions opts = new GoogleSignInOptions.Builder(GoogleSignInOptions.DEFAULT_SIGN_IN)
                .requestEmail()
                .requestScopes(new Scope(DRIVE_SCOPE))
                .build();
        return GoogleSignIn.getClient(getContext(), opts);
    }

    @PluginMethod
    public void driveStatus(PluginCall call) {
        GoogleSignInAccount acc = GoogleSignIn.getLastSignedInAccount(getContext());
        /**
         * «متصل» معناها إن **صلاحية درايف نفسها** موجودة (٣٠ ديسمبر ٢٠٢٦، مينا: «تعذر ربط درايف»).
         * كان بيكفي إن فيه حساب مسجّل، فالشاشة تقول «متصل» والرفع يفشل NEEDS_CONSENT ومحدش يعرف ليه.
         */
        boolean scoped = acc != null && GoogleSignIn.hasPermissions(acc, new Scope(DRIVE_SCOPE));
        JSObject ret = new JSObject();
        ret.put("connected", scoped);
        ret.put("email", acc == null || acc.getEmail() == null ? "" : acc.getEmail());
        call.resolve(ret);
    }

    @PluginMethod
    public void driveConnect(PluginCall call) {
        startActivityForResult(call, driveClient().getSignInIntent(), "driveSignInResult");
    }

    @ActivityCallback
    private void driveSignInResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        try {
            GoogleSignInAccount acc = GoogleSignIn.getSignedInAccountFromIntent(result.getData())
                    .getResult(ApiException.class);
            JSObject ret = new JSObject();
            ret.put("connected", acc != null);
            ret.put("email", acc == null || acc.getEmail() == null ? "" : acc.getEmail());
            call.resolve(ret);
        } catch (ApiException e) {
            /**
             * **السبب الحقيقي بيتسجل ويتبعت** (٣٠ ديسمبر ٢٠٢٦). الشاشة كانت بتقول «تعذر ربط درايف.
             * جرّب تاني.» وخلاص، والرسالة الحقيقية — DEVELOPER_ERROR (١٠) أو حساب مش مسموح أو شبكة —
             * كانت بتضيع. رقم الحالة هو اللي بيفرّق بينهم، فبيتسجل على الجهاز وبيوصل للشاشة.
             */
            String why = "sign in failed: code=" + e.getStatusCode()
                    + (e.getStatusMessage() == null ? "" : " " + e.getStatusMessage());
            noteDriveError(why);
            call.reject(why, "SIGN_IN_FAILED");
        } catch (Exception e) {
            /**
             * **الرجوع من شاشة جوجل من غير نتيجة** (٣٠ ديسمبر ٢٠٢٦). لو المستخدم قفل شاشة جوجل
             * ورجع، `result.getData()` بتبقى فاضية و`getSignedInAccountFromIntent` بترمي
             * NullPointer — والكود كان بيمسك `ApiException` بس، فالـpromise يفضل معلّق والزرار يفضل
             * مقفول على «جاري الربط» للأبد. أي استثناء تاني بيترفض برسالة واضحة بدل ما يعلّق.
             */
            String why = "sign in failed: " + e.getClass().getSimpleName()
                    + (e.getMessage() == null ? "" : " " + e.getMessage());
            noteDriveError(why);
            call.reject(why, "SIGN_IN_FAILED");
        }
    }

    @PluginMethod
    public void driveDisconnect(PluginCall call) {
        driveClient().signOut();
        call.resolve();
    }

    /** Writes the file into the app's Drive folder and keeps the newest copies only. */
    @PluginMethod
    public void driveUpload(final PluginCall call) {
        final String data = call.getString("base64");
        final String name = call.getString("name", "sales-backup.json.gz");
        final String mime = call.getString("mime", "application/gzip");
        if (data == null || data.isEmpty()) {
            call.reject("empty file");
            return;
        }
        final GoogleSignInAccount acc = GoogleSignIn.getLastSignedInAccount(getContext());
        if (acc == null) {
            call.reject("not connected", "NOT_CONNECTED");
            return;
        }
        final byte[] bytes;
        try {
            bytes = Base64.decode(data, Base64.DEFAULT);
        } catch (Exception e) {
            call.reject("bad data");
            return;
        }
        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    String token = GoogleAuthUtil.getToken(getContext(), acc.getAccount(), "oauth2:" + DRIVE_SCOPE);
                    String folderId = ensureFolder(token);
                    String fileId = uploadFile(token, folderId, name, mime, bytes);
                    pruneOld(token, folderId);
                    JSObject ret = new JSObject();
                    ret.put("id", fileId);
                    ret.put("name", name);
                    ret.put("size", bytes.length);
                    call.resolve(ret);
                } catch (UserRecoverableAuthException e) {
                    noteDriveError("upload needs consent");
                    call.reject("needs consent", "NEEDS_CONSENT");
                } catch (Exception e) {
                    noteDriveError("upload failed: " + e.getMessage());
                    call.reject("upload failed: " + e.getMessage());
                }
            }
        }).start();
    }

    /**
     * driveList: النسخ اللي على درايف، من الأحدث للأقدم.
     *
     * ليه موجودة (٣٠ ديسمبر ٢٠٢٦، مينا): «نسخة احتياطية تلقائية يومية على جوجل درايف + استرجاع بقائمة
     * النسخ». الرفع كان موجود والتنزيل لأ، فكانت النسخة على درايف أمانة بلا طريق رجوع. دي **قراءة
     * بس**: ما بتنشئش فولدر وما بترفعش حاجة.
     */
    @PluginMethod
    public void driveList(final PluginCall call) {
        final GoogleSignInAccount acc = GoogleSignIn.getLastSignedInAccount(getContext());
        if (acc == null) {
            call.reject("not connected", "NOT_CONNECTED");
            return;
        }
        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    String token = GoogleAuthUtil.getToken(getContext(), acc.getAccount(), "oauth2:" + DRIVE_SCOPE);
                    JSONArray out = new JSONArray();
                    String folderId = findFolder(token);
                    if (folderId != null) {
                        String q = URLEncoder.encode("'" + folderId + "' in parents and trashed=false", "UTF-8");
                        HttpURLConnection list = open(
                                "https://www.googleapis.com/drive/v3/files?spaces=drive&fields=files(id,name,createdTime,size)&pageSize=100&orderBy=createdTime desc&q=" + q, token, "GET");
                        JSONArray files = new JSONObject(readBody(list)).optJSONArray("files");
                        if (files != null) {
                            for (int i = 0; i < files.length(); i++) {
                                JSONObject f = files.getJSONObject(i);
                                String name = f.optString("name", "");
                                // الملفات التانية اللي في نفس الفولدر (لو المستخدم حط حاجة بإيده) مش نسخ.
                                if (!name.startsWith("sales-backup-")) continue;
                                JSONObject row = new JSONObject();
                                row.put("id", f.optString("id", ""));
                                row.put("name", name);
                                row.put("createdTime", f.optString("createdTime", ""));
                                row.put("size", f.optLong("size", 0));
                                out.put(row);
                            }
                        }
                    }
                    JSObject ret = new JSObject();
                    ret.put("files", out);
                    call.resolve(ret);
                } catch (UserRecoverableAuthException e) {
                    noteDriveError("list needs consent");
                    call.reject("needs consent", "NEEDS_CONSENT");
                } catch (Exception e) {
                    noteDriveError("list failed: " + e.getMessage());
                    call.reject("list failed: " + e.getMessage());
                }
            }
        }).start();
    }

    /**
     * driveDownload: نسخة واحدة ترجع من درايف كبايتس، عشان الاسترجاع يفحصها قبل ما يكتب أي حاجة.
     *
     * ملف برّه فولدر البرنامج بيترفض هنا، قبل ما يوصل لمسار الاسترجاع.
     */
    @PluginMethod
    public void driveDownload(final PluginCall call) {
        final String fileId = call.getString("id");
        final String wanted = call.getString("name", "sales-backup.json.gz");
        if (fileId == null || fileId.isEmpty()) {
            call.reject("missing file id");
            return;
        }
        final GoogleSignInAccount acc = GoogleSignIn.getLastSignedInAccount(getContext());
        if (acc == null) {
            call.reject("not connected", "NOT_CONNECTED");
            return;
        }
        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    String token = GoogleAuthUtil.getToken(getContext(), acc.getAccount(), "oauth2:" + DRIVE_SCOPE);
                    String folderId = findFolder(token);
                    HttpURLConnection meta = open(
                            "https://www.googleapis.com/drive/v3/files/" + fileId + "?fields=id,name,size,parents", token, "GET");
                    JSONObject info = new JSONObject(readBody(meta));
                    boolean mine = false;
                    JSONArray parents = info.optJSONArray("parents");
                    if (folderId != null && parents != null) {
                        for (int i = 0; i < parents.length(); i++) {
                            if (folderId.equals(parents.optString(i))) mine = true;
                        }
                    }
                    if (!mine) {
                        call.reject("not in the app folder", "NOT_OURS");
                        return;
                    }
                    HttpURLConnection dl = open(
                            "https://www.googleapis.com/drive/v3/files/" + fileId + "?alt=media", token, "GET");
                    byte[] bytes = readBytes(dl);
                    JSObject ret = new JSObject();
                    ret.put("id", fileId);
                    ret.put("name", info.optString("name", wanted));
                    ret.put("size", bytes.length);
                    ret.put("base64", Base64.encodeToString(bytes, Base64.NO_WRAP));
                    call.resolve(ret);
                } catch (UserRecoverableAuthException e) {
                    noteDriveError("download needs consent");
                    call.reject("needs consent", "NEEDS_CONSENT");
                } catch (Exception e) {
                    noteDriveError("download failed: " + e.getMessage());
                    call.reject("download failed: " + e.getMessage());
                }
            }
        }).start();
    }

    /* ---------- ليه الربط فشل: آخر سبب محفوظ على الجهاز ---------- */

    private static final String DRIVE_ERROR_PREFS = "drive-errors";
    private static final String DRIVE_ERROR_KEY = "drive_last_error";

    /** بيحفظ آخر سبب فشل في مسار درايف على الجهاز، عشان يبان في الشاشة حتى بعد ما البرنامج يتقفل. */
    private void noteDriveError(String reason) {
        try {
            getContext().getSharedPreferences(DRIVE_ERROR_PREFS, Context.MODE_PRIVATE)
                    .edit().putString(DRIVE_ERROR_KEY, reason == null ? "" : reason).apply();
        } catch (Throwable ignored) {
            // السجل ما بيكسرش الربط نفسه.
        }
        try {
            android.util.Log.w("AlmandoubDrive", reason == null ? "" : reason);
        } catch (Throwable ignored) {
            // مفيش لوجكات في بعض الأجهزة.
        }
    }

    /** آخر سبب فشل، للشاشة. فاضي = مفيش فشل متسجل. */
    @PluginMethod
    public void driveLastError(PluginCall call) {
        JSObject ret = new JSObject();
        try {
            ret.put("error", getContext().getSharedPreferences(DRIVE_ERROR_PREFS, Context.MODE_PRIVATE)
                    .getString(DRIVE_ERROR_KEY, ""));
        } catch (Throwable ignored) {
            ret.put("error", "");
        }
        call.resolve(ret);
    }

    /** A response body as bytes: a backup is gzip, so it must not pass through a String. */
    private static byte[] readBytes(HttpURLConnection c) throws Exception {
        InputStream in = c.getInputStream();
        try {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            return out.toByteArray();
        } finally {
            in.close();
        }
    }

    /** الفولدر اللي فيه النسخ، أو null لو لسه ما اتعملش. السرد ما بيعملش فولدر. */
    private String findFolder(String token) throws Exception {
        String q = URLEncoder.encode("name='" + DRIVE_FOLDER + "' and mimeType='application/vnd.google-apps.folder' and trashed=false", "UTF-8");
        HttpURLConnection list = open("https://www.googleapis.com/drive/v3/files?spaces=drive&fields=files(id)&q=" + q, token, "GET");
        JSONArray files = new JSONObject(readBody(list)).optJSONArray("files");
        if (files != null && files.length() > 0) return files.getJSONObject(0).getString("id");
        return null;
    }

    private static String readBody(HttpURLConnection c) throws Exception {
        InputStream in = c.getInputStream();
        try {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            return new String(out.toByteArray(), "UTF-8");
        } finally {
            in.close();
        }
    }

    private static HttpURLConnection open(String url, String token, String method) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setRequestMethod(method);
        c.setRequestProperty("Authorization", "Bearer " + token);
        c.setConnectTimeout(20000);
        c.setReadTimeout(60000);
        return c;
    }

    /** The folder the backups live in, created the first time. */
    private String ensureFolder(String token) throws Exception {
        String existing = findFolder(token);
        if (existing != null) return existing;

        HttpURLConnection create = open("https://www.googleapis.com/drive/v3/files?fields=id", token, "POST");
        create.setDoOutput(true);
        create.setRequestProperty("Content-Type", "application/json; charset=UTF-8");
        JSONObject meta = new JSONObject();
        meta.put("name", DRIVE_FOLDER);
        meta.put("mimeType", "application/vnd.google-apps.folder");
        OutputStream os = create.getOutputStream();
        try {
            os.write(meta.toString().getBytes("UTF-8"));
        } finally {
            os.close();
        }
        return new JSONObject(readBody(create)).getString("id");
    }

    private String uploadFile(String token, String folderId, String name, String mime, byte[] bytes) throws Exception {
        String boundary = "almandoub" + System.currentTimeMillis();
        HttpURLConnection up = open("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id", token, "POST");
        up.setDoOutput(true);
        up.setRequestProperty("Content-Type", "multipart/related; boundary=" + boundary);
        JSONObject meta = new JSONObject();
        meta.put("name", name);
        meta.put("mimeType", mime);
        meta.put("parents", new JSONArray().put(folderId));
        ByteArrayOutputStream body = new ByteArrayOutputStream();
        body.write(("--" + boundary + "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n").getBytes("UTF-8"));
        body.write(meta.toString().getBytes("UTF-8"));
        body.write(("\r\n--" + boundary + "\r\nContent-Type: " + mime + "\r\n\r\n").getBytes("UTF-8"));
        body.write(bytes);
        body.write(("\r\n--" + boundary + "--\r\n").getBytes("UTF-8"));
        OutputStream os = up.getOutputStream();
        try {
            os.write(body.toByteArray());
        } finally {
            os.close();
        }
        return new JSONObject(readBody(up)).getString("id");
    }

    /** Keeps the folder from growing for ever: the newest DRIVE_KEEP copies stay. */
    private void pruneOld(String token, String folderId) {
        try {
            String q = URLEncoder.encode("'" + folderId + "' in parents and trashed=false", "UTF-8");
            HttpURLConnection list = open(
                    "https://www.googleapis.com/drive/v3/files?fields=files(id,name)&pageSize=200&orderBy=createdTime desc&q=" + q, token, "GET");
            JSONArray files = new JSONObject(readBody(list)).optJSONArray("files");
            if (files == null) return;
            int kept = 0;
            for (int i = 0; i < files.length(); i++) {
                JSONObject f = files.getJSONObject(i);
                if (!f.optString("name", "").startsWith("sales-backup-")) continue;
                kept++;
                if (kept <= DRIVE_KEEP) continue;
                HttpURLConnection del = open("https://www.googleapis.com/drive/v3/files/" + f.getString("id"), token, "DELETE");
                del.getResponseCode();
                del.disconnect();
            }
        } catch (Exception ignored) {
            // Tidying up must never fail a backup.
        }
    }

}
