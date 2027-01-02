package zeroth;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import java.io.File;
import java.io.FileNotFoundException;

/** The one place into which the camera app puts a photo for a message. It is not in the gallery, and gone soon after. */
public class Photo extends ContentProvider {
  static final Uri PLACE = Uri.parse("content://io.github.jkcdarunday.zeroth.photo/photo.jpg");
  static File file(Context c) { return new File(c.getCacheDir(), "photo.jpg"); }

  @Override public boolean onCreate() { return true; }
  @Override public String getType(Uri u) { return "image/jpeg"; }
  @Override public ParcelFileDescriptor openFile(Uri u, String mode) throws FileNotFoundException { return ParcelFileDescriptor.open(file(getContext()), ParcelFileDescriptor.parseMode(mode)); }
  @Override public Cursor query(Uri u, String[] what, String where, String[] with, String order) {
    String[] names = what == null ? new String[] {OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE} : what;
    Object[] row = new Object[names.length];
    for (int i = 0; i < names.length; i++) row[i] = OpenableColumns.DISPLAY_NAME.equals(names[i]) ? "photo.jpg" : OpenableColumns.SIZE.equals(names[i]) ? (Object) file(getContext()).length() : null;
    MatrixCursor c = new MatrixCursor(names);
    c.addRow(row);
    return c;
  }
  @Override public Uri insert(Uri u, ContentValues v) { return null; }
  @Override public int delete(Uri u, String where, String[] with) { return 0; }
  @Override public int update(Uri u, ContentValues v, String where, String[] with) { return 0; }
}
