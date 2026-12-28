# Zeroth for VS Code and its relatives

Shows the threads of the Zeroth app in the side bar, and tells the app what you look at in the editor.

- The app and the editor share the same threads. Answers and questions appear in both.
- Select code and choose **Add to the message**, or press Ctrl+Alt+L.
- While the app has the same folder open, **Editor** in its message box sends along which files are open and what is selected. Switch this off there, or with the setting `zeroth.shareContext`.
- Files that you open from the app appear in this editor.

The app must be running on the same computer. The two talk through a socket that only you can open; nothing goes over a network.
