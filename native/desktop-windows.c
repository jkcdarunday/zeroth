// Windows on the desktop, mouse and keyboard, for src/main/desktopWindows.ts. Reads one command per line,
// answers with lines and then a line with "ok" or "error <reason>". Built by scripts/native.sh.
#define UNICODE
#define _WIN32_WINNT 0x0A00
#include <windows.h>
#define COBJMACROS
#define INITGUID
#include <initguid.h>
#include <mmdeviceapi.h>
#include <audiopolicy.h>
#include <dwmapi.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/** What was turned down, and how loud it was. */
static struct { ISimpleAudioVolume *of; float was; } quiet[64];
static int quieter;
static void loud(void) {
  for (int i = 0; i < quieter; i++) { ISimpleAudioVolume_SetMasterVolume(quiet[i].of, quiet[i].was, NULL); ISimpleAudioVolume_Release(quiet[i].of); }
  quieter = 0;
}
/** Turns down every program that plays something, apart from these. */
static const char *hush(const long *own, int n) {
  IMMDeviceEnumerator *all = NULL; IMMDevice *speaker = NULL; IAudioSessionManager2 *manager = NULL; IAudioSessionEnumerator *list = NULL;
  int count = 0;
  loud();
  CoInitializeEx(NULL, COINIT_MULTITHREADED);
  if (SUCCEEDED(CoCreateInstance(&CLSID_MMDeviceEnumerator, NULL, CLSCTX_ALL, &IID_IMMDeviceEnumerator, (void **)&all))
      && SUCCEEDED(IMMDeviceEnumerator_GetDefaultAudioEndpoint(all, eRender, eMultimedia, &speaker))
      && SUCCEEDED(IMMDevice_Activate(speaker, &IID_IAudioSessionManager2, CLSCTX_ALL, NULL, (void **)&manager))
      && SUCCEEDED(IAudioSessionManager2_GetSessionEnumerator(manager, &list))) IAudioSessionEnumerator_GetCount(list, &count);
  for (int i = 0; i < count && quieter < 64; i++) {
    IAudioSessionControl *one = NULL; IAudioSessionControl2 *more = NULL; ISimpleAudioVolume *volume = NULL;
    DWORD pid = 0; BOOL ours = FALSE; float now;
    if (FAILED(IAudioSessionEnumerator_GetSession(list, i, &one))) continue;
    if (SUCCEEDED(IAudioSessionControl_QueryInterface(one, &IID_IAudioSessionControl2, (void **)&more))) { IAudioSessionControl2_GetProcessId(more, &pid); IAudioSessionControl2_Release(more); }
    for (int k = 0; k < n; k++) if ((DWORD)own[k] == pid) ours = TRUE;
    if (!ours && SUCCEEDED(IAudioSessionControl_QueryInterface(one, &IID_ISimpleAudioVolume, (void **)&volume))) {
      if (SUCCEEDED(ISimpleAudioVolume_GetMasterVolume(volume, &now)) && SUCCEEDED(ISimpleAudioVolume_SetMasterVolume(volume, now / 4, NULL))) { quiet[quieter].of = volume; quiet[quieter++].was = now; }
      else ISimpleAudioVolume_Release(volume);
    }
    IAudioSessionControl_Release(one);
  }
  const char *why = list ? NULL : "There is no sound here.";
  if (list) IAudioSessionEnumerator_Release(list);
  if (manager) IAudioSessionManager2_Release(manager);
  if (speaker) IMMDevice_Release(speaker);
  if (all) IMMDeviceEnumerator_Release(all);
  return why;
}

static void print(const wchar_t *s) {
  char out[2048];
  int n = WideCharToMultiByte(CP_UTF8, 0, s, -1, out, sizeof out - 1, NULL, NULL);
  if (n <= 0) return;
  for (char *c = out; *c; c++) if ((unsigned char)*c < 32) *c = ' ';
  fputs(out, stdout);
}

static void program(DWORD pid, wchar_t *out, DWORD max) {
  out[0] = 0;
  HANDLE p = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
  if (!p) return;
  wchar_t path[1024];
  DWORD n = 1024;
  if (QueryFullProcessImageNameW(p, 0, path, &n)) {
    wchar_t *name = wcsrchr(path, L'\\');
    wcsncpy(out, name ? name + 1 : path, max - 1);
    out[max - 1] = 0;
  }
  CloseHandle(p);
}

