package zeroth;

import com.intellij.openapi.project.*;
import com.intellij.openapi.wm.*;
import com.intellij.ui.components.JBLabel;
import com.intellij.ui.content.ContentFactory;
import com.intellij.ui.jcef.JBCefApp;
import java.util.List;
import com.intellij.openapi.actionSystem.ActionManager;

public final class Panel implements ToolWindowFactory, DumbAware {
  @Override public void createToolWindowContent(Project project, ToolWindow window) {
    var shown = JBCefApp.isSupported() ? Zeroth.of(project).page() : new JBLabel("This editor was started without its built-in browser, which Zeroth needs.");
    window.getContentManager().addContent(ContentFactory.getInstance().createContent(shown, "", false));
    ActionManager all = ActionManager.getInstance();
    window.setTitleActions(List.of(all.getAction("zeroth.NewThread"), all.getAction("zeroth.OpenInApp")));
  }
}
