package zeroth;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.ImageFormat;
import android.graphics.Matrix;
import android.graphics.SurfaceTexture;
import android.hardware.camera2.CameraAccessException;
import android.hardware.camera2.CameraCaptureSession;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraDevice;
import android.hardware.camera2.CameraManager;
import android.hardware.camera2.CaptureRequest;
import android.hardware.display.DisplayManager;
import android.media.Image;
import android.media.ImageReader;
import android.os.Bundle;
import android.os.Handler;
import android.os.HandlerThread;
import android.util.Size;
import android.view.Gravity;
import android.view.Surface;
import android.view.TextureView;
import android.widget.FrameLayout;
import android.widget.TextView;
import com.google.zxing.BinaryBitmap;
import com.google.zxing.PlanarYUVLuminanceSource;
import com.google.zxing.ReaderException;
import com.google.zxing.common.HybridBinarizer;
import com.google.zxing.qrcode.QRCodeReader;
import java.nio.ByteBuffer;
import java.util.Arrays;

/** Looks through the camera for the code of a pairing link. Nothing is kept or sent. */
public class Scan extends Activity implements TextureView.SurfaceTextureListener, DisplayManager.DisplayListener {
  private TextureView view;
  private CameraDevice camera;
  private ImageReader frames;
  private HandlerThread work;
  private Size size;
  private int turned;

  @Override protected void onCreate(Bundle state) {
    super.onCreate(state);
    FrameLayout all = new FrameLayout(this);
    all.addView(view = new TextureView(this));
    TextView said = new TextView(this);
    said.setText("Point at the code in Zeroth on your computer:\nSettings, Connections, Pair a device");
    said.setTextColor(0xffffffff); said.setTextSize(16); said.setGravity(Gravity.CENTER); said.setBackgroundColor(0xaa000000);
    int pad = (int) (22 * getResources().getDisplayMetrics().density);
    said.setPadding(pad, pad, pad, pad * 2);
    all.addView(said, new FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM));
    setContentView(all);
    if (checkSelfPermission(android.Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) view.setSurfaceTextureListener(this);
    else requestPermissions(new String[] {android.Manifest.permission.CAMERA}, 1);
  }
  @Override public void onRequestPermissionsResult(int what, String[] names, int[] said) {
    if (said.length == 0 || said[0] != PackageManager.PERMISSION_GRANTED) { finish(); return; }
    view.setSurfaceTextureListener(this);
    if (view.isAvailable()) start();
  }
  @Override public void onSurfaceTextureAvailable(SurfaceTexture t, int w, int h) { start(); }
  @Override public void onSurfaceTextureSizeChanged(SurfaceTexture t, int w, int h) { fit(); }
  @Override public boolean onSurfaceTextureDestroyed(SurfaceTexture t) { return true; }
  @Override public void onSurfaceTextureUpdated(SurfaceTexture t) {}

