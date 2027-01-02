package zeroth;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.ConnectivityManager;
import android.net.Network;
import android.os.Handler;
import android.os.Looper;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import to.holepunch.bare.kit.IPC;
import to.holepunch.bare.kit.Worklet;

/** The computers this phone is paired with, and the relay in Bare that reaches them. There is one for the whole app, used by its window and its notifications. */
final class Link {
  /** As many as network.xml has addresses for. */
  static final int PORT = 47811, MOST = 16;
  private static final Pattern PAIR = Pattern.compile("\\s*zeroth://pair/([0-9a-f]{64})(?:\\?name=([^#\\s]*))?#([\\w-]{10,100})\\s*");

  static final class Computer {
    final String key;
    final int number;
    String name;
    Computer(String key, int number, String name) { this.key = key; this.number = number; this.name = name; }
    /** An address of its own on this phone keeps its cookies apart from those of the others. */
    String host() { return "127.0.0." + number; }
    String home() { return "http://" + host() + ":" + PORT; }
  }
  interface Heard { /** The way to this computer is open on this phone, which does not mean that it answers. */ void open(Computer c); /** Another app has the place where it would be. It is tried again. */ default void shut(Computer c) {} }

  private static Link one;
  static Link of(Context c) { if (one == null) one = new Link(c.getApplicationContext()); return one; }

  final List<Computer> computers = new ArrayList<>();
  private final Handler ui = new Handler(Looper.getMainLooper());
  private final SharedPreferences kept;
  private final Worklet worklet = new Worklet(null);
  private final IPC ipc;
  private final Set<String> open = new HashSet<>();
  private final Set<Heard> heard = new HashSet<>();
  private final Set<Object> users = new HashSet<>();
  private String rest = "";
  private boolean ready;

  private Link(Context c) {
    kept = c.getSharedPreferences("computer", Context.MODE_PRIVATE);
    try {
      JSONArray all = new JSONArray(kept.getString("computers", "[]"));
      for (int i = 0; i < all.length(); i++) { JSONObject o = all.getJSONObject(i); computers.add(new Computer(o.getString("key"), o.getInt("number"), o.getString("name"))); }
    } catch (JSONException e) { throw new RuntimeException(e); }
    // The first version knew one computer, without a name.
    String before = kept.getString("computer", null);
    if (before != null && computers.isEmpty()) { computers.add(new Computer(before, 1, "Computer")); save(); }
    try { worklet.start("/app.bundle", c.getAssets().open("app.bundle"), null); } catch (java.io.IOException e) { throw new RuntimeException(e); }
    ipc = new IPC(worklet);
    listen();
    // The old way to a computer is dead after a change from Wi-Fi to mobile data, and nobody else says so.
    c.getSystemService(ConnectivityManager.class).registerDefaultNetworkCallback(new ConnectivityManager.NetworkCallback() {
      @Override public void onAvailable(Network n) { ui.post(() -> { if (ready) tell("{\"moved\":true}"); }); }
    });
  }

  Computer current() { String k = kept.getString("current", null); for (Computer c : computers) if (c.key.equals(k)) return c; return computers.isEmpty() ? null : computers.get(0); }
  void choose(Computer c) { kept.edit().putString("current", c.key).apply(); }
  boolean notifies() { return kept.getBoolean("notify", false); }
  void notifies(boolean on) { kept.edit().putBoolean("notify", on).apply(); }

  /** The computer that a pairing link is about, as it would be called, when this phone does not know it yet. */
  String stranger(String text) {
    Matcher m = PAIR.matcher(text);
    if (!m.matches()) return null;
    for (Computer x : computers) if (x.key.equals(m.group(1))) return null;
    return m.group(2) == null || m.group(2).isEmpty() ? "this computer" : android.net.Uri.decode(m.group(2));
  }
  boolean full() { return computers.size() >= MOST; }
  /** Takes a pairing link and answers with its code, which works once. What stays is the key of the computer. */
  String pair(String text) {
    Matcher m = PAIR.matcher(text);
    if (!m.matches()) return null;
    Computer c = null;
    for (Computer x : computers) if (x.key.equals(m.group(1))) c = x;
    String name = m.group(2) == null || m.group(2).isEmpty() ? "Computer" : android.net.Uri.decode(m.group(2));
    if (c == null && full()) return null;
    if (c != null) c.name = name; else computers.add(c = new Computer(m.group(1), free(), name));
    save(); choose(c); serve();
    return m.group(3);
  }
  void forget(Computer c) { computers.remove(c); open.remove(c.key); save(); serve(); }
  private int free() { for (int n = 1; ; n++) { boolean taken = false; for (Computer c : computers) taken |= c.number == n; if (!taken) return n; } }
  private void save() {
    JSONArray all = new JSONArray();
    try { for (Computer c : computers) all.put(new JSONObject().put("key", c.key).put("number", c.number).put("name", c.name)); } catch (JSONException e) { throw new RuntimeException(e); }
    kept.edit().putString("computers", all.toString()).remove("computer").apply();
  }

  /** The network sleeps while nobody uses it. */
  void use(Object who) { if (users.isEmpty()) worklet.resume(); users.add(who); }
  void leave(Object who) { if (users.remove(who) && users.isEmpty()) worklet.suspend(); }
  void hear(Heard h) { heard.add(h); for (Computer c : computers) if (open.contains(c.key)) h.open(c); }
  void unhear(Heard h) { heard.remove(h); }

  private void listen() {
    ipc.read((data, e) -> {
      if (e != null || data == null) return;
      String more = StandardCharsets.UTF_8.decode(data).toString();
      ui.post(() -> {
        rest += more;
        for (int at; (at = rest.indexOf('\n')) >= 0; rest = rest.substring(at + 1)) take(rest.substring(0, at));
        listen();
      });
    });
  }
  private void take(String line) {
    android.util.Log.i("zeroth", line);
    try {
      JSONObject o = new JSONObject(line);
      if (o.has("ready")) { ready = true; serve(); }
      if (o.has("problem") && o.has("of")) for (Computer c : computers) if (c.key.equals(o.getString("of"))) for (Heard h : new ArrayList<>(heard)) h.shut(c);
      if (o.has("open")) for (Computer c : computers) if (c.key.equals(o.getString("open")) && open.add(c.key)) for (Heard h : new ArrayList<>(heard)) h.open(c);
    } catch (JSONException e) { throw new RuntimeException(e); }
  }
  /** Bare takes a moment to start; what was asked before is asked again then. */
  private void serve() {
    if (!ready) return;
    try {
      JSONArray all = new JSONArray();
      for (Computer c : computers) all.put(new JSONObject().put("key", c.key).put("host", c.host()));
      String line = new JSONObject().put("seed", seed()).put("port", PORT).put("computers", all).toString();
      tell(line);
    } catch (JSONException e) { throw new RuntimeException(e); }
  }
  private void tell(String line) { ipc.write(ByteBuffer.wrap((line + "\n").getBytes(StandardCharsets.UTF_8)), (e) -> {}); }
  /** This phone's own key, by which computers know it. */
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
}
