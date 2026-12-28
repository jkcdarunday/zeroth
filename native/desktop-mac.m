// Windows on the desktop, mouse and keyboard, for src/main/desktopMac.ts. Reads one command per line, answers with lines
// and then "ok" or "error WHY". Needs the user's permission under Privacy & Security, Accessibility, which macOS gives to
// Zeroth as a whole. Built on a Mac by scripts/mac.sh.
#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>
#import <Carbon/Carbon.h>
#include <stdio.h>
#include <string.h>
#include <dlfcn.h>

// Not in the headers, but the only way from an element to the number of its window.
extern AXError _AXUIElementGetWindow(AXUIElementRef element, CGWindowID *id);

#define MENU_BAR 0xffffffff00ULL

static pid_t frontPid(void) {
  // NSWorkspace only learns of changes in a run loop, which this program does not have.
  [[NSRunLoop currentRunLoop] runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.01]];
  return NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier;
}
static NSArray *allWindows(void) { return CFBridgingRelease(CGWindowListCopyWindowInfo(kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements, kCGNullWindowID)); }
static CGRect frameOf(NSDictionary *w) { CGRect r = CGRectZero; CGRectMakeWithDictionaryRepresentation((__bridge CFDictionaryRef)w[(id)kCGWindowBounds], &r); return r; }
static id attribute(AXUIElementRef e, CFStringRef name) { CFTypeRef v = NULL; return AXUIElementCopyAttributeValue(e, name, &v) == kAXErrorSuccess ? CFBridgingRelease(v) : nil; }
static NSString *flat(NSString *s) { return [[(s ?: @"") componentsSeparatedByCharactersInSet:NSCharacterSet.controlCharacterSet] componentsJoinedByString:@" "]; }

static CGRect frameOfElement(id e) {
  id at = attribute((__bridge AXUIElementRef)e, kAXPositionAttribute), size = attribute((__bridge AXUIElementRef)e, kAXSizeAttribute);
  CGRect r = CGRectNull;
  if (at && size) { r = CGRectZero; AXValueGetValue((__bridge AXValueRef)at, kAXValueTypeCGPoint, &r.origin); AXValueGetValue((__bridge AXValueRef)size, kAXValueTypeCGSize, &r.size); }
  return r;
}

/** The menus of the program in front, without the Apple menu, which belongs to the system. */
static CGRect menuBar(pid_t pid) {
  id app = CFBridgingRelease(AXUIElementCreateApplication(pid)), bar = attribute((__bridge AXUIElementRef)app, kAXMenuBarAttribute);
  NSArray *items = bar ? attribute((__bridge AXUIElementRef)bar, kAXChildrenAttribute) : nil;
  CGRect all = CGRectNull;
  for (NSUInteger i = 1; i < items.count; i++) {
    CGRect r = frameOfElement(items[i]);
    if (r.size.width > 0) all = CGRectUnion(all, r);
  }
  return all;
}

/** The bar that is seen; the window of the Dock covers the whole screen. */
static CGRect dockBar(pid_t pid) {
  id app = CFBridgingRelease(AXUIElementCreateApplication(pid));
  NSArray *parts = attribute((__bridge AXUIElementRef)app, kAXChildrenAttribute);
  return parts.count ? frameOfElement(parts[0]) : CGRectNull;
}