  private void start() {
    CameraManager all = getSystemService(CameraManager.class);
    try {
      String id = null;
      for (String x : all.getCameraIdList()) { Integer f = all.getCameraCharacteristics(x).get(CameraCharacteristics.LENS_FACING); if (id == null || (f != null && f == CameraCharacteristics.LENS_FACING_BACK)) { id = x; if (f != null && f == CameraCharacteristics.LENS_FACING_BACK) break; } }
      if (id == null) { fail(); return; }
      CameraCharacteristics about = all.getCameraCharacteristics(id);
      turned = about.get(CameraCharacteristics.SENSOR_ORIENTATION);
      // Enough to read a code across a desk, and quick to look through.
      for (Size s : about.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP).getOutputSizes(ImageFormat.YUV_420_888)) if (s.getWidth() <= 1920 && (size == null || s.getWidth() * s.getHeight() > size.getWidth() * size.getHeight())) size = s;
      fit();
      work = new HandlerThread("scan"); work.start();
      Handler at = new Handler(work.getLooper());
      frames = ImageReader.newInstance(size.getWidth(), size.getHeight(), ImageFormat.YUV_420_888, 2);
      frames.setOnImageAvailableListener((r) -> {
        try (Image i = r.acquireLatestImage()) {
          if (i == null) return;
          Image.Plane p = i.getPlanes()[0];
          ByteBuffer b = p.getBuffer();
          byte[] light = new byte[b.remaining()];
          b.get(light);
          String text = read(light, p.getRowStride(), i.getWidth(), i.getHeight());
          if (text != null && text.startsWith("zeroth://pair/")) runOnUiThread(() -> { setResult(RESULT_OK, new Intent().putExtra("link", text)); finish(); });
        }
      }, at);
      SurfaceTexture shown = view.getSurfaceTexture();
      shown.setDefaultBufferSize(size.getWidth(), size.getHeight());
      Surface screen = new Surface(shown);
      all.openCamera(id, new CameraDevice.StateCallback() {
        @Override public void onOpened(CameraDevice c) {
          camera = c;
          try {
            CaptureRequest.Builder ask = c.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW);
            ask.addTarget(screen); ask.addTarget(frames.getSurface());
            ask.set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE);
            c.createCaptureSession(Arrays.asList(screen, frames.getSurface()), new CameraCaptureSession.StateCallback() {
              @Override public void onConfigured(CameraCaptureSession s) { try { s.setRepeatingRequest(ask.build(), null, at); } catch (CameraAccessException | IllegalStateException e) { fail(); } }
              @Override public void onConfigureFailed(CameraCaptureSession s) { fail(); }
            }, at);
          } catch (CameraAccessException | IllegalStateException e) { fail(); }
        }
        @Override public void onDisconnected(CameraDevice c) { c.close(); }
        @Override public void onError(CameraDevice c, int e) { c.close(); fail(); }
      }, at);
    } catch (CameraAccessException | SecurityException e) { fail(); }
  }
  /** Fills the screen with the picture, upright and without stretching it. */
  private void fit() {
    if (size == null || view.getDisplay() == null) return;
    // The picture arrives upright for the natural way to hold the device, which is sideways for most tablets. The screen may be turned from that.
    int turns = view.getDisplay().getRotation();
    boolean lies = turned % 180 == 0, across = turns % 2 == 1;
    float w = view.getWidth(), h = view.getHeight(), pw = lies ? size.getWidth() : size.getHeight(), ph = lies ? size.getHeight() : size.getWidth();
    float by = across ? Math.max(w / ph, h / pw) : Math.max(w / pw, h / ph);
    Matrix m = new Matrix();
    m.setScale(pw * by / w, ph * by / h, w / 2, h / 2);
    m.postRotate(-90 * turns, w / 2, h / 2);
    view.setTransform(m);
  }
  // Turned by half, the screen keeps its size, so only this tells.
  @Override public void onDisplayChanged(int id) { fit(); }
  @Override public void onDisplayAdded(int id) {}
  @Override public void onDisplayRemoved(int id) {}
  @Override protected void onStart() { super.onStart(); getSystemService(DisplayManager.class).registerDisplayListener(this, null); }
  private void fail() { runOnUiThread(() -> { setResult(RESULT_FIRST_USER); finish(); }); }
  @Override protected void onStop() { super.onStop(); getSystemService(DisplayManager.class).unregisterDisplayListener(this); if (camera != null) camera.close(); if (frames != null) frames.close(); if (work != null) work.quitSafely(); finish(); }

  /** The text of the code in a picture, of which only the brightness counts. */
  static String read(byte[] light, int row, int width, int height) {
    // The last row can be shorter than the others.
    byte[] all = light.length < row * height ? Arrays.copyOf(light, row * height) : light;
    try { return new QRCodeReader().decode(new BinaryBitmap(new HybridBinarizer(new PlanarYUVLuminanceSource(all, row, height, 0, 0, width, height, false)))).getText(); } catch (ReaderException e) { return null; }
  }
}
