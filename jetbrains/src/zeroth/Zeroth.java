package zeroth;

import com.google.gson.*;
import com.intellij.notification.*;
import com.intellij.openapi.Disposable;
import com.intellij.openapi.application.*;
import com.intellij.openapi.components.Service;
import com.intellij.openapi.editor.*;
import com.intellij.openapi.fileEditor.*;
import com.intellij.openapi.project.Project;
import com.intellij.openapi.util.Disposer;
import com.intellij.openapi.vfs.*;
import com.intellij.openapi.wm.*;
import com.intellij.ui.JBColor;
import com.intellij.ui.jcef.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.*;
import java.util.concurrent.CompletableFuture;
import javax.swing.JComponent;
import javax.swing.Timer;
import org.cef.browser.*;
import org.cef.callback.*;
import org.cef.handler.*;
import org.cef.misc.*;
import org.cef.network.*;

/** What belongs to one open project: the connection, the page, and what is looked at. */
@Service(Service.Level.PROJECT)
public final class Zeroth implements Disposable, Link.Handler {
  private static final String HOME = "https://zeroth.localhost/";
  private final Project project;
  private final Link link;
  private final Timer watch;
  private final List<JsonObject> waiting = new ArrayList<>();
  private JBCefBrowser browser;
  private boolean ready;
  private String told = "", thread;

  public Zeroth(Project project) {
    this.project = project;
    link = new Link(this);
    watch = new Timer(700, (e) -> tell());
    watch.start();
  }
  static Zeroth of(Project p) { return p.getService(Zeroth.class); }

  // The page

  JComponent page() {
    if (browser == null) {
      browser = new JBCefBrowser();
      Disposer.register(this, browser);
      JBCefJSQuery ask = JBCefJSQuery.create((JBCefBrowserBase) browser);
      ask.addHandler((text) -> { fromPage(JsonParser.parseString(text).getAsJsonObject()); return null; });
      String script = "window.acquireVsCodeApi = () => ({ postMessage: (m) => { const text = JSON.stringify(m); " + ask.inject("text") + " } })\n"
        + "addEventListener('DOMContentLoaded', () => document.body.classList.add('" + (JBColor.isBright() ? "vscode-light" : "vscode-dark") + "'))\n";
      browser.getJBCefClient().addRequestHandler(new Files(script), browser.getCefBrowser());
      browser.loadURL(HOME + "index.html");
    }
    return browser.getComponent();
  }
  private void toPage(JsonObject message) {
    if (browser != null) browser.getCefBrowser().executeJavaScript("window.postMessage(" + message.toString().replace("\u2028", "\\u2028").replace("\u2029", "\\u2029") + ", '*')", HOME, 0);
  }
  private void fromPage(JsonObject m) {
    String method = m.get("method").getAsString();
    JsonArray args = m.has("args") && m.get("args").isJsonArray() ? m.getAsJsonArray("args") : new JsonArray();
    answer(method, args).whenComplete((value, e) -> {
      JsonObject reply = new JsonObject(), all = new JsonObject();
      reply.addProperty("ok", e == null);
      if (e == null) reply.add("value", value); else reply.addProperty("error", String.valueOf((e.getCause() != null ? e.getCause() : e).getMessage()));
      all.add("id", m.get("id"));
      all.add("reply", reply);
      toPage(all);
    });
  }
  private CompletableFuture<JsonElement> answer(String method, JsonArray args) {
    if (method.equals("getState")) return link.api(method, args).thenApply((s) -> {
      List<JsonObject> now;
      synchronized (waiting) { ready = true; now = List.copyOf(waiting); waiting.clear(); }
      Timer t = new Timer(150, (e) -> now.forEach(this::toPage));
      t.setRepeats(false);
      t.start();
      return s;
    });
    if (method.equals("getThread")) thread = args.get(0).getAsString();
    // Files open right here.
    if (method.equals("openInEditor")) {
      JsonArray id = new JsonArray();
      id.add(args.get(0));
      return link.api("getThread", id).thenApply((r) -> {
        JsonObject t = r.getAsJsonObject().getAsJsonObject("thread");
        if (t.get("project").getAsString().startsWith("ssh://")) throw new IllegalStateException("That file is on another computer.");
        Path root = Path.of(t.get("workspace").getAsString()).normalize(), file = root.resolve(args.get(1).getAsString()).normalize();
        if (!file.startsWith(root)) throw new IllegalStateException("That file is outside the workspace.");
        show(file.toString(), args.size() > 2 && !args.get(2).isJsonNull() ? args.get(2).getAsInt() : 1);
        return JsonNull.INSTANCE;
      });
    }
    return link.api(method, args);
  }
  /** Brings the page up and tells it, once it is there. */
  void tellPage(JsonObject event) {
    JsonObject m = new JsonObject();
    m.add("event", event);
    ApplicationManager.getApplication().invokeLater(() -> {
      ToolWindow w = ToolWindowManager.getInstance(project).getToolWindow("zeroth");
      if (w != null) w.activate(null);
      synchronized (waiting) { if (!ready) { waiting.add(m); return; } }
      toPage(m);
    });
  }
  static JsonObject go(String thread) {
    JsonObject link = new JsonObject(), e = new JsonObject();
    link.addProperty("type", "thread");
    link.addProperty("id", thread);
    e.addProperty("type", "link");
    e.add("link", link);
    return e;
  }

