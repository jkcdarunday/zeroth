package zeroth;

import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONObject;
import to.holepunch.bare.kit.IPC;
import to.holepunch.bare.kit.Worklet;

/** Shows the interface of Zeroth on the user's computer, which a small relay in Bare fetches over HyperDHT. */
public class Main extends Activity {
  private static final Pattern LINK = Pattern.compile("\\s*zeroth://pair/([0-9a-f]{64})#([\\w-]{10,100})\\s*");
  private static final int PORT = 47811, PICK = 1;
  private final Handler ui = new Handler(Looper.getMainLooper());
  private SharedPreferences kept;
  private Worklet worklet;
  private IPC ipc;
  private String rest = "", home, code;
  private boolean ready, failed;
  private WebView web;
  private TextView said;
  private LinearLayout first;
  private EditText link;
  private ValueCallback<Uri[]> picking;

  @Override protected void onCreate(Bundle state) {
    super.onCreate(state);
    kept = getSharedPreferences("computer", MODE_PRIVATE);
    FrameLayout all = new FrameLayout(this);
    all.setFitsSystemWindows(true);
    web = new WebView(this);
    web.setBackgroundColor(0xff141414);
    web.getSettings().setJavaScriptEnabled(true);
    web.getSettings().setDomStorageEnabled(true);
    web.getSettings().setAllowFileAccess(false);
    web.setWebViewClient(new WebViewClient() {
      @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
        if (home != null && r.getUrl().toString().startsWith(home + "/")) return false;
        String scheme = String.valueOf(r.getUrl().getScheme());
        if (scheme.equals("http") || scheme.equals("https") || scheme.equals("mailto")) try { startActivity(new Intent(Intent.ACTION_VIEW, r.getUrl())); } catch (RuntimeException e) { say("No app opens this link."); }
        return true;
      }
      @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
        if (!r.isForMainFrame()) return;
        failed = true;
        web.setVisibility(View.GONE);
        say("Your computer cannot be reached. Is it on, with Zeroth open? Trying again…");
        ui.postDelayed(Main.this::open, 4000);
      }
      @Override public void onPageCommitVisible(WebView v, String url) { if (url.startsWith("http") && !failed) { code = null; web.setVisibility(View.VISIBLE); first.setVisibility(View.GONE); } }
    });
    web.setWebChromeClient(new WebChromeClient() {
      @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> done, FileChooserParams p) {
        if (picking != null) picking.onReceiveValue(null);
        picking = done;
        try { startActivityForResult(p.createIntent(), PICK); } catch (RuntimeException e) { picking = null; return false; }
        return true;
      }
    });
    web.setVisibility(View.GONE);
    all.addView(web);
    all.addView(first = firstPage(), new FrameLayout.LayoutParams(-1, -2, Gravity.CENTER));
    setContentView(all);
    startRelay();
    if (!take(getIntent()) && computer() == null) say("In Zeroth on your computer, open Settings, Connections, switch on Remote control and “Reachable from anywhere”, and choose “Pair a device”.");
  }

  private LinearLayout firstPage() {
    LinearLayout box = new LinearLayout(this);
    int pad = (int) (24 * getResources().getDisplayMetrics().density);
    box.setOrientation(LinearLayout.VERTICAL);
    box.setPadding(pad, pad, pad, pad);
    said = new TextView(this);
    said.setTextSize(16);
    said.setPadding(0, 0, 0, pad);
    link = new EditText(this);
    link.setHint("zeroth://pair/…");
    link.setSingleLine(true);
    Button pair = new Button(this);
    pair.setText("Pair");
    pair.setOnClickListener((v) -> { if (!pair(link.getText().toString())) say("That is not a pairing link for the app."); });
    box.addView(said); box.addView(link); box.addView(pair);
    return box;
  }

  private void say(String text) { first.setVisibility(View.VISIBLE); said.setText(text); }
  private String computer() { return kept.getString("computer", null); }

  private boolean take(Intent i) { return i != null && Intent.ACTION_VIEW.equals(i.getAction()) && pair(String.valueOf(i.getDataString())); }
  @Override protected void onNewIntent(Intent i) { super.onNewIntent(i); take(i); }

  /** The code in the link works once; what stays is the key of the computer. The page asks before it uses the code. */
  private boolean pair(String text) {
    Matcher m = LINK.matcher(text);
    if (!m.matches()) return false;
    kept.edit().putString("computer", m.group(1)).apply();
    code = m.group(2); home = null;
    say("Looking for your computer…");
    connect();
    return true;
  }

  private void startRelay() {
    worklet = new Worklet(null);
    try { worklet.start("/app.bundle", getAssets().open("app.bundle"), null); } catch (java.io.IOException e) { throw new RuntimeException(e); }
    ipc = new IPC(worklet);
    listen();
  }
  private void listen() {
    ipc.read((data, e) -> {
      if (e != null || data == null) return;
      rest += StandardCharsets.UTF_8.decode(data).toString();
      ui.post(() -> {
        for (int at; (at = rest.indexOf('\n')) >= 0; rest = rest.substring(at + 1)) hear(rest.substring(0, at));
        listen();
      });
    });
  }
  private void hear(String line) {
    android.util.Log.i("zeroth", line);
    try {
      JSONObject o = new JSONObject(line);
      if (o.has("ready")) { ready = true; connect(); }
      if (o.has("port")) { home = "http://127.0.0.1:" + o.getInt("port"); open(); }
    } catch (org.json.JSONException e) { throw new RuntimeException(e); }
  }
  /** This phone's own key, by which the computer knows it. */
  private String seed() {
    String s = kept.getString("seed", null);
    if (s != null) return s;
    byte[] b = new byte[32];
    new SecureRandom().nextBytes(b);
    StringBuilder t = new StringBuilder();
    for (byte x : b) t.append(String.format("%02x", x));
    kept.edit().putString("seed", t.toString()).apply();
    return t.toString();
  }
  private void connect() {
    // Bare takes a moment to start, and a link can come before or after that.
    if (!ready || computer() == null) return;
    say("Looking for your computer…");
    String line = "{\"computer\":\"" + computer() + "\",\"seed\":\"" + seed() + "\",\"port\":" + PORT + "}\n";
    ipc.write(ByteBuffer.wrap(line.getBytes(StandardCharsets.UTF_8)), (e) -> {});
  }
  private void open() {
    if (home == null) return;
    failed = false;
    // The code is kept until the page is there, for another try.
    web.loadUrl(home + "/" + (code == null ? "" : "#" + code));
  }

  @Override protected void onActivityResult(int what, int result, Intent data) {
    if (what != PICK || picking == null) return;
    picking.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result, data));
    picking = null;
  }
  @Override public void onBackPressed() { if (web.canGoBack()) web.goBack(); else super.onBackPressed(); }
  @Override protected void onStop() { super.onStop(); worklet.suspend(); }
  @Override protected void onStart() { super.onStart(); if (worklet != null) worklet.resume(); }
  @Override protected void onDestroy() { super.onDestroy(); web.destroy(); ipc.close(); worklet.terminate(); }
}
