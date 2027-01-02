# The Android app

It shows Zeroth on your computer, from anywhere: follow threads, write to the agent, answer its questions. Your models, files and threads stay on the computer, which has to be on with Zeroth open.

1. On the phone, get `zeroth-android-….apk` from the [releases](https://github.com/jkcdarunday/zeroth/releases/latest), and allow your browser to install it. Android 10 or later.
2. On the computer, open **Settings, Connections**. Switch on **Remote control** and **Reachable from anywhere**, and choose **Pair a device**.
3. In the app, choose **Scan the code**, or copy the link over and choose **Paste the link**.

The phone finds the computer by a key, over [HyperDHT](https://github.com/holepunchto/hyperdht), and talks to it directly: both open a way through their routers at the same moment, which is called hole punching. So there is no server to run and no port to open. Nothing is stored in between, and the connection is encrypted from end to end. Only paired phones get in, and each can be removed in the same place. What they may do beyond talking to the agent is chosen there too.

**On a tablet**, or a phone on its side, the list stays beside the thread, and a button or a swipe puts it away. Where there is room, the side panel stands beside them.

**Several computers:** tap the name of the computer above the list of threads. Each is paired on its own.

**Settings** below the list has what holds only for this device: the size of the text, light or dark, whether Enter sends, and notifications.

**Photos:** "Take a photo" in the + menu opens the camera app and attaches what it took. The photo does not go into the gallery, and the app deletes its copy a minute later.

**Files:** the Files panel has a button that saves a file of the project in the downloads of the phone, and pictures and diagrams have one as well.

**Bad reception:** what you send without a network waits up to two minutes and then goes out, once. After that it is back in the message box. Downloads go on where they stopped.

**Notifications:** switch them on in these settings. The app then stays connected while it is closed, since there is no server in between that could wake it. Android shows a silent entry for that, and it takes some battery. Nothing is sent to the phone while you are using Zeroth on the computer.

## When no connection comes about

Behind some routers, mostly in mobile and company networks, two devices cannot reach each other directly. A relay helps then: a computer with a public address that passes the data on without being able to read it. Install Zeroth there and run

```sh
0th relay              # prints its key; UDP port 49737 has to be open, or another one with --port
```

Put the key into **Settings, Connections, Relay** on your computer. Both ways of writing such keys work, 64 or 52 characters long. Phones learn about it by themselves, and go back to the direct way where there is one.

## Building it

`scripts/android-app.sh` builds `release/zeroth-android-VERSION.apk` with Android's tools and a JDK, without Gradle. `ANDROID_JAR` names `android.jar` of platform 34, `BUILD_TOOLS` the folder with `aapt2` and `d8`. It is signed with the key that `KEYSTORE` and `KEYSTORE_PASSWORD` name. Android accepts an update only with the same key as before.
