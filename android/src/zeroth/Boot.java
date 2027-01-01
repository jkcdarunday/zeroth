package zeroth;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** After a restart of the phone or an update of the app, notifications go on. */
public class Boot extends BroadcastReceiver {
  @Override public void onReceive(Context c, Intent i) { if (Link.of(c).notifies()) Watch.follow(c, true); }
}
