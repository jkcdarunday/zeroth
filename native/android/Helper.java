package zeroth;

import android.accessibilityservice.AccessibilityServiceInfo;
import android.app.UiAutomation;
import android.graphics.Bitmap;
import android.graphics.Point;
import android.graphics.Rect;
import android.os.Binder;
import android.os.Bundle;
import android.os.HandlerThread;
import android.os.Looper;
import android.os.Parcel;
import android.os.SystemClock;
import android.util.Base64;
import android.view.InputDevice;
import android.view.KeyCharacterMap;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;
import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.InputStreamReader;
import java.io.PrintStream;
import java.lang.reflect.Proxy;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Runs inside Android for as long as Zeroth is connected: CLASSPATH=… app_process / zeroth.Helper
 * Takes one request per line and answers with one line, both JSON. Everything goes over the one adb connection,
 * so nothing is installed and no port is opened.
 */
public final class Helper {
  private static UiAutomation ui;
  private static long down;

  public static void main(String[] args) throws Exception {
    PrintStream out = new PrintStream(System.out, false, "UTF-8");
    // Whatever else the system prints must not end up between the answers.
    System.setOut(System.err);
    if (Looper.getMainLooper() == null) Looper.prepareMainLooper();
    HandlerThread thread = new HandlerThread("zeroth");
    thread.start();
    Object connection = Class.forName("android.app.UiAutomationConnection").getDeclaredConstructor().newInstance();
    ui = (UiAutomation) UiAutomation.class.getDeclaredConstructor(Looper.class, Class.forName("android.app.IUiAutomationConnection")).newInstance(thread.getLooper(), connection);
    // Screen readers and the like go on working.
    UiAutomation.class.getDeclaredMethod("connect", int.class).invoke(ui, 1);
    AccessibilityServiceInfo info = ui.getServiceInfo();
    info.flags |= AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS | AccessibilityServiceInfo.FLAG_REPORT_VIEW_IDS;
    ui.setServiceInfo(info);
    // Without it the phone is shown as video.
    try { watchTurns(out); } catch (ReflectiveOperationException e) { System.err.println(e.getCause() == null ? e : e.getCause()); }
    out.println("{\"ready\":true}");
    out.flush();
    BufferedReader in = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
    for (String line; (line = in.readLine()) != null; ) {
      JSONObject answer = new JSONObject();
      try {
        JSONObject q = new JSONObject(line);
        answer.put("id", q.optInt("id"));
        act(q, answer);
      } catch (Throwable e) {
        // Calls by name wrap what went wrong.
        while (e instanceof java.lang.reflect.InvocationTargetException && e.getCause() != null) e = e.getCause();
        answer.put("error", String.valueOf(e.getMessage() == null ? e : e.getMessage()));
      }
      synchronized (out) { out.println(answer); out.flush(); }
    }
    System.exit(0);
  }

  /** Says how far Android has turned its screen, now and whenever that changes. */
  private static void watchTurns(PrintStream out) throws ReflectiveOperationException {
    Class<?> watcher = Class.forName("android.view.IRotationWatcher");
    Binder ear = new Binder() {
      @Override protected boolean onTransact(int code, Parcel data, Parcel reply, int flags) throws android.os.RemoteException {
        if (code != FIRST_CALL_TRANSACTION) return super.onTransact(code, data, reply, flags);
        data.enforceInterface("android.view.IRotationWatcher");
        turned(out, data.readInt());
        return true;
      }
    };
    Object told = Proxy.newProxyInstance(watcher.getClassLoader(), new Class<?>[] {watcher}, (self, method, args) -> method.getName().equals("asBinder") ? ear : null);
    Object windows = Class.forName("android.view.IWindowManager$Stub").getMethod("asInterface", android.os.IBinder.class).invoke(null, Class.forName("android.os.ServiceManager").getMethod("getService", String.class).invoke(null, "window"));
    turned(out, (int) Class.forName("android.view.IWindowManager").getMethod("watchRotation", watcher, int.class).invoke(windows, told, 0));
  }
  private static void turned(PrintStream out, int quarters) { synchronized (out) { out.println("{\"turned\":" + quarters + "}"); out.flush(); } }

