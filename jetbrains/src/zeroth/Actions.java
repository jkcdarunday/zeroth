package zeroth;

import com.google.gson.JsonObject;
import com.intellij.icons.AllIcons;
import com.intellij.openapi.actionSystem.*;
import com.intellij.openapi.editor.Editor;
import com.intellij.openapi.fileEditor.FileDocumentManager;
import com.intellij.openapi.project.*;
import com.intellij.openapi.vfs.*;

final class Actions {
  abstract static class Base extends DumbAwareAction {
    @Override public ActionUpdateThread getActionUpdateThread() { return ActionUpdateThread.BGT; }
    @Override public void update(AnActionEvent e) { e.getPresentation().setEnabledAndVisible(e.getProject() != null); }
  }
  /** The selected lines, or the whole of the chosen files. */
  public static final class AddSelection extends Base {
    @Override public void update(AnActionEvent e) { VirtualFile f = e.getData(CommonDataKeys.VIRTUAL_FILE); e.getPresentation().setEnabledAndVisible(e.getProject() != null && f != null && !f.isDirectory()); }
    @Override public void actionPerformed(AnActionEvent e) {
      Project p = e.getProject();
      Editor editor = e.getData(CommonDataKeys.EDITOR);
      VirtualFile[] files = e.getData(CommonDataKeys.VIRTUAL_FILE_ARRAY);
      if (p == null || files == null) return;
      if (editor != null && editor.getSelectionModel().hasSelection()) {
        var s = editor.getSelectionModel();
        var d = editor.getDocument();
        add(p, files[0], ":" + (d.getLineNumber(s.getSelectionStart()) + 1) + "-" + (d.getLineNumber(s.getSelectionEnd()) + 1), s.getSelectedText());
        return;
      }
      int n = 0;
      for (VirtualFile f : files) {
        var d = f.isDirectory() || f.getFileType().isBinary() || n++ >= 20 ? null : FileDocumentManager.getInstance().getDocument(f);
        if (d != null) add(p, f, "", d.getText());
      }
    }
    private static void add(Project p, VirtualFile f, String lines, String text) {
      VirtualFile root = ProjectUtil.guessProjectDir(p);
      String name = root == null ? null : VfsUtilCore.getRelativePath(f, root);
      JsonObject o = new JsonObject();
      o.addProperty("type", "attach");
      o.addProperty("name", (name == null ? f.getName() : name) + lines);
      o.addProperty("text", Zeroth.cut(text, 100_000));
      Zeroth.of(p).tellPage(o);
    }
  }
  public static final class NewThread extends Base {
    public NewThread() { getTemplatePresentation().setIcon(AllIcons.General.Add); }
    @Override public void actionPerformed(AnActionEvent e) { if (e.getProject() != null) Zeroth.of(e.getProject()).newThread(); }
  }
  public static final class OpenInApp extends Base {
    public OpenInApp() { getTemplatePresentation().setIcon(AllIcons.Ide.External_link_arrow); }
    @Override public void actionPerformed(AnActionEvent e) { if (e.getProject() != null) Zeroth.of(e.getProject()).showInApp(); }
  }
}