  // The app

  public JsonObject hello(String token) {
    JsonObject o = new JsonObject();
    JsonArray folders = new JsonArray();
    if (project.getBasePath() != null) folders.add(Path.of(project.getBasePath()).toString());
    o.addProperty("token", token);
    o.addProperty("name", ApplicationNamesInfo.getInstance().getFullProductName());
    o.add("folders", folders);
    return o;
  }
  public void state(boolean on) {
    told = "";
    JsonObject m = new JsonObject();
    m.addProperty("connected", on);
    toPage(m);
    if (on) { JsonObject e = new JsonObject(), all = new JsonObject(); e.addProperty("type", "resync"); all.add("event", e); toPage(all); }
  }
  public void event(JsonElement e) { JsonObject m = new JsonObject(); m.add("event", e); toPage(m); }
  public void call(String method, JsonArray args) {
    if (method.equals("open")) show(args.get(0).getAsString(), args.get(1).getAsInt());
    else if (method.equals("thread")) tellPage(go(args.get(0).getAsString()));
    else throw new IllegalArgumentException("Unknown request: " + method);
  }
  private void show(String file, int line) {
    ApplicationManager.getApplication().invokeLater(() -> {
      VirtualFile f = LocalFileSystem.getInstance().refreshAndFindFileByNioFile(Path.of(file));
      if (f != null) new OpenFileDescriptor(project, f, Math.max(0, line - 1), 0).navigate(true);
    });
  }
  /** Tells the app which files are open and what is selected. */
  private void tell() {
    if (!link.connected() || project.isDisposed()) return;
    FileEditorManager files = FileEditorManager.getInstance(project);
    JsonObject c = new JsonObject();
    JsonArray open = new JsonArray();
    for (VirtualFile f : files.getOpenFiles()) if (f.isInLocalFileSystem()) open.add(f.toNioPath().toString());
    c.add("open", open);
    Editor e = files.getSelectedTextEditor();
    VirtualFile f = e == null ? null : e.getVirtualFile();
    if (f != null && f.isInLocalFileSystem()) {
      c.addProperty("file", f.toNioPath().toString());
      SelectionModel s = e.getSelectionModel();
      if (s.hasSelection()) {
        JsonObject part = new JsonObject();
        part.addProperty("from", e.getDocument().getLineNumber(s.getSelectionStart()) + 1);
        part.addProperty("to", e.getDocument().getLineNumber(s.getSelectionEnd()) + 1);
        part.addProperty("text", cut(s.getSelectedText(), 20_000));
        c.add("selection", part);
      }
    }
    String now = c.toString();
    if (now.equals(told)) return;
    told = now;
    JsonArray args = new JsonArray();
    args.add(c);
    link.call("context", args);
  }
  static String cut(String s, int most) { return s == null ? "" : s.length() > most ? s.substring(0, most) : s; }