static void show(unsigned long long id, int pid, CGRect r, int layer, NSString *app, NSString *title) {
  printf("%llu\t%d\t%d\t%d\t%d\t%d\t%d\t%s\t%s\n", id, pid, (int)r.origin.x, (int)r.origin.y, (int)r.size.width, (int)r.size.height, layer, flat(app).UTF8String, flat(title).UTF8String);
}
/** Topmost first. */
static void list(void) {
  pid_t front = frontPid();
  CGRect bar = menuBar(front);
  if (!CGRectIsNull(bar)) show(MENU_BAR, front, bar, 24, NSWorkspace.sharedWorkspace.frontmostApplication.localizedName, @"Menu bar");
  for (NSDictionary *w in allWindows()) {
    CGRect r = frameOf(w);
    NSString *app = w[(id)kCGWindowOwnerName];
    // The menu bar and the frames that the system draws.
    if ([app isEqual:@"Window Server"] || r.size.width < 4 || r.size.height < 4 || [w[(id)kCGWindowAlpha] doubleValue] == 0) continue;
    int layer = [w[(id)kCGWindowLayer] intValue];
    // Widgets on the desktop.
    if (layer < 0) continue;
    if ([app isEqual:@"Dock"] && layer > 0) { r = dockBar([w[(id)kCGWindowOwnerPID] intValue]); if (CGRectIsNull(r)) continue; }
    show([w[(id)kCGWindowNumber] unsignedLongLongValue], [w[(id)kCGWindowOwnerPID] intValue], r, layer, app, w[(id)kCGWindowName]);
  }
}
static NSDictionary *windowOf(unsigned long long id) { for (NSDictionary *w in allWindows()) if ([w[(__bridge NSString *)kCGWindowNumber] unsignedLongLongValue] == id) return w; return nil; }

static unsigned long long active(void) {
  pid_t pid = frontPid();
  id app = CFBridgingRelease(AXUIElementCreateApplication(pid)), focused = attribute((__bridge AXUIElementRef)app, kAXFocusedWindowAttribute);
  CGWindowID number = 0;
  if (focused && _AXUIElementGetWindow((__bridge AXUIElementRef)focused, &number) == kAXErrorSuccess && number) return number;
  for (NSDictionary *w in allWindows()) if ([w[(id)kCGWindowOwnerPID] intValue] == pid && [w[(id)kCGWindowLayer] intValue] == 0) return [w[(id)kCGWindowNumber] unsignedLongLongValue];
  return 0;
}
static const char *activate(unsigned long long wanted) {
  if (wanted == MENU_BAR) return NULL;
  NSDictionary *w = windowOf(wanted);
  if (!w) return "There is no such window.";
  pid_t pid = [w[(id)kCGWindowOwnerPID] intValue];
  // Menus and the like close when anything is brought to the front.
  if ([w[(id)kCGWindowLayer] intValue] != 0 && frontPid() == pid) return NULL;
  id app = CFBridgingRelease(AXUIElementCreateApplication(pid));
  for (id each in (NSArray *)attribute((__bridge AXUIElementRef)app, kAXWindowsAttribute)) {
    CGWindowID number = 0;
    if (_AXUIElementGetWindow((__bridge AXUIElementRef)each, &number) != kAXErrorSuccess || number != wanted) continue;
    AXUIElementSetAttributeValue((__bridge AXUIElementRef)each, kAXMainAttribute, kCFBooleanTrue);
    AXUIElementPerformAction((__bridge AXUIElementRef)each, kAXRaiseAction);
  }
  AXUIElementSetAttributeValue((__bridge AXUIElementRef)app, kAXFrontmostAttribute, kCFBooleanTrue);
  [[NSRunningApplication runningApplicationWithProcessIdentifier:pid] activateWithOptions:0];
  for (int i = 0; i < 40 && active() != wanted; i++) usleep(25000);
  return NULL;
}

static CGPoint mouse(void) { CGEventRef e = CGEventCreate(NULL); CGPoint p = CGEventGetLocation(e); CFRelease(e); return p; }
/** The program that gets the events, or 0 for whatever the user has in front. */
static pid_t only;
static void post(CGEventRef e) { if (only) CGEventPostToPid(only, e); else CGEventPost(kCGHIDEventTap, e); CFRelease(e); usleep(12000); }
static const CGEventType DOWN[] = { kCGEventLeftMouseDown, kCGEventOtherMouseDown, kCGEventRightMouseDown }, UP[] = { kCGEventLeftMouseUp, kCGEventOtherMouseUp, kCGEventRightMouseUp }, DRAG[] = { kCGEventLeftMouseDragged, kCGEventOtherMouseDragged, kCGEventRightMouseDragged };
static const CGMouseButton BUTTON[] = { kCGMouseButtonLeft, kCGMouseButtonCenter, kCGMouseButtonRight };
static void button(CGEventType type, CGPoint p, int which, int count) {
  CGEventRef e = CGEventCreateMouseEvent(NULL, type, p, BUTTON[which]);
  CGEventSetIntegerValueField(e, kCGMouseEventClickState, count);
  // Whatever the user holds down is not meant for this.
  CGEventSetFlags(e, 0);
  post(e);
}
static void key(CGKeyCode code, CGEventFlags flags, const UniChar *text, int length) {
  for (int down = 1; down >= 0; down--) {
    CGEventRef e = CGEventCreateKeyboardEvent(NULL, code, down);
    CGEventSetFlags(e, flags);
    if (length) CGEventKeyboardSetUnicodeString(e, length, text);
    post(e);
  }
}