  private static void act(JSONObject q, JSONObject a) throws Exception {
    String what = q.getString("do");
    float x = (float) q.optDouble("x"), y = (float) q.optDouble("y");
    // The user points at the picture, whose size is known only here, also after the phone was turned.
    if (q.has("sx")) { Point size = size(); x = (float) q.getDouble("sx") * size.x; y = (float) q.getDouble("sy") * size.y; }
    switch (what) {
      case "look": look(a); break;
      case "idle": try { ui.waitForIdle(q.optInt("quiet", 300), q.optInt("most", 3000)); } catch (java.util.concurrent.TimeoutException e) { a.put("busy", true); } break;
      case "still": a.put("still", still(q.optInt("most", 2000))); break;
      case "shot": shot(a, q.optInt("quality", 0), q.optInt("width", 0), q.optInt("height", 0), q.optInt("side", 0)); break;
      case "tap": touch(MotionEvent.ACTION_DOWN, x, y); SystemClock.sleep(q.optInt("ms", 50)); touch(MotionEvent.ACTION_UP, x, y); break;
      case "swipe": swipe(x, y, (float) q.getDouble("x2"), (float) q.getDouble("y2"), q.optInt("ms", 300)); break;
      // One part of a gesture that the user makes themselves.
      case "touch": touch(q.getInt("action"), x, y); break;
      case "scroll": scroll(x, y, (float) q.getDouble("by")); break;
      case "language": language(q.getString("tag")); break;
      case "names": names(a, q.getJSONArray("apps")); break;
      case "key": key(q.getInt("code"), q.optInt("meta")); break;
      case "text": type(q.getString("text"), q.optBoolean("replace"), q.optBoolean("keys"), a); break;
      default: throw new IllegalArgumentException("Unknown: " + what);
    }
  }