/** id, process, x, y, width, height, class, program, title */
static BOOL CALLBACK each(HWND h, LPARAM unused) {
  (void)unused;
  if (!IsWindowVisible(h) || IsIconic(h) || (GetWindowLongPtrW(h, GWL_EXSTYLE) & WS_EX_TOOLWINDOW)) return TRUE;
  wchar_t title[512] = L"", kind[256] = L"", exe[260];
  DWORD hidden = 0, pid = 0;
  RECT r;
  GetWindowTextW(h, title, 512);
  if (!title[0]) return TRUE;
  // Programs of the store that are asleep keep a window that nobody sees.
  if (SUCCEEDED(DwmGetWindowAttribute(h, DWMWA_CLOAKED, &hidden, sizeof hidden)) && hidden) return TRUE;
  // Without the invisible border for resizing.
  if (FAILED(DwmGetWindowAttribute(h, DWMWA_EXTENDED_FRAME_BOUNDS, &r, sizeof r)) && !GetWindowRect(h, &r)) return TRUE;
  if (r.right <= r.left || r.bottom <= r.top) return TRUE;
  GetClassNameW(h, kind, 256);
  GetWindowThreadProcessId(h, &pid);
  program(pid, exe, 260);
  printf("%llu\t%lu\t%ld\t%ld\t%ld\t%ld\t", (unsigned long long)(ULONG_PTR)h, pid, r.left, r.top, r.right - r.left, r.bottom - r.top);
  print(kind); putchar('\t'); print(exe); putchar('\t'); print(title); putchar('\n');
  return TRUE;
}

/** Until the window in front has dealt with what it got, on a busy computer too. */
static void settled(DWORD least) {
  DWORD_PTR none;
  Sleep(least);
  SendMessageTimeoutW(GetForegroundWindow(), WM_NULL, 0, 0, SMTO_ABORTIFHUNG, 1000, &none);
}
static BOOL clickTitle(HWND h);
static BOOL give(INPUT *in, UINT n) { return SendInput(n, in, sizeof(INPUT)) == n; }
static INPUT key(WORD vk, WORD scan, DWORD flags) {
  INPUT i = { .type = INPUT_KEYBOARD };
  // Arrows and their neighbours share codes with the number pad.
  if ((vk >= VK_PRIOR && vk <= VK_DOWN) || vk == VK_INSERT || vk == VK_DELETE) flags |= KEYEVENTF_EXTENDEDKEY;
  i.ki.wVk = vk; i.ki.wScan = scan; i.ki.dwFlags = flags;
  return i;
}
static BOOL mouse(DWORD flags, int data) {
  INPUT i = { .type = INPUT_MOUSE };
  i.mi.dwFlags = flags; i.mi.mouseData = (DWORD)data;
  return give(&i, 1);
}
static const DWORD DOWN[] = { MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_RIGHTDOWN }, UP[] = { MOUSEEVENTF_LEFTUP, MOUSEEVENTF_MIDDLEUP, MOUSEEVENTF_RIGHTUP };

static const char *HELD = "Windows did not accept the input. The program may run as administrator.";
/** Clicks an empty part of the title of a window, if one can be seen, and puts the mouse back. */
static BOOL clickTitle(HWND h) {
  RECT r;
  POINT was;
  if (!GetWindowRect(h, &r) || !GetCursorPos(&was)) return FALSE;
  for (int y = r.top + 6; y < r.top + 40; y += 8) for (int x = r.right - 160; x > r.left + 20; x -= 12) {
    POINT p = { x, y };
    DWORD_PTR part = 0;
    if (GetAncestor(WindowFromPoint(p), GA_ROOT) != h || !SendMessageTimeoutW(h, WM_NCHITTEST, 0, MAKELPARAM(x, y), SMTO_ABORTIFHUNG, 300, &part) || part != HTCAPTION) continue;
    SetCursorPos(x, y);
    BOOL done = mouse(MOUSEEVENTF_LEFTDOWN, 0) && mouse(MOUSEEVENTF_LEFTUP, 0);
    Sleep(60);
    SetCursorPos(was.x, was.y);
    return done;
  }
  return FALSE;
}


