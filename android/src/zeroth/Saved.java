package zeroth;

import android.app.Activity;
import android.content.ContentValues;
import android.net.Uri;
import android.provider.MediaStore;
import android.webkit.CookieManager;
import android.widget.Toast;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLConnection;

/** Puts a file that the page hands out into the downloads of the phone. */
final class Saved {
  static void fetch(Activity of, String home, String path, String wanted) {
    if (!path.startsWith("/handed/")) return;
    String clean = wanted.replaceAll("[/\\\\:*?\"<>|\\x00-\\x1f]", " ").trim(), name = clean.isEmpty() ? "file" : clean.length() > 100 ? clean.substring(clean.length() - 100) : clean;
    String cookie = CookieManager.getInstance().getCookie(home);
    new Thread(() -> {
      String said;
      try { keep(of, home + path, cookie, name); said = "Saved in Downloads: " + name; } catch (IOException | RuntimeException e) { said = "The file could not be saved."; }
      String text = said;
      of.runOnUiThread(() -> Toast.makeText(of, text, Toast.LENGTH_LONG).show());
    }).start();
  }

  private static void keep(Activity of, String url, String cookie, String name) throws IOException {
    HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
    c.setConnectTimeout(20_000); c.setReadTimeout(60_000); c.setInstanceFollowRedirects(false);
    if (cookie != null) c.setRequestProperty("Cookie", cookie);
    Uri to = null;
    try (InputStream in = c.getInputStream()) {
      if (c.getResponseCode() != 200) throw new IOException("status " + c.getResponseCode());
      String type = URLConnection.guessContentTypeFromName(name);
      ContentValues v = new ContentValues();
      v.put(MediaStore.Downloads.DISPLAY_NAME, name);
      v.put(MediaStore.Downloads.MIME_TYPE, type == null ? "application/octet-stream" : type);
      v.put(MediaStore.Downloads.IS_PENDING, 1);
      to = of.getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
      if (to == null) throw new IOException("no place");
      try (OutputStream out = of.getContentResolver().openOutputStream(to)) { byte[] b = new byte[65536]; for (int n; (n = in.read(b)) > 0;) out.write(b, 0, n); }
      ContentValues done = new ContentValues();
      done.put(MediaStore.Downloads.IS_PENDING, 0);
      of.getContentResolver().update(to, done, null, null);
    } catch (IOException | RuntimeException e) {
      // Nothing half done stays there.
      if (to != null) of.getContentResolver().delete(to, null, null);
      throw e;
    } finally { c.disconnect(); }
  }
}