  /** Whether the animations of windows come to an end. While one does not, Android holds up every touch for five seconds. */
  private static boolean still(int most) throws Exception {
    java.lang.reflect.Method wait;
    try { wait = UiAutomation.class.getMethod("syncInputTransactions", boolean.class); } catch (NoSuchMethodException e) { return true; }
    // It cannot be told for how long to wait, so it is left waiting.
    // Twice, as one that hangs also seems to be over for a moment now and then.
    Thread asking = new Thread(() -> { try { wait.invoke(ui, true); SystemClock.sleep(300); wait.invoke(ui, true); } catch (ReflectiveOperationException e) { /* Then there is nothing to know. */ } });
    asking.setDaemon(true); asking.start(); asking.join(most);
    return !asking.isAlive();
  }
  private static java.lang.reflect.Method hurried;
  /** Usually Android first waits until all animations are over, for five seconds at most. In the overview of the apps one never is, and a finger does not wait either. */
  private static boolean inject(android.view.InputEvent e, boolean finished) {
    try {
      if (hurried == null) hurried = UiAutomation.class.getMethod("injectInputEvent", android.view.InputEvent.class, boolean.class, boolean.class);
      // Newer versions tell whether it was taken, older ones do not.
      return !Boolean.FALSE.equals(hurried.invoke(ui, e, finished, false));
    } catch (ReflectiveOperationException none) { return ui.injectInputEvent(e, finished); }
  }
  private static void touch(int action, float x, float y) {
    long now = SystemClock.uptimeMillis();
    if (action == MotionEvent.ACTION_DOWN) down = now;
    MotionEvent e = MotionEvent.obtain(down, now, action, x, y, action == MotionEvent.ACTION_UP ? 0f : 1f, 1f, 0, 1f, 1f, 0, 0);
    e.setSource(InputDevice.SOURCE_TOUCHSCREEN);
    boolean taken = inject(e, action != MotionEvent.ACTION_MOVE);
    e.recycle();
    if (!taken && action == MotionEvent.ACTION_DOWN) throw new IllegalStateException("Android did not take the touch.");
  }
  private static void swipe(float x, float y, float x2, float y2, int ms) {
    int steps = Math.max(5, ms / 12);
    touch(MotionEvent.ACTION_DOWN, x, y);
    for (int i = 1; i <= steps; i++) { SystemClock.sleep(ms / steps); touch(MotionEvent.ACTION_MOVE, x + (x2 - x) * i / steps, y + (y2 - y) * i / steps); }
    // Held for a moment, so that a list stops where it was put.
    SystemClock.sleep(120);
    touch(MotionEvent.ACTION_MOVE, x2, y2);
    touch(MotionEvent.ACTION_UP, x2, y2);
  }
  /** As the settings of the phone do it. The shell has to say who it is, which the usual way leaves out here. */
  private static void language(String tag) throws Exception {
    Object am = Class.forName("android.app.ActivityManager").getMethod("getService").invoke(null);
    android.content.res.Configuration c = (android.content.res.Configuration) am.getClass().getMethod("getConfiguration").invoke(am);
    c.setLocales(new android.os.LocaleList(java.util.Locale.forLanguageTag(tag)));
    c.getClass().getField("userSetLocale").setBoolean(c, true);
    try { am.getClass().getMethod("updatePersistentConfigurationWithAttribution", android.content.res.Configuration.class, String.class, String.class).invoke(am, c, "com.android.shell", null); }
    catch (NoSuchMethodException e) { am.getClass().getMethod("updatePersistentConfiguration", android.content.res.Configuration.class).invoke(am, c); }
  }
  /** What people call the apps, in the language of the phone. */
  private static void names(JSONObject a, org.json.JSONArray apps) throws Exception {
    if (android.os.Looper.getMainLooper() == null) android.os.Looper.prepareMainLooper();
    Class<?> thread = Class.forName("android.app.ActivityThread");
    if (system == null) system = (android.content.Context) thread.getMethod("getSystemContext").invoke(thread.getMethod("systemMain").invoke(null));
    android.content.pm.PackageManager pm = system.getPackageManager();
    JSONObject all = new JSONObject();
    for (int i = 0; i < apps.length(); i++) {
      try { all.put(apps.getString(i), pm.getApplicationLabel(pm.getApplicationInfo(apps.getString(i), 0)).toString()); }
      catch (android.content.pm.PackageManager.NameNotFoundException e) { /* gone in the meantime */ }
    }
    a.put("names", all);
  }
  private static android.content.Context system;
  private static Point size() throws ReflectiveOperationException {
    // Not from the windows: while a dialog is open, Android names only that one.
    Class<?> displays = Class.forName("android.hardware.display.DisplayManagerGlobal");
    Object screen = displays.getMethod("getDisplayInfo", int.class).invoke(displays.getMethod("getInstance").invoke(null), 0);
    return new Point(screen.getClass().getField("logicalWidth").getInt(screen), screen.getClass().getField("logicalHeight").getInt(screen));
  }
  private static void scroll(float x, float y, float by) {
    MotionEvent.PointerProperties[] p = {new MotionEvent.PointerProperties()};
    MotionEvent.PointerCoords[] c = {new MotionEvent.PointerCoords()};
    p[0].toolType = MotionEvent.TOOL_TYPE_MOUSE;
    c[0].x = x; c[0].y = y;
    c[0].setAxisValue(MotionEvent.AXIS_VSCROLL, by);
    long now = SystemClock.uptimeMillis();
    MotionEvent e = MotionEvent.obtain(now, now, MotionEvent.ACTION_SCROLL, 1, p, c, 0, 0, 1f, 1f, 0, 0, InputDevice.SOURCE_MOUSE, 0);
    inject(e, false);
    e.recycle();
  }
  private static void key(int code, int meta) {
    long now = SystemClock.uptimeMillis();
    for (int action : new int[] {KeyEvent.ACTION_DOWN, KeyEvent.ACTION_UP}) inject(new KeyEvent(now, SystemClock.uptimeMillis(), action, code, 0, meta, KeyCharacterMap.VIRTUAL_KEYBOARD, 0, 0, InputDevice.SOURCE_KEYBOARD), true);
  }

