package zeroth;

import com.google.gson.*;
import java.io.*;
import java.net.*;
import java.nio.ByteBuffer;
import java.nio.channels.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.*;

/** The connection to the app: one JSON object per line, as in src/core/wire.ts. It is made again when the app starts later. */
final class Link {
  interface Handler {
    JsonObject hello(String token);
    void state(boolean connected);
    void event(JsonElement event);
    /** What the app asks for: "open" with a file and a line, "thread" with its ID. */
    void call(String method, JsonArray args);
  }
  private interface Pipe extends Closeable { void write(byte[] line) throws IOException; int read(ByteBuffer into) throws IOException; }

  private final Handler handler;
  private final Map<Integer, CompletableFuture<JsonElement>> open = new ConcurrentHashMap<>();
  private volatile Pipe pipe;
  private volatile boolean closed, joined;
  private int next = 1;

  Link(Handler handler) {
    this.handler = handler;
    Thread t = new Thread(this::run, "Zeroth link");
    t.setDaemon(true);
    t.start();
  }

  private static Path data() {
    String own = System.getenv("ZEROTH_DATA_DIR"), home = System.getProperty("user.home"), os = System.getProperty("os.name").toLowerCase(Locale.ROOT);
    if (own != null && !own.isEmpty()) return Path.of(own);
    if (os.startsWith("win")) return Path.of(Objects.requireNonNullElse(System.getenv("APPDATA"), home + "\\AppData\\Roaming"), "zeroth");
    if (os.startsWith("mac")) return Path.of(home, "Library", "Application Support", "zeroth");
    return Path.of(Objects.requireNonNullElse(System.getenv("XDG_CONFIG_HOME"), home + "/.config"), "zeroth");
  }

  private static Pipe connect(String address) throws IOException {
    if (address.startsWith("\\\\.\\pipe\\")) {
      // Opened this way Windows lets one thread read while another writes.
      AsynchronousFileChannel c = AsynchronousFileChannel.open(Path.of(address), StandardOpenOption.READ, StandardOpenOption.WRITE);
      return new Pipe() {
        public void write(byte[] line) throws IOException { ByteBuffer b = ByteBuffer.wrap(line); while (b.hasRemaining()) get(c.write(b, 0)); }
        public int read(ByteBuffer into) throws IOException { return get(c.read(into, 0)); }
        public void close() throws IOException { c.close(); }
        private int get(Future<Integer> f) throws IOException { try { return f.get(); } catch (Exception e) { throw new IOException(e); } }
      };
    }
    SocketChannel c = SocketChannel.open(StandardProtocolFamily.UNIX);
    c.connect(UnixDomainSocketAddress.of(address));
    return new Pipe() {
      public void write(byte[] line) throws IOException { ByteBuffer b = ByteBuffer.wrap(line); while (b.hasRemaining()) c.write(b); }
      public int read(ByteBuffer into) throws IOException { return c.read(into); }
      public void close() throws IOException { c.close(); }
    };
  }

  private void run() {
    while (!closed) {
      try {
        JsonObject at = JsonParser.parseString(Files.readString(data().resolve("editor.json"))).getAsJsonObject();
        pipe = connect(at.get("address").getAsString());
        JsonArray hello = new JsonArray();
        hello.add(handler.hello(at.get("token").getAsString()));
        call("hello", hello).thenCompose((x) -> { JsonArray yes = new JsonArray(); yes.add(true); return call("watch", yes); }).thenRun(() -> { joined = true; handler.state(true); });
        listen();
      } catch (Exception e) { /* The app is not running, or was closed. */ }
      drop();
      try { Thread.sleep(3000); } catch (InterruptedException e) { return; }
    }
  }
  private void listen() throws IOException {
    ByteBuffer some = ByteBuffer.allocate(65536);
    ByteArrayOutputStream line = new ByteArrayOutputStream();
    while (pipe != null && pipe.read(some.clear()) >= 0) {
      some.flip();
      while (some.hasRemaining()) {
        byte b = some.get();
        if (b != '\n') { line.write(b); continue; }
        String text = line.toString(StandardCharsets.UTF_8);
        line.reset();
        if (text.startsWith("{")) take(JsonParser.parseString(text).getAsJsonObject());
      }
    }
  }
  private void take(JsonObject f) {
    if (f.has("reply")) {
      CompletableFuture<JsonElement> w = open.remove(f.get("reply").getAsInt());
      if (w == null) return;
      if (f.has("error")) w.completeExceptionally(new IOException(f.get("error").getAsString()));
      else w.complete(f.has("value") ? f.get("value") : JsonNull.INSTANCE);
    } else if (f.has("event")) handler.event(f.get("event"));
    else if (f.has("call")) {
      JsonObject reply = new JsonObject();
      reply.add("reply", f.get("call"));
      try { handler.call(f.get("method").getAsString(), f.getAsJsonArray("args")); } catch (Exception e) { reply.addProperty("error", String.valueOf(e.getMessage())); }
      send(reply);
    }
  }
  private synchronized void send(JsonObject o) {
    Pipe p = pipe;
    try { if (p != null) p.write((o + "\n").getBytes(StandardCharsets.UTF_8)); } catch (IOException e) { drop(); }
  }
  private void drop() {
    Pipe p = pipe;
    pipe = null;
    if (p != null) try { p.close(); } catch (IOException e) { /* gone already */ }
    for (Integer id : open.keySet()) { CompletableFuture<JsonElement> w = open.remove(id); if (w != null) w.completeExceptionally(new IOException("The connection was lost.")); }
    if (joined) { joined = false; handler.state(false); }
  }

  CompletableFuture<JsonElement> call(String method, JsonArray args) {
    CompletableFuture<JsonElement> done = new CompletableFuture<>();
    if (pipe == null) { done.completeExceptionally(new IOException("Zeroth is not running. Start the app, and this connects by itself.")); return done; }
    JsonObject o = new JsonObject();
    synchronized (this) { o.addProperty("call", next); open.put(next++, done); }
    o.addProperty("method", method);
    o.add("args", args);
    send(o);
    return done;
  }
  CompletableFuture<JsonElement> api(String method, JsonArray args) { JsonArray a = new JsonArray(); a.add(method); a.add(args); return call("api", a); }
  boolean connected() { return joined; }
  void close() { closed = true; drop(); }
}
