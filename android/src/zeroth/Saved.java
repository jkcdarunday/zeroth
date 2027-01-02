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
    String type = URLConnection.guessContentTypeFromName(name);
    ContentValues v = new ContentValues();
    v.put(MediaStore.Downloads.DISPLAY_NAME, name);
    v.put(MediaStore.Downloads.MIME_TYPE, type == null ? "application/octet-stream" : type);
    v.put(MediaStore.Downloads.IS_PENDING, 1);
    Uri to = of.getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
    if (to == null) throw new IOException("no place");
    try {
      try (OutputStream out = of.getContentResolver().openOutputStream(to)) {
        long had = 0;
        // Goes on where a broken connection left off.
        for (int failed = 0; ; ) {
          long now = had;
          HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
          try {
            c.setConnectTimeout(60_000); c.setReadTimeout(60_000); c.setInstanceFollowRedirects(false);
            c.setRequestProperty("Accept-Encoding", "identity");
            if (cookie != null) c.setRequestProperty("Cookie", cookie);
            if (had > 0) c.setRequestProperty("Range", "bytes=" + had + "-");
            int said = c.getResponseCode();
            if (said != (had > 0 ? 206 : 200)) throw new Gone("status " + said);
            long all = had + c.getContentLengthLong();
            try (InputStream in = c.getInputStream()) { byte[] b = new byte[65536]; for (int n; (n = in.read(b)) > 0; had += n) try { out.write(b, 0, n); } catch (IOException e) { throw new Gone("no room"); } }
            if (had >= all) break;
          } catch (Gone e) { throw e; } catch (IOException e) { /* Tried again below. */ } finally { c.disconnect(); }
          failed = had > now ? 0 : failed + 1;
          if (failed > 6) throw new IOException("no connection");
          try { Thread.sleep(Math.min(1000L << failed, 15_000)); } catch (InterruptedException e) { throw new IOException(e); }
        }
      }
      ContentValues done = new ContentValues();
      done.put(MediaStore.Downloads.IS_PENDING, 0);
      of.getContentResolver().update(to, done, null, null);
    } catch (IOException | RuntimeException e) {
      // Nothing half done stays there.
      of.getContentResolver().delete(to, null, null);
      throw e;
    }
  }
  /** Trying again would not help. */
  private static final class Gone extends IOException { Gone(String why) { super(why); } }
}