/** The key that gives this letter on the user's own keyboard, or the one at its place on an American one. */
static CGKeyCode keyFor(UniChar wanted, CGKeyCode american, CGEventFlags flags) {
  TISInputSourceRef source = TISCopyCurrentKeyboardLayoutInputSource();
  CFDataRef data = source ? TISGetInputSourceProperty(source, kTISPropertyUnicodeKeyLayoutData) : NULL;
  CGKeyCode found = american;
  // Some layouts change while Command is held.
  UInt32 held = flags & kCGEventFlagMaskCommand ? (cmdKey >> 8) & 0xff : 0;
  for (int i = -1; data && i < 128; i++) {
    CGKeyCode code = i < 0 ? american : (CGKeyCode)i;
    // The number pad comes last in usefulness, and some programs tell it apart.
    if (code >= 65 && code <= 92) continue;
    UInt32 dead = 0;
    UniChar text[4];
    UniCharCount n = 0;
    if (UCKeyTranslate((const UCKeyboardLayout *)CFDataGetBytePtr(data), code, kUCKeyActionDown, held, LMGetKbdType(), kUCKeyTranslateNoDeadKeysMask, &dead, 4, &n, text) == noErr && n == 1 && text[0] == wanted) { found = code; break; }
  }
  if (source) CFRelease(source);
  return found;
}

// --- Programs in the background: nothing here moves the mouse or changes which window is in front. ---