  void newThread() {
    JsonArray args = new JsonArray();
    args.add(project.getBasePath() == null ? "" : Path.of(project.getBasePath()).toString());
    link.api("createThread", args).whenComplete((t, e) -> { if (e != null) say(e); else tellPage(go(t.getAsJsonObject().get("id").getAsString())); });
  }
  void showInApp() {
    if (thread == null) { say(new IllegalStateException("Open a thread first.")); return; }
    JsonArray args = new JsonArray();
    args.add(thread);
    link.call("show", args).whenComplete((x, e) -> { if (e != null) say(e); });
  }
  private void say(Throwable e) { Notifications.Bus.notify(new Notification("zeroth", String.valueOf((e.getCause() != null ? e.getCause() : e).getMessage()), NotificationType.WARNING), project); }

  @Override public void dispose() { watch.stop(); link.close(); }

  /** Gives the page its own files, which lie in the plugin. */
  private static final class Files extends CefRequestHandlerAdapter {
    private final String script;
    Files(String script) { this.script = script; }
    @Override public boolean onBeforeBrowse(CefBrowser b, CefFrame f, CefRequest r, boolean gesture, boolean redirect) { return f.isMain() && !r.getURL().startsWith(HOME); }
    @Override public CefResourceRequestHandler getResourceRequestHandler(CefBrowser b, CefFrame f, CefRequest r, boolean nav, boolean download, String from, BoolRef off) {
      if (!r.getURL().startsWith(HOME)) return null;
      return new CefResourceRequestHandlerAdapter() { @Override public CefResourceHandler getResourceHandler(CefBrowser b, CefFrame f, CefRequest r) { return new Served(r.getURL().substring(HOME.length()).replaceAll("[?#].*", ""), script); } };
    }
  }
  private static final class Served extends CefResourceHandlerAdapter {
    private final String name;
    private byte[] data;
    private int at;
    Served(String name, String script) {
      this.name = name;
      if (name.equals("bridge.js")) { data = script.getBytes(StandardCharsets.UTF_8); return; }
      if (name.contains("..")) return;
      try (InputStream in = Zeroth.class.getResourceAsStream("/ui/" + name)) {
        if (in == null) return;
        data = in.readAllBytes();
        if (name.equals("index.html")) data = new String(data, StandardCharsets.UTF_8).replace("<title>", "<script src=\"./bridge.js\"></script><title>").getBytes(StandardCharsets.UTF_8);
      } catch (IOException e) { data = null; }
    }
    @Override public boolean processRequest(CefRequest r, CefCallback c) { c.Continue(); return true; }
    @Override public void getResponseHeaders(CefResponse r, IntRef length, StringRef to) {
      String end = name.substring(name.lastIndexOf('.') + 1);
      r.setMimeType(Map.of("html", "text/html", "js", "text/javascript", "mjs", "text/javascript", "css", "text/css", "json", "application/json", "svg", "image/svg+xml", "png", "image/png", "woff2", "font/woff2", "wasm", "application/wasm").getOrDefault(end, "application/octet-stream"));
      r.setStatus(data == null ? 404 : 200);
      length.set(data == null ? 0 : data.length);
    }
    @Override public boolean readResponse(byte[] out, int most, IntRef read, CefCallback c) {
      int n = data == null ? 0 : Math.min(most, data.length - at);
      read.set(n);
      if (n == 0) return false;
      System.arraycopy(data, at, out, 0, n);
      at += n;
      return true;
    }
  }
}
