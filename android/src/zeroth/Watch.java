package zeroth;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.service.notification.StatusBarNotification;
import android.webkit.CookieManager;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONObject;

/** Stays connected while the app is closed and says when something needs the user. There is no service of others in between that could do it. */
public class Watch extends Service implements Link.Heard {
  /** Set by the window: the computer that is on the screen needs no notifications. */
  static volatile String seen;
  private final Handler ui = new Handler(Looper.getMainLooper());
  private final Map<Link.Computer, Thread> readers = new HashMap<>();
  private volatile boolean over;
  private Link link;

  static void follow(Context c, boolean on) { Intent i = new Intent(c, Watch.class); if (on) c.startForegroundService(i); else c.stopService(i); }

  @Override public IBinder onBind(Intent i) { return null; }
  @Override public void onCreate() {
    NotificationManager all = getSystemService(NotificationManager.class);
    all.createNotificationChannel(new NotificationChannel("line", "Connection", NotificationManager.IMPORTANCE_MIN));
    all.createNotificationChannel(new NotificationChannel("asks", "Questions and approvals", NotificationManager.IMPORTANCE_HIGH));
    all.createNotificationChannel(new NotificationChannel("done", "Finished threads", NotificationManager.IMPORTANCE_DEFAULT));
    // Started again in the background, this may be refused. Then it goes on when the app is opened.
    try { startForeground(1, new Notification.Builder(this, "line").setSmallIcon(R.drawable.note).setContentTitle("Waiting for news from your computer").setContentIntent(opens(null, null)).setOngoing(true).build()); } catch (IllegalStateException e) { stopSelf(); return; }
    link = Link.of(this);
    link.use(this); link.hear(this);
  }
  @Override public int onStartCommand(Intent i, int flags, int id) { return START_STICKY; }
  @Override public void onDestroy() { over = true; if (link == null) return; link.unhear(this); link.leave(this); for (Thread t : readers.values()) t.interrupt(); }

  @Override public void open(Link.Computer c) {
    if (readers.containsKey(c)) return;
    // One that was removed and paired again is another one here.
    for (Map.Entry<Link.Computer, Thread> r : readers.entrySet()) if (!link.computers.contains(r.getKey())) r.getValue().interrupt();
    Thread t = new Thread(() -> read(c), "news");
    readers.put(c, t);
    t.start();
  }
  private void read(Link.Computer c) {
    for (int failed = 0; !over && link.computers.contains(c); failed++) {
      HttpURLConnection to = null;
      try {
        to = (HttpURLConnection) new URL(c.home() + "/events?only=news").openConnection();
        String cookie = CookieManager.getInstance().getCookie(c.home());
        if (cookie != null) to.setRequestProperty("Cookie", cookie);
        to.setConnectTimeout(60_000); to.setReadTimeout(70_000);
        int said = to.getResponseCode();
        android.util.Log.i("zeroth", "News from " + c.name + ": " + said);
        if (said == 200) {
          failed = 0;
          BufferedReader in = new BufferedReader(new InputStreamReader(to.getInputStream(), StandardCharsets.UTF_8));
          for (String l; !over && (l = in.readLine()) != null; ) if (l.startsWith("pending: ")) { JSONArray a = new JSONArray(l.substring(9)); ui.post(() -> settle(c, a.toString())); } else if (l.startsWith("data: ")) { JSONObject o = new JSONObject(l.substring(6)); ui.post(() -> say(c, o)); }
        }
      } catch (java.io.IOException | org.json.JSONException e) { android.util.Log.i("zeroth", "No news from " + c.name + ": " + e); } finally { if (to != null) to.disconnect(); }
      // A computer that is off is asked less and less often, for the sake of the battery.
      try { Thread.sleep(Math.min(5_000L << Math.min(failed, 6), 300_000)); } catch (InterruptedException e) { break; }
    }
    ui.post(() -> readers.remove(c));
  }
  /** Takes back what was answered while this phone was not connected. */
  private void settle(Link.Computer c, String pending) {
    NotificationManager all = getSystemService(NotificationManager.class);
    for (StatusBarNotification n : all.getActiveNotifications()) if (c.key.equals(n.getNotification().extras.getString("asks")) && !pending.contains(n.getTag())) all.cancel(n.getTag(), n.getId());
  }
  private void say(Link.Computer c, JSONObject o) {
    NotificationManager all = getSystemService(NotificationManager.class);
    if (o.has("done")) { all.cancel(o.optString("done"), 2); return; }
    if (c.key.equals(seen) || over) return;
    String text = o.optString("text");
    Bundle from = new Bundle();
    if (o.optBoolean("asks")) from.putString("asks", c.key);
    all.notify(o.optString("id"), 2, new Notification.Builder(this, o.optBoolean("asks") ? "asks" : "done").setSmallIcon(R.drawable.note).setColor(0xff3b8eea).setContentTitle(o.optString("title")).setContentText(text)
      .setStyle(new Notification.BigTextStyle().bigText(text)).setSubText(link.computers.size() > 1 ? c.name : null).setContentIntent(opens(c, o.optString("thread"))).setAutoCancel(true).setOnlyAlertOnce(true).addExtras(from)
      // What the agent wrote stays hidden on a locked screen.
      .setVisibility(Notification.VISIBILITY_PRIVATE).build());
  }
  private PendingIntent opens(Link.Computer c, String thread) {
    Intent i = new Intent(this, Main.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
    if (c != null) i.putExtra("computer", c.key).putExtra("thread", thread);
    return PendingIntent.getActivity(this, thread == null ? 0 : thread.hashCode(), i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
  }
}