static const char *run(char *line) {
  char *word = strtok(line, " ");
  long a[64];
  int n = 0;
  if (!word) return "empty";
  if (!strcmp(word, "type")) {
    // UTF-16 units in hexadecimal, four digits each.
    char *hex = strtok(NULL, " ");
    HKL layout = GetKeyboardLayout(GetWindowThreadProcessId(GetForegroundWindow(), NULL));
    for (; hex && strlen(hex) >= 4; hex += 4) {
      char unit[5] = { hex[0], hex[1], hex[2], hex[3], 0 };
      WORD c = (WORD)strtoul(unit, NULL, 16), vk = c == 10 ? VK_RETURN : c == 9 ? VK_TAB : 0;
      // Real keys where the layout has them: some programs read characters that come without a key too late, and get the next one.
      BOOL shift = FALSE;
      if (!vk) {
        SHORT k = VkKeyScanExW(c, layout);
        BOOL dead = k != -1 && (MapVirtualKeyExW(LOBYTE(k), MAPVK_VK_TO_CHAR, layout) & 0x80000000);
        if (k != -1 && !dead && HIBYTE(k) <= 1 && !(GetKeyState(VK_CAPITAL) & 1)) { vk = LOBYTE(k); shift = HIBYTE(k); }
      }
      INPUT in[4];
      UINT n = 0;
      // Some programs look at Shift only when they get to the key, so it is held until then.
      if (shift) { INPUT down = key(VK_SHIFT, 0, 0); if (!give(&down, 1)) return HELD; settled(12); }
      WORD scan = vk ? (WORD)MapVirtualKeyExW(vk, MAPVK_VK_TO_VSC, layout) : c;
      in[n++] = key(vk, scan, vk ? 0 : KEYEVENTF_UNICODE);
      // A key let go at once is missed now and then by the Notepad of Windows 11: 7 of 325 were, and none when held for 10 ms.
      if (vk) { if (!give(in, n)) return HELD; n = 0; Sleep(15); }
      in[n++] = key(vk, scan, (vk ? 0 : KEYEVENTF_UNICODE) | KEYEVENTF_KEYUP);
      BOOL given = give(in, n);
      if (shift) { settled(12); INPUT up = key(VK_SHIFT, 0, KEYEVENTF_KEYUP); give(&up, 1); }
      if (!given) return HELD;
      // Both halves of a pair have to arrive together.
      if (c < 0xd800 || c > 0xdbff) settled(vk == VK_RETURN ? 40 : vk ? 12 : 40);
    }
    return NULL;
  }
  char *rest;
  if (!strcmp(word, "activate")) {
    char *id = strtok(NULL, " ");
    HWND h = (HWND)(ULONG_PTR)strtoull(id ? id : "0", &rest, 10);
    // The start menu and other panels of the taskbar keep the front from everybody. Escape closes them, and goes nowhere else.
    DWORD holder = 0;
    wchar_t panel[100] = L"";
    if (GetWindowThreadProcessId(GetForegroundWindow(), &holder)) program(holder, panel, 100);
    if (!wcsicmp(panel, L"StartMenuExperienceHost.exe") || !wcsicmp(panel, L"ShellHost.exe") || !wcsicmp(panel, L"SearchHost.exe") || !wcsicmp(panel, L"ShellExperienceHost.exe")) {
      INPUT esc[2] = { key(VK_ESCAPE, 0, 0), key(VK_ESCAPE, 0, KEYEVENTF_KEYUP) };
      give(esc, 2);
      Sleep(400);
    }
    // Windows lets only the program in front, or one that shares its input, put another there.
    DWORD front = GetWindowThreadProcessId(GetForegroundWindow(), NULL), me = GetCurrentThreadId();
    // Windows lets only the program with the newest input choose the front window. An empty mouse event counts.
    INPUT none = { .type = INPUT_MOUSE };
    SendInput(1, &none, sizeof none);
    if (!SetForegroundWindow(h) && front && AttachThreadInput(me, front, TRUE)) {
      BringWindowToTop(h);
      SetForegroundWindow(h);
      AttachThreadInput(me, front, FALSE);
    }
    for (int i = 0; i < 40 && GetForegroundWindow() != h; i++) Sleep(25);
    HWND now = GetForegroundWindow();
    if (now == h) return NULL;
    // An open panel of the taskbar keeps the front from others, but gives way to what Alt+Tab does.
    void (WINAPI *change)(HWND, BOOL) = (void *)GetProcAddress(GetModuleHandleW(L"user32.dll"), "SwitchToThisWindow");
    if (change) change(h, TRUE);
    for (int i = 0; i < 20 && GetForegroundWindow() != h; i++) Sleep(25);
    if (GetForegroundWindow() != h) {
      ShowWindow(h, SW_MINIMIZE);
      ShowWindow(h, SW_RESTORE);
      for (int i = 0; i < 40 && GetForegroundWindow() != h; i++) Sleep(25);
    }
    // A reminder that waits for an answer keeps even that away, but not a click.
    if (GetForegroundWindow() != h && clickTitle(h)) for (int i = 0; i < 20 && GetForegroundWindow() != h; i++) Sleep(25);
    now = GetForegroundWindow();
    if (now == h) return NULL;
    static char why[400];
    wchar_t kind[100] = L"", exe[100] = L"";
    DWORD pid = 0;
    if (now) { GetClassNameW(now, kind, 100); GetWindowThreadProcessId(now, &pid); program(pid, exe, 100); }
    snprintf(why, sizeof why, "In front is %ls (%ls).", now ? exe : L"nothing", kind);
    return why;
  }
  for (char *p; n < 64 && (p = strtok(NULL, " ")); n++) a[n] = strtol(p, &rest, 10);
  if (!strcmp(word, "hush")) { const char *why = hush(a, n); printf("%d\n", quieter); return why; }
  if (!strcmp(word, "loud")) { loud(); return NULL; }
  if (!strcmp(word, "list")) { EnumWindows(each, 0); return NULL; }
  if (!strcmp(word, "active")) { printf("%llu\n", (unsigned long long)(ULONG_PTR)GetForegroundWindow()); return NULL; }
  if (!strcmp(word, "move") && n == 2) return SetCursorPos(a[0], a[1]) ? NULL : "The mouse could not be moved.";
  if (!strcmp(word, "under")) {
    POINT p;
    DWORD pid = 0;
    wchar_t exe[260] = L"";
    GetCursorPos(&p);
    HWND h = GetAncestor(WindowFromPoint(p), GA_ROOT);
    if (h) { GetWindowThreadProcessId(h, &pid); program(pid, exe, 260); }
    printf("%lu\t", pid); print(exe); putchar('\n');
    return NULL;
  }
  if (!strcmp(word, "click") && n == 2 && a[0] >= 0 && a[0] < 3) {
    for (long i = 0; i < a[1]; i++) { if (!mouse(DOWN[a[0]], 0) || !mouse(UP[a[0]], 0)) return HELD; Sleep(80); }
    return NULL;
  }
  if (!strcmp(word, "drag") && n == 3 && a[2] >= 0 && a[2] < 3) {
    POINT p;
    GetCursorPos(&p);
    if (!mouse(DOWN[a[2]], 0)) return HELD;
    // Programs take it for a drag only when they see the mouse on its way.
    for (int i = 1; i <= 10; i++) { SetCursorPos(p.x + (a[0] - p.x) * i / 10, p.y + (a[1] - p.y) * i / 10); mouse(MOUSEEVENTF_MOVE, 0); Sleep(15); }
    return mouse(UP[a[2]], 0) ? NULL : HELD;
  }
  if (!strcmp(word, "scroll") && n == 3) {
    for (long i = 0; i < a[2]; i++) { if (!mouse(a[0] ? MOUSEEVENTF_HWHEEL : MOUSEEVENTF_WHEEL, a[1] * WHEEL_DELTA)) return HELD; Sleep(30); }
    return NULL;
  }
  if (!strcmp(word, "copy")) {
    // The keys of the shortcut may still be held. Control goes first, so that letting go of Alt opens no menu.
    const WORD held[] = { VK_MENU, VK_SHIFT, VK_LWIN, VK_RWIN };
    INPUT in[8];
    int k = 0;
    in[k++] = key(VK_CONTROL, 0, 0);
    for (int i = 0; i < 4; i++) if (GetAsyncKeyState(held[i]) & 0x8000) in[k++] = key(held[i], 0, KEYEVENTF_KEYUP);
    in[k++] = key('C', 0, 0); in[k++] = key('C', 0, KEYEVENTF_KEYUP); in[k++] = key(VK_CONTROL, 0, KEYEVENTF_KEYUP);
    return give(in, k) ? NULL : HELD;
  }
  if (!strcmp(word, "press") && n > 0 && n <= 8) {
    INPUT in[16];
    for (int i = 0; i < n; i++) { in[i] = key((WORD)a[i], 0, 0); in[2 * n - 1 - i] = key((WORD)a[i], 0, KEYEVENTF_KEYUP); }
    BOOL given = give(in, n);
    Sleep(30);
    return give(in + n, n) && given ? NULL : HELD;
  }
  return "Unknown command";
}

int main(void) {
  // Real pixels on every screen, whatever its scale. Missing before Windows 10 1703.
  BOOL (WINAPI *aware)(HANDLE) = (void *)GetProcAddress(GetModuleHandleW(L"user32.dll"), "SetProcessDpiAwarenessContext");
  if (!aware || !aware((HANDLE)-4)) SetProcessDPIAware();
  static char line[200000];
  while (fgets(line, sizeof line, stdin)) {
    line[strcspn(line, "\r\n")] = 0;
    const char *problem = run(line);
    if (problem) printf("error %s\n", problem); else puts("ok");
    fflush(stdout);
  }
  // Nothing stays quiet when Zeroth is gone.
  loud();
  return 0;
}