  /** Whether a field takes text as a whole. Codes spread over several boxes and text with formatting do not survive that. */
  private static boolean fits(AccessibilityNodeInfo at, String text) {
    if (at == null || !at.isEditable() || at.isPassword() || !text.codePoints().anyMatch(Character::isLetter)) return false;
    CharSequence had = at.isShowingHintText() ? "" : at.getText();
    int most = at.getMaxTextLength(), old = written(at).length();
    if (most > 0 && old + text.length() > most) return false;
    // Only at the end: what comes after the cursor may be a label rather than text.
    if (old > 0 && (at.getTextSelectionStart() != old || at.getTextSelectionEnd() != old)) return false;
    return !(had instanceof android.text.Spanned) || ((android.text.Spanned) had).getSpans(0, had.length(), Object.class).length == 0;
  }
  /** What is in a field. Some name their label behind it, as if it were text; the cursor cannot go there, which tells the two apart. */
  private static String written(AccessibilityNodeInfo at) {
    if (at.isShowingHintText() || at.isPassword() || at.getText() == null) return "";
    String all = at.getText().toString();
    int from = at.getTextSelectionStart(), to = at.getTextSelectionEnd();
    if (from < 0 || to < from || to >= all.length() || all.indexOf(", ", to) < 0) return all;
    // A field that lets nobody move the cursor also says no, and so does one whose cursor is there already.
    if (to == 0 || !select(at, to - 1, to - 1)) return all;
    int end = all.length();
    while (end >= to && !select(at, end, end)) end = all.lastIndexOf(", ", end - 1);
    select(at, from, to);
    return end < to ? all : all.substring(0, end);
  }
  private static boolean select(AccessibilityNodeInfo at, int from, int to) {
    Bundle b = new Bundle();
    b.putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_START_INT, from); b.putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_END_INT, to);
    return at.performAction(AccessibilityNodeInfo.ACTION_SET_SELECTION, b);
  }
  private static void type(String text, boolean replace, boolean keys, JSONObject a) throws Exception {
    AccessibilityNodeInfo at = null;
    for (AccessibilityNodeInfo root : roots()) if (at == null) at = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT);
    KeyEvent[] events = KeyCharacterMap.load(KeyCharacterMap.VIRTUAL_KEYBOARD).getEvents(text.toCharArray());
    if (!replace && events != null && (keys || !fits(at, text))) { for (KeyEvent e : events) inject(e, true); a.put("how", "keys"); return; }
    // Set as a whole: keys go through the keyboard app, which corrects words, and other scripts have none.
    if (at == null || !at.isEditable()) throw new IllegalStateException("No text field is active. Tap one first.");
    int from = at.getTextSelectionStart(), to = at.getTextSelectionEnd();
    String old = written(at);
    if (from < 0 || to < from || to > old.length()) from = to = old.length();
    Bundle b = new Bundle();
    b.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, replace ? text : old.substring(0, from) + text + old.substring(to));
    if (!at.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, b)) throw new IllegalStateException("The field did not take the text.");
    if (!replace && to < old.length()) select(at, from + text.length(), from + text.length());
    a.put("how", "field");
  }

  private static void shot(JSONObject a, int quality, int width, int height, int side) throws Exception {
    Bitmap picture = ui.takeScreenshot();
    if (picture == null) throw new IllegalStateException("Android gave no picture.");
    if (width > 0) {
      // What the screen gives lies in the graphics memory and cannot be drawn from there.
      Bitmap small = Bitmap.createScaledBitmap(picture.copy(Bitmap.Config.ARGB_8888, false), width, height, true);
      picture = small;
      if (side > 0) {
        picture = Bitmap.createBitmap(side, side, Bitmap.Config.ARGB_8888);
        android.graphics.Canvas c = new android.graphics.Canvas(picture);
        c.drawColor(0xff808080);
        c.drawBitmap(small, 0, 0, null);
      }
    }
    ByteArrayOutputStream bytes = new ByteArrayOutputStream();
    picture.compress(quality > 0 ? Bitmap.CompressFormat.JPEG : Bitmap.CompressFormat.PNG, quality > 0 ? quality : 100, bytes);
    a.put("width", picture.getWidth()).put("height", picture.getHeight()).put("base64", Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP));
  }

  /** Windows from the front to the back, without the keyboard on the screen. */
  private static List<AccessibilityNodeInfo> roots() {
    List<AccessibilityNodeInfo> all = new ArrayList<>();
    for (AccessibilityWindowInfo w : ui.getWindows()) {
      if (w.getType() == AccessibilityWindowInfo.TYPE_INPUT_METHOD) continue;
      AccessibilityNodeInfo root = w.getRoot();
      if (root != null) all.add(root);
    }
    if (all.isEmpty() && ui.getRootInActiveWindow() != null) all.add(ui.getRootInActiveWindow());
    return all;
  }
  private static void look(JSONObject a) throws Exception {
    Point size = size();
    a.put("size", new JSONArray().put(size.x).put(size.y));
    JSONArray windows = new JSONArray();
    for (AccessibilityWindowInfo w : ui.getWindows()) {
      AccessibilityNodeInfo root = w.getRoot();
      Rect r = new Rect();
      w.getBoundsInScreen(r);
      JSONObject o = new JSONObject().put("type", w.getType()).put("active", w.isActive()).put("b", box(r));
      if (w.getTitle() != null) o.put("title", w.getTitle().toString());
      if (root != null) { o.put("app", String.valueOf(root.getPackageName())); if (w.getType() != AccessibilityWindowInfo.TYPE_INPUT_METHOD) o.put("root", node(root, 0)); }
      windows.put(o);
    }
    a.put("windows", windows);
  }
  private static JSONArray box(Rect r) { return new JSONArray().put(r.left).put(r.top).put(r.right).put(r.bottom); }

  private static JSONObject node(AccessibilityNodeInfo n, int depth) throws Exception {
    JSONObject o = new JSONObject();
    Rect r = new Rect();
    n.getBoundsInScreen(r);
    o.put("b", box(r));
    String kind = String.valueOf(n.getClassName());
    o.put("c", kind.substring(kind.lastIndexOf('.') + 1));
    if (n.isPassword()) o.put("secret", true);
    else if (n.getText() != null && n.getText().length() > 0) o.put(n.isShowingHintText() ? "hint" : "t", cut(n.getText()));
    if (n.getHintText() != null && n.getHintText().length() > 0) o.put("hint", cut(n.getHintText()));
    if (n.getContentDescription() != null && n.getContentDescription().length() > 0) o.put("d", cut(n.getContentDescription()));
    if (n.getViewIdResourceName() != null) o.put("id", n.getViewIdResourceName().replaceFirst("^.*/", ""));
    StringBuilder f = new StringBuilder();
    if (n.isClickable()) f.append('c');
    if (n.isLongClickable()) f.append('l');
    if (n.isEditable()) f.append('e');
    if (n.isScrollable()) f.append('s');
    if (n.isCheckable()) f.append(n.isChecked() ? 'X' : 'x');
    if (n.isSelected()) f.append('a');
    if (n.isFocused()) f.append('f');
    if (!n.isEnabled()) f.append('d');
    if (f.length() > 0) o.put("f", f.toString());
    if (depth < 60) {
      JSONArray inside = new JSONArray();
      for (int i = 0; i < n.getChildCount(); i++) { AccessibilityNodeInfo k = n.getChild(i); if (k != null && k.isVisibleToUser()) inside.put(node(k, depth + 1)); }
      if (inside.length() > 0) o.put("k", inside);
    }
    return o;
  }
  private static String cut(CharSequence s) { return s.length() > 2000 ? s.subSequence(0, 2000) + "…" : s.toString(); }
}