static BOOL can(AXUIElementRef e, CFStringRef name) { Boolean yes = false; return AXUIElementIsAttributeSettable(e, name, &yes) == kAXErrorSuccess && yes; }
static BOOL offers(AXUIElementRef e, CFStringRef action) { CFArrayRef names = NULL; if (AXUIElementCopyActionNames(e, &names) != kAXErrorSuccess || !names) return NO; BOOL has = [(__bridge NSArray *)names containsObject:(__bridge id)action]; CFRelease(names); return has; }
static id program(pid_t pid) { id app = CFBridgingRelease(AXUIElementCreateApplication(pid)); AXUIElementSetMessagingTimeout((__bridge AXUIElementRef)app, 2); return app; }
/** Has the window take the keys of its program, without bringing it to the front. */
static void choose(pid_t pid, unsigned long long wanted) {
  for (id each in (NSArray *)attribute((__bridge AXUIElementRef)program(pid), kAXWindowsAttribute)) {
    CGWindowID number = 0;
    if (_AXUIElementGetWindow((__bridge AXUIElementRef)each, &number) == kAXErrorSuccess && number == wanted) AXUIElementSetAttributeValue((__bridge AXUIElementRef)each, kAXMainAttribute, kCFBooleanTrue);
  }
}
/** Tells a program that it is active, or no longer is. The user's window stays in front and keeps the keyboard. Many menus are off otherwise. */
static void pretend(pid_t pid, unsigned long long window, BOOL on) {
  static OSStatus (*tell)(ProcessSerialNumber *, uint8_t *);
  static OSStatus (*number)(pid_t, ProcessSerialNumber *);
  // Neither is in the headers any more; without them, menus that are off stay off.
  if (!tell) tell = dlsym(dlopen("/System/Library/PrivateFrameworks/SkyLight.framework/SkyLight", RTLD_LAZY), "SLPSPostEventRecordTo");
  if (!number) number = dlsym(RTLD_DEFAULT, "GetProcessForPID");
  ProcessSerialNumber to;
  if (!tell || !number || number(pid, &to) != noErr) return;
  uint8_t record[0xf8] = {0};
  uint32_t id = (uint32_t)window;
  record[0x04] = 0xf8; record[0x08] = 0x0d; record[0x8a] = on ? 1 : 2;
  memcpy(record + 0x3c, &id, sizeof id);
  tell(&to, record);
}
static void mouseIn(NSDictionary *w, NSEventType type, CGPoint p, int count) {
  CGRect r = frameOf(w);
  NSInteger number = [w[(id)kCGWindowNumber] integerValue];
  NSEvent *made = [NSEvent mouseEventWithType:type location:NSMakePoint(p.x - r.origin.x, r.size.height - (p.y - r.origin.y)) modifierFlags:0 timestamp:NSProcessInfo.processInfo.systemUptime windowNumber:number context:nil eventNumber:0 clickCount:count pressure:1];
  CGEventRef e = CGEventCreateCopy(made.CGEvent);
  CGEventSetLocation(e, p);
  CGEventSetIntegerValueField(e, kCGMouseEventWindowUnderMousePointer, number);
  CGEventSetIntegerValueField(e, kCGMouseEventWindowUnderMousePointerThatCanHandleThisEvent, number);
  post(e);
}
static void clickIn(NSDictionary *w, CGPoint p, int which, int times) {
  id app = program(only);
  AXUIElementRef hit = NULL;
  // Browsers only start to describe their pages when somebody asks.
  for (int i = 0; which == 0 && times == 1 && !hit && i < 5; i++) { if (i) usleep(200000); AXUIElementCopyElementAtPosition((__bridge AXUIElementRef)app, p.x, p.y, &hit); }
  if (hit) {
    id e = CFBridgingRelease(hit);
    for (int up = 0; e && up < 3; up++, e = attribute((__bridge AXUIElementRef)e, kAXParentAttribute)) {
      AXUIElementRef x = (__bridge AXUIElementRef)e;
      NSString *role = attribute(x, kAXRoleAttribute);

      if ([role isEqual:NSAccessibilityWindowRole]) break;
      if (offers(x, kAXPressAction)) { AXUIElementPerformAction(x, kAXPressAction); return; }
      if ([role isEqual:NSAccessibilityRowRole] && can(x, kAXSelectedAttribute)) { AXUIElementSetAttributeValue(x, kAXSelectedAttribute, kCFBooleanTrue); return; }
      if (([role isEqual:NSAccessibilityTextFieldRole] || [role isEqual:NSAccessibilityTextAreaRole] || [role isEqual:NSAccessibilityComboBoxRole]) && can(x, kAXFocusedAttribute)) { AXUIElementSetAttributeValue(x, kAXFocusedAttribute, kCFBooleanTrue); break; }
    }
  }
  static const NSEventType down[] = { NSEventTypeLeftMouseDown, NSEventTypeOtherMouseDown, NSEventTypeRightMouseDown }, up[] = { NSEventTypeLeftMouseUp, NSEventTypeOtherMouseUp, NSEventTypeRightMouseUp };
  for (int i = 1; i <= times; i++) { mouseIn(w, down[which], p, i); mouseIn(w, up[which], p, i); }
}
/** Moves the scroll bar at a point. False where there is none to move. */
static BOOL scrollIn(CGPoint p, BOOL sideways, int lines) {
  AXUIElementRef hit = NULL;
  if (AXUIElementCopyElementAtPosition((__bridge AXUIElementRef)program(only), p.x, p.y, &hit) != kAXErrorSuccess || !hit) return NO;
  id e = CFBridgingRelease(hit), inside = nil;
  for (int up = 0; e && up < 40; up++, inside = e, e = attribute((__bridge AXUIElementRef)e, kAXParentAttribute)) {
    id bar = attribute((__bridge AXUIElementRef)e, sideways ? kAXHorizontalScrollBarAttribute : kAXVerticalScrollBarAttribute);
    if (!bar) continue;
    id value = attribute((__bridge AXUIElementRef)bar, kAXValueAttribute);
    CGRect seen = frameOfElement(e), all = inside ? frameOfElement(inside) : CGRectNull;
    if (![value isKindOfClass:NSNumber.class] || !can((__bridge AXUIElementRef)bar, kAXValueAttribute)) return NO;
    double hidden = sideways ? all.size.width - seen.size.width : all.size.height - seen.size.height, by = hidden > 1 ? lines * 14.0 / hidden : lines * 0.02;
    return AXUIElementSetAttributeValue((__bridge AXUIElementRef)bar, kAXValueAttribute, (__bridge CFNumberRef)@(fmin(1, fmax(0, [value doubleValue] + by)))) == kAXErrorSuccess;
  }
  return NO;
}
static void dragIn(NSDictionary *w, CGPoint from, CGPoint to) {
  mouseIn(w, NSEventTypeLeftMouseDown, from, 1);
  for (int i = 1; i <= 20; i++) mouseIn(w, NSEventTypeLeftMouseDragged, CGPointMake(from.x + (to.x - from.x) * i / 20, from.y + (to.y - from.y) * i / 20), 1);
  mouseIn(w, NSEventTypeLeftMouseUp, to, 1);
}
/** Puts text where the cursor of the program is. False where the program does not take it that way. */
static BOOL insert(NSString *text) {
  id e = attribute((__bridge AXUIElementRef)program(only), kAXFocusedUIElementAttribute);
  if (!e) return NO;
  AXUIElementRef x = (__bridge AXUIElementRef)e;
  if (!can(x, kAXSelectedTextAttribute) || ([text containsString:@"\n"] && ![attribute(x, kAXRoleAttribute) isEqual:NSAccessibilityTextAreaRole])) return NO;
  id before = attribute(x, kAXValueAttribute);
  if (AXUIElementSetAttributeValue(x, kAXSelectedTextAttribute, (__bridge CFStringRef)text) != kAXErrorSuccess) return NO;
  // Some say yes and do nothing.
  usleep(50000);
  id after = attribute(x, kAXValueAttribute);
  return ![before isKindOfClass:NSString.class] || ![before isEqual:after];
}
/** Chooses what a shortcut stands for in the menus of the program. */
static BOOL chooseMenu(UniChar letter, CGEventFlags flags) {
  id bar = attribute((__bridge AXUIElementRef)program(only), kAXMenuBarAttribute);
  int held = (flags & kCGEventFlagMaskShift ? 1 : 0) | (flags & kCGEventFlagMaskAlternate ? 2 : 0) | (flags & kCGEventFlagMaskControl ? 4 : 0);
  NSString *wanted = [NSString stringWithCharacters:&letter length:1].uppercaseString;
  NSMutableArray *open = bar ? [NSMutableArray arrayWithObject:bar] : nil;
  for (int seen = 0; open.count && seen < 3000; seen++) {
    id e = open[0];
    [open removeObjectAtIndex:0];
    AXUIElementRef x = (__bridge AXUIElementRef)e;
    NSString *is = attribute(x, kAXMenuItemCmdCharAttribute);
    if (is.length && [is.uppercaseString isEqual:wanted] && [attribute(x, kAXMenuItemCmdModifiersAttribute) intValue] == held) {
      AXError r = AXUIElementPerformAction(x, kAXPressAction);
      return r == kAXErrorSuccess || r == kAXErrorCannotComplete;
    }
    [open addObjectsFromArray:attribute(x, kAXChildrenAttribute) ?: @[]];
  }
  return NO;
}

