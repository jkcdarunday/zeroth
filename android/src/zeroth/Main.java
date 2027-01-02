package zeroth;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.content.res.ColorStateList;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.provider.MediaStore;
import android.provider.Settings;
import android.view.Gravity;
import android.view.View;
import android.webkit.CookieManager;
import android.webkit.JsPromptResult;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import org.json.JSONException;
import org.json.JSONObject;

/** Shows the interface of Zeroth on one of the user's computers. */
public class Main extends Activity implements Link.Heard {
  private static final int PICK = 1, SCAN = 2, NOTIFY = 3, PHOTO = 4;
  private final Handler ui = new Handler(Looper.getMainLooper());
  private Link link;
  /** What the web view shows, or tries to. */
  private Link.Computer at;
  private String code, thread;
  /** The link of a computer that the user is being asked about. */
  private String asking;
  private boolean failed, front;
  private WebView web;
  private LinearLayout first, buttons;
  private TextView title, said;
  private ProgressBar busy;
  private ValueCallback<Uri[]> picking;

  @Override protected void onCreate(Bundle state) {
    super.onCreate(state);
    link = Link.of(this);
    FrameLayout all = new FrameLayout(this);
    all.setFitsSystemWindows(true);
    web = new WebView(this);
    web.setBackgroundColor(0xff181818);
    web.setOverScrollMode(View.OVER_SCROLL_NEVER);
    web.getSettings().setJavaScriptEnabled(true);
    web.getSettings().setDomStorageEnabled(true);
    web.getSettings().setAllowFileAccess(false);
    web.getSettings().setTextZoom((int) (100 * getResources().getConfiguration().fontScale));
    web.getSettings().setUserAgentString(web.getSettings().getUserAgentString() + " ZerothApp/3");
    web.setWebViewClient(new WebViewClient() {
      /** Without this, Android ends the whole app with it, and the notifications too. */
      @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) { ui.post(Main.this::recreate); return true; }
      @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
        if (at != null && r.getUrl().toString().startsWith(at.home() + "/")) return false;
        // Frames inside the page stay there; only the page itself leads elsewhere.
        if (!r.isForMainFrame()) return false;
        String scheme = String.valueOf(r.getUrl().getScheme());
        if (scheme.equals("http") || scheme.equals("https") || scheme.equals("mailto")) try { startActivity(new Intent(Intent.ACTION_VIEW, r.getUrl())); } catch (ActivityNotFoundException e) { /* No app for it. */ }
        return true;
      }
      @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
        if (!r.isForMainFrame() || at == null) return;
        failed = true;
        tell(at.name, "Your computer does not answer. Is it on, with Zeroth open?\nTrying again…", true);
        offer("Your computers", false, Main.this::computers);
        ui.removeCallbacks(again);
        ui.postDelayed(again, 4000);
      }
      @Override public void onPageCommitVisible(WebView v, String url) {
        if (failed || !url.startsWith("http")) return;
        code = null;
        web.setVisibility(View.VISIBLE);
        first.setVisibility(View.GONE);
        seen();
      }
      @Override public void onPageFinished(WebView v, String url) { if (!failed && url.startsWith("http")) { CookieManager.getInstance().flush(); show(); } }
    });
    web.setWebChromeClient(new WebChromeClient() {
      @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> done, FileChooserParams p) {
        if (picking != null) picking.onReceiveValue(null);
        picking = done;
        if (p.isCaptureEnabled()) { photo(); return true; }
        try { startActivityForResult(p.createIntent(), PICK); } catch (ActivityNotFoundException e) { picking = null; return false; }
        return true;
      }
      /** How the page asks this app for something, see phoneApp.ts. Pages shown inside that page have other addresses. */
      @Override public boolean onJsPrompt(WebView v, String url, String what, String data, JsPromptResult answer) {
        if (!"zeroth-app".equals(what)) return false;
        if (at == null || !url.startsWith(at.home() + "/") || url.startsWith(at.home() + "/handed/")) { answer.cancel(); return true; }
        try { answer.confirm(asked(new JSONObject(data)).toString()); } catch (JSONException e) { answer.cancel(); }
        return true;
      }
    });
    web.setVisibility(View.GONE);
    all.addView(web);
    all.addView(first = firstPage(), new FrameLayout.LayoutParams(-1, -1));
    setContentView(all);
    // Android starts this again with the same link or notification, which were taken already.
    if (state == null && (getIntent().getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) == 0) take(getIntent());
    setIntent(new Intent());
    // What was under way goes on.
    if (state != null) { code = state.getString("code"); thread = state.getString("thread"); if (state.getString("asking") != null) ask(state.getString("asking")); }
    begin();
    link.hear(this);
    if (link.notifies()) Watch.follow(this, true);
  }

  /** Goes to the computer used last, or says how to add one. */
  private void begin() {
    ui.removeCallbacks(again);
    web.setVisibility(View.GONE);
    web.loadUrl("about:blank");
    at = link.current();
    if (at == null) {
      tell("Zeroth", "Your threads from wherever you are. In Zeroth on your computer, open Settings, Connections, switch on “Reachable from anywhere” and choose “Pair a device”.", false);
      offer("Scan the code", true, this::scan);
      offer("Paste the link", false, this::paste);
    } else {
      tell(at.name, "Connecting…", true);
      offer("Your computers", false, this::computers);
    }
  }
  @Override public void open(Link.Computer c) { if (c == at) load(); }
  @Override public void shut(Link.Computer c) { if (c == at) { tell(at.name, "Another app on this phone has taken the place that Zeroth needs.\nTrying again…", true); offer("Your computers", false, this::computers); } }
  private final Runnable again = this::load;
  private void load() {
    if (at == null) return;
    failed = false;
    // The code is kept until the page is there, for another try.
    web.loadUrl(at.home() + "/" + (code == null ? "" : "#" + code));
  }
  private void go() { begin(); link.hear(this); }

  private boolean take(Intent i) {
    if (i == null) return false;
    if (Intent.ACTION_VIEW.equals(i.getAction())) {
      // Any page or app can open such a link, so a computer that is new is asked about.
      String text = String.valueOf(i.getDataString());
      if (link.stranger(text) == null) { String c = link.pair(text); if (c == null) return false; code = c; return true; }
      ask(text);
      return false;
    }
    String key = i.getStringExtra("computer");
    if (key == null) return false;
    for (Link.Computer c : link.computers) if (c.key.equals(key)) { thread = i.getStringExtra("thread"); boolean other = c != at; link.choose(c); return other; }
    return false;
  }
  private void ask(String text) {
    asking = text;
    new AlertDialog.Builder(this).setTitle("Add " + link.stranger(text) + "?").setMessage("Only add a computer of your own, whose link you have just opened. What you write here goes to it.").setPositiveButton("Add", (d, n) -> pair(text)).setNegativeButton("Cancel", null).setOnDismissListener((d) -> { if (text.equals(asking)) asking = null; }).show();
  }
  @Override protected void onSaveInstanceState(Bundle state) { super.onSaveInstanceState(state); state.putString("code", code); state.putString("thread", thread); state.putString("asking", asking); }
  @Override protected void onNewIntent(Intent i) { super.onNewIntent(i); if (take(i)) go(); else show(); }
  private void pair(String text) {
    if (link.stranger(text) != null && link.full()) { new AlertDialog.Builder(this).setMessage("This phone knows " + Link.MOST + " computers, which is the most it can. Remove one first.").setPositiveButton("OK", null).show(); return; }
    code = link.pair(text); if (code == null) new AlertDialog.Builder(this).setMessage("That is not a pairing link of Zeroth.").setPositiveButton("OK", null).show(); else go();
  }
  /** Opens the thread of a notification, as soon as the page can. */
  private void show() {
    if (thread == null) return;
    String id = JSONObject.quote(thread);
    web.evaluateJavascript("(() => { let n = 0; const go = () => window.zerothApp ? window.zerothApp.open(" + id + ") : n++ < 50 && setTimeout(go, 200); go() })()", null);
    thread = null;
  }

  private JSONObject asked(JSONObject o) throws JSONException {
    switch (o.optString("do")) {
      case "computers": ui.post(this::computers); break;
      case "save": Saved.fetch(this, at.home(), o.optString("path"), o.optString("name")); break;
      case "notify": if (o.optBoolean("on")) notifying(); else { link.notifies(false); Watch.follow(this, false); } break;
      case "colour": {
        boolean light = o.optBoolean("light");
        try {
          int c = Color.parseColor(o.optString("bar"));
          getWindow().setStatusBarColor(c); getWindow().setNavigationBarColor(c); getWindow().getDecorView().setBackgroundColor(c); web.setBackgroundColor(c);
          getWindow().getDecorView().setSystemUiVisibility(light ? View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR : 0);
        } catch (IllegalArgumentException e) { /* A colour that only the page understands. */ }
        break;
      }
    }
    return new JSONObject().put("name", at.name).put("notify", link.notifies());
  }
  private void notifying() {
    link.notifies(true);
    if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) { requestPermissions(new String[] {Manifest.permission.POST_NOTIFICATIONS}, NOTIFY); return; }
    Watch.follow(this, true);
    // Otherwise the phone cuts the connection when it has lain still for a while.
    if (!getSystemService(PowerManager.class).isIgnoringBatteryOptimizations(getPackageName())) try { startActivity(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + getPackageName()))); } catch (ActivityNotFoundException e) { /* Then it works as well as it can. */ }
  }
  @Override public void onRequestPermissionsResult(int what, String[] names, int[] results) {
    if (what == PHOTO) {
      if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) { photo(); return; }
      picked(null);
      new AlertDialog.Builder(this).setMessage("Android does not let Zeroth use the camera. That can be changed in the settings of the app.").setPositiveButton("Settings", (d, n) -> startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName())))).setNegativeButton("Close", null).show();
      return;
    }
    if (what != NOTIFY) return;
    if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) { notifying(); return; }
    link.notifies(false);
    new AlertDialog.Builder(this).setMessage("Android does not let Zeroth show notifications. That can be changed in the settings of the app.").setPositiveButton("Settings", (d, n) -> startActivity(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName()))).setNegativeButton("Close", null).setOnDismissListener((d) -> web.reload()).show();
  }

  /** Has the camera app take a picture for a message. */
  private void photo() {
    // Android wants this from apps that use the camera themselves, as the scanner does.
    if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) { requestPermissions(new String[] {Manifest.permission.CAMERA}, PHOTO); return; }
    Photo.file(this).delete();
    Intent i = new Intent(MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT, Photo.PLACE).addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
    i.setClipData(ClipData.newRawUri(null, Photo.PLACE));
    try { startActivityForResult(i, PHOTO); } catch (ActivityNotFoundException e) { picked(null); new AlertDialog.Builder(this).setMessage("There is no camera app on this device.").setPositiveButton("OK", null).show(); }
  }
  /** Answers the page, which waits for files. */
  private void picked(Uri[] files) { if (picking != null) picking.onReceiveValue(files); picking = null; }

  private void computers() {
    int n = link.computers.size();
    String[] names = new String[n];
    for (int i = 0; i < n; i++) names[i] = link.computers.get(i).name;
    AlertDialog d = new AlertDialog.Builder(this).setTitle("Your computers").setSingleChoiceItems(names, link.computers.indexOf(at), (w, i) -> {
      w.dismiss();
      if (link.computers.get(i) != at) { link.choose(link.computers.get(i)); code = null; go(); }
    }).setPositiveButton("Add another", (w, i) -> new AlertDialog.Builder(this).setTitle("Add a computer").setItems(new String[] {"Scan the code", "Paste the link"}, (x, k) -> { if (k == 0) scan(); else paste(); }).show()).create();
    if (at != null) d.setButton(AlertDialog.BUTTON_NEUTRAL, "Remove this one", (w, i) -> remove(at));
    d.show();
  }
  private void remove(Link.Computer c) {
    new AlertDialog.Builder(this).setMessage("Remove " + c.name + " from this phone? To use it here again, pair it again. In Zeroth on the computer, this phone can be removed under Settings, Connections.")
      .setPositiveButton("Remove", (d, i) -> { CookieManager.getInstance().setCookie(c.home(), "zeroth=; Max-Age=0; Path=/"); link.forget(c); code = null; go(); }).setNegativeButton("Keep", null).show();
  }
  private void scan() { startActivityForResult(new Intent(this, Scan.class), SCAN); }
  private void paste() {
    EditText field = new EditText(this);
    field.setHint("zeroth://pair/…");
    field.setSingleLine(true);
    FrameLayout box = new FrameLayout(this);
    box.setPadding(dp(22), dp(8), dp(22), 0);
    box.addView(field);
    new AlertDialog.Builder(this).setTitle("Pairing link").setView(box).setPositiveButton("Pair", (d, i) -> pair(field.getText().toString())).setNegativeButton("Cancel", null).show();
  }

  private int dp(float n) { return (int) (n * getResources().getDisplayMetrics().density); }
  private LinearLayout firstPage() {
    LinearLayout box = new LinearLayout(this);
    box.setOrientation(LinearLayout.VERTICAL);
    box.setGravity(Gravity.CENTER_HORIZONTAL);
    box.setPadding(dp(28), 0, dp(28), dp(28));
    box.setBackgroundColor(0xff181818);
    box.addView(new View(this), new LinearLayout.LayoutParams(1, 0, 2));
    ImageView mark = new ImageView(this);
    mark.setImageResource(R.mipmap.logo);
    box.addView(mark, new LinearLayout.LayoutParams(dp(88), dp(88)));
    title = new TextView(this);
    title.setGravity(Gravity.CENTER); title.setTextSize(26); title.setTextColor(0xfff3f3f3); title.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL)); title.setPadding(0, dp(20), 0, dp(10));
    box.addView(title);
    said = new TextView(this);
    said.setTextSize(16); said.setTextColor(0xffa8a8a8); said.setGravity(Gravity.CENTER); said.setLineSpacing(0, 1.25f);
    box.addView(said);
    busy = new ProgressBar(this);
    busy.setIndeterminateTintList(ColorStateList.valueOf(0xff3b8eea));
    LinearLayout.LayoutParams small = new LinearLayout.LayoutParams(dp(30), dp(30));
    small.topMargin = dp(24);
    box.addView(busy, small);
    box.addView(new View(this), new LinearLayout.LayoutParams(1, 0, 3));
    buttons = new LinearLayout(this);
    buttons.setOrientation(LinearLayout.VERTICAL);
    box.addView(buttons, new LinearLayout.LayoutParams(-1, -2));
    return box;
  }
  private void tell(String name, String text, boolean working) {
    web.setVisibility(View.GONE);
    first.setVisibility(View.VISIBLE);
    title.setText(name); said.setText(text);
    busy.setVisibility(working ? View.VISIBLE : View.GONE);
    buttons.removeAllViews();
    seen();
  }
  private void offer(String name, boolean main, Runnable what) {
    Button b = new Button(this);
    GradientDrawable shape = new GradientDrawable();
    shape.setCornerRadius(dp(27)); shape.setColor(main ? 0xfff3f3f3 : 0xff2a2a2a);
    b.setBackground(new RippleDrawable(ColorStateList.valueOf(0x40808080), shape, null));
    b.setStateListAnimator(null);
    b.setText(name); b.setAllCaps(false); b.setTextSize(16); b.setTextColor(main ? 0xff181818 : 0xfff3f3f3);
    b.setOnClickListener((v) -> what.run());
    LinearLayout.LayoutParams size = new LinearLayout.LayoutParams(Math.min(dp(420), getResources().getDisplayMetrics().widthPixels - dp(56)), dp(54));
    size.gravity = Gravity.CENTER_HORIZONTAL;
    size.topMargin = dp(10);
    buttons.addView(b, size);
  }

  @Override protected void onActivityResult(int what, int result, Intent data) {
    if (what == SCAN && result == RESULT_OK) pair(data.getStringExtra("link"));
    if (what == SCAN && result == RESULT_FIRST_USER) new AlertDialog.Builder(this).setMessage("The camera cannot be used right now. Copy the link from Zeroth on your computer and paste it instead.").setPositiveButton("Paste the link", (d, i) -> paste()).setNegativeButton("Close", null).show();
    if (what == PHOTO) {
      picked(result == RESULT_OK && Photo.file(this).length() > 0 ? new Uri[] {Photo.PLACE} : null);
      // The page has read it by then.
      ui.postDelayed(() -> Photo.file(this).delete(), 60_000);
    }
    if (what == PICK) picked(WebChromeClient.FileChooserParams.parseResult(result, data));
  }
  @Override public void onBackPressed() {
    if (web.getVisibility() != View.VISIBLE) { super.onBackPressed(); return; }
    web.evaluateJavascript("!!window.zerothApp && window.zerothApp.back()", (r) -> { if (!"true".equals(r)) moveTaskToBack(true); });
  }
  @Override protected void onStart() { super.onStart(); link.use(this); }
  @Override protected void onStop() { super.onStop(); link.leave(this); }
  // The word that it is hidden can come seconds late, the one that it lost the front does not.
  @Override protected void onResume() { super.onResume(); front = true; seen(); }
  @Override protected void onPause() { super.onPause(); front = false; seen(); }
  private void seen() { Watch.seen = front && at != null && web.getVisibility() == View.VISIBLE ? at.key : null; }
  @Override protected void onDestroy() { super.onDestroy(); ui.removeCallbacks(again); link.unhear(this); web.destroy(); }
}