/** What went wrong, or nothing. */
static const char *run(char *line) {
  char *word = strtok(line, " ");
  if (!word) return "Unknown command";
  if (!strcmp(word, "trusted")) {
    BOOL ask = strtok(NULL, " ") != NULL;
    printf("%d\n", AXIsProcessTrustedWithOptions((__bridge CFDictionaryRef)@{ (__bridge id)kAXTrustedCheckOptionPrompt: @(ask) }));
    return NULL;
  }
  if (!strcmp(word, "screen")) { printf("%d\n", strtok(NULL, " ") ? CGRequestScreenCaptureAccess() : CGPreflightScreenCaptureAccess()); return NULL; }
  if (!strcmp(word, "list")) { list(); return NULL; }
  if (!strcmp(word, "active")) { printf("%llu\n", active()); return NULL; }
  if (!strcmp(word, "under")) {
    CGPoint p = mouse();
    id all = CFBridgingRelease(AXUIElementCreateSystemWide());
    AXUIElementRef hit = NULL;
    pid_t pid = 0;
    if (AXUIElementCopyElementAtPosition((__bridge AXUIElementRef)all, p.x, p.y, &hit) == kAXErrorSuccess) { AXUIElementGetPid(hit, &pid); CFRelease(hit); }
    if (pid) printf("%d\t%s\n", pid, flat([NSRunningApplication runningApplicationWithProcessIdentifier:pid].localizedName).UTF8String);
    return NULL;
  }
  if (!AXIsProcessTrusted()) return "macOS does not let Zeroth use the mouse and keyboard yet. The user has to switch it on in System Settings, Privacy & Security, Accessibility.";
  only = 0;
  NSDictionary *in = nil;
  // "in WINDOW" before a command: for that window alone, wherever it is.
  if (!strcmp(word, "in")) {
    char *number = strtok(NULL, " ");
    in = number ? windowOf(strtoull(number, NULL, 10)) : nil;
    word = strtok(NULL, " ");
    if (!in || !word) return "There is no such window.";
    only = [in[(id)kCGWindowOwnerPID] intValue];
    choose(only, [in[(__bridge NSString *)kCGWindowNumber] unsignedLongLongValue]);
  }
  if (!strcmp(word, "type")) {
    char *hex = strtok(NULL, " ");
    if (in && hex) {
      NSMutableString *all = [NSMutableString string];
      for (size_t i = 0; i + 4 <= strlen(hex); i += 4) { char four[5] = {0}; memcpy(four, hex + i, 4); UniChar c = (UniChar)strtoul(four, NULL, 16); [all appendString:[NSString stringWithCharacters:&c length:1]]; }
      if (insert(all)) return NULL;
    }
    UniChar part[16];
    int n = 0;
    for (size_t i = 0; hex && i + 4 <= strlen(hex); i += 4) {
      char four[5] = {0};
      memcpy(four, hex + i, 4);
      UniChar c = (UniChar)strtoul(four, NULL, 16);
      BOOL own = c == '\n' || c == '\t';
      if (own || n >= 15) { if (n && !(n >= 15 && c >= 0xDC00 && c <= 0xDFFF)) { key(0, 0, part, n); n = 0; } }
      if (own) key(c == '\n' ? 36 : 48, 0, NULL, 0); else part[n++] = c;
      if (n == 16) { key(0, 0, part, n); n = 0; }
    }
    if (n) key(0, 0, part, n);
    return NULL;
  }
  long long a[8];
  int n = 0;
  for (char *s; n < 8 && (s = strtok(NULL, " "));) a[n++] = strtoll(s, NULL, 10);
  if (in && !strcmp(word, "click") && n == 4 && a[2] >= 0 && a[2] < 3) { clickIn(in, CGPointMake(a[0], a[1]), (int)a[2], a[3] > 2 ? 3 : (int)a[3]); return NULL; }
  if (in && !strcmp(word, "drag") && n == 4) { dragIn(in, CGPointMake(a[0], a[1]), CGPointMake(a[2], a[3])); return NULL; }
  if (in && !strcmp(word, "scroll") && n == 5) {
    // Up and right are positive here, but a bar grows downwards.
    if (scrollIn(CGPointMake(a[0], a[1]), a[2] != 0, (int)(a[2] ? a[3] : -a[3]) * 3 * (int)(a[4] < 50 ? a[4] : 50))) return NULL;
    for (long long i = 0; i < a[4] && i < 50; i++) {
      int by = (int)a[3] * 3;
      CGEventRef e = CGEventCreateScrollWheelEvent(NULL, kCGScrollEventUnitLine, 2, a[2] ? 0 : by, a[2] ? -by : 0);
      CGEventSetLocation(e, CGPointMake(a[0], a[1]));
      long long number = [in[(id)kCGWindowNumber] longLongValue];
      CGEventSetIntegerValueField(e, kCGMouseEventWindowUnderMousePointer, number);
      CGEventSetIntegerValueField(e, kCGMouseEventWindowUnderMousePointerThatCanHandleThisEvent, number);
      post(e);
    }
    return NULL;
  }
  if (in && !strcmp(word, "press") && n == 3 && (a[1] & kCGEventFlagMaskCommand)) {
    BOOL behind = frontPid() != only;
    unsigned long long window = [in[(id)kCGWindowNumber] unsignedLongLongValue];
    if (behind) { pretend(only, window, YES); usleep(150000); }
    BOOL done = chooseMenu((UniChar)a[2], (CGEventFlags)a[1]);
    if (!done) key(keyFor((UniChar)a[2], (CGKeyCode)a[0], (CGEventFlags)a[1]), (CGEventFlags)a[1], NULL, 0);
    if (behind) { usleep(300000); pretend(only, window, NO); }
    return NULL;
  }
  if (in && strcmp(word, "press")) return "Unknown command";
  if (!strcmp(word, "activate") && n == 1) return activate((unsigned long long)a[0]);
  if (!strcmp(word, "move") && n == 2) {
    CGEventRef e = CGEventCreateMouseEvent(NULL, kCGEventMouseMoved, CGPointMake(a[0], a[1]), kCGMouseButtonLeft);
    CGEventSetFlags(e, 0); post(e); usleep(30000);
    return NULL;
  }
  if (!strcmp(word, "click") && n == 2 && a[0] >= 0 && a[0] < 3) {
    CGPoint p = mouse();
    for (int i = 1; i <= a[1] && i <= 3; i++) { button(DOWN[a[0]], p, (int)a[0], i); button(UP[a[0]], p, (int)a[0], i); }
    return NULL;
  }
  if (!strcmp(word, "drag") && n == 3 && a[2] >= 0 && a[2] < 3) {
    CGPoint from = mouse(), to = CGPointMake(a[0], a[1]);
    int b = (int)a[2];
    button(DOWN[b], from, b, 1);
    for (int i = 1; i <= 20; i++) button(DRAG[b], CGPointMake(from.x + (to.x - from.x) * i / 20, from.y + (to.y - from.y) * i / 20), b, 1);
    button(UP[b], to, b, 1);
    return NULL;
  }
  if (!strcmp(word, "scroll") && n == 3) {
    for (long long i = 0; i < a[2] && i < 50; i++) { int by = (int)a[1] * 3; post(CGEventCreateScrollWheelEvent(NULL, kCGScrollEventUnitLine, 2, a[0] ? 0 : by, a[0] ? -by : 0)); }
    return NULL;
  }
  // The key first, then what is held down with it, as the bits of CGEventFlags, then the letter that is meant, if any.
  if (!strcmp(word, "press") && (n == 2 || n == 3)) { key(n == 3 ? keyFor((UniChar)a[2], (CGKeyCode)a[0], (CGEventFlags)a[1]) : (CGKeyCode)a[0], (CGEventFlags)a[1], NULL, 0); return NULL; }
  return "Unknown command";
}

int main(void) {
  static char line[65536];
  setvbuf(stdout, NULL, _IOFBF, 65536);
  while (fgets(line, sizeof line, stdin)) @autoreleasepool {
    line[strcspn(line, "\r\n")] = 0;
    const char *problem = run(line);
    if (problem) printf("error %s\n", problem); else puts("ok");
    fflush(stdout);
  }
  return 0;
}
