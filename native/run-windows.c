// Runs a command so that ending this program ends everything the command started: zeroth-run.exe PROGRAM ARGS...
// Windows forgets who started whom once a program in between has ended, which Git Bash makes happen all the time. A job
// does not forget. Built by scripts/native.sh.
//
// With --sandbox before the program, the command may write only where it is told to:
//   zeroth-run.exe --sandbox --write DIR --keep DIR --temp DIR -- PROGRAM ARGS...
// It gets the user's token, but restricted for writing: Windows then lets it change something only if one of a few
// extra names may, too. Each folder has such a name, made from its path, and an entry for it in its list of rights.
// "keep" stays read-only inside a folder that can be written. Reading and the network are not held back.
//
// With --terminal COLUMNSxROWS -- PROGRAM ARGS... the program gets a terminal of its own. What comes in is then a row of
// parcels: a letter, four bytes with the length (lowest first), and the content. "d" is typed text, "r" a new size in the
// same form as above. Used on computers reached over SSH, where node-pty is missing.
#define UNICODE
#define _WIN32_WINNT 0x0A00
#define NTDDI_VERSION 0x0A000006
#include <windows.h>
#include <aclapi.h>
#include <sddl.h>
#include <stdio.h>

#define MOST 24
#define RIGHTS (FILE_GENERIC_READ | FILE_GENERIC_WRITE | FILE_GENERIC_EXECUTE | DELETE | FILE_DELETE_CHILD)

static int fail(const char *what) {
  fprintf(stderr, "zeroth-run: %s failed (%lu)\n", what, GetLastError());
  return 126;
}

/** Takes one word off the command line, which is quoted the way Windows programs do it. Paths hold no quotes. */
static wchar_t *word(wchar_t **s) {
  wchar_t *from = *s, *to;
  if (*from == L'"') { from++; for (to = from; *to && *to != L'"'; to++) {} }
  else for (to = from; *to && *to != L' ' && *to != L'\t'; to++) {}
  wchar_t *next = to;
  if (*next) { next++; if (*to == L'"') while (*next && *next != L' ' && *next != L'\t') next++; }
  *to = 0;
  while (*next == L' ' || *next == L'\t') next++;
  *s = next;
  return from;
}
/** The command line without our own name, passed on as it is, so nothing is quoted twice. */
static wchar_t *rest(wchar_t *s) {
  if (*s == L'"') { for (s++; *s && *s != L'"'; s++) {} if (*s) s++; }
  else while (*s && *s != L' ' && *s != L'\t') s++;
  while (*s == L' ' || *s == L'\t') s++;
  return s;
}

/** The name of a folder: the same for the same path, and nobody's account. */
static PSID nameOf(const wchar_t *dir) {
  wchar_t full[MAX_PATH * 4];
  DWORD n = GetFullPathNameW(dir, MAX_PATH * 4, full, NULL);
  if (!n || n >= MAX_PATH * 4) return NULL;
  CharLowerBuffW(full, n);
  while (n > 3 && full[n - 1] == L'\\') full[--n] = 0;
  DWORD part[4] = {2166136261u, 3339675911u, 1099511628u, 4027449413u};
  for (int k = 0; k < 4; k++) for (DWORD i = 0; i < n; i++) part[k] = (part[k] ^ (full[i] + k * 31u)) * 16777619u;
  SID_IDENTIFIER_AUTHORITY nt = SECURITY_NT_AUTHORITY;
  PSID sid = NULL;
  AllocateAndInitializeSid(&nt, 6, 21, 0x68617264, part[0], part[1], part[2], part[3] | 0x40000000, 0, 0, &sid);
  return sid;
}

/** Adds an entry for a name to the rights of a folder and all in it, unless it is there. */
static BOOL grant(wchar_t *dir, PSID who, ACCESS_MODE mode, DWORD rights) {
  PACL old = NULL, fresh = NULL;
  PSECURITY_DESCRIPTOR held = NULL;
  DWORD error = GetNamedSecurityInfoW(dir, SE_FILE_OBJECT, DACL_SECURITY_INFORMATION, NULL, NULL, &old, NULL, &held);
  if (error) { SetLastError(error); return FALSE; }
  for (DWORD i = 0; old && i < old->AceCount; i++) {
    ACE_HEADER *ace;
    if (!GetAce(old, i, (void **)&ace) || ace->AceFlags & INHERITED_ACE) continue;
    if (ace->AceType != (mode == DENY_ACCESS ? ACCESS_DENIED_ACE_TYPE : ACCESS_ALLOWED_ACE_TYPE)) continue;
    if (EqualSid(&((ACCESS_ALLOWED_ACE *)ace)->SidStart, who)) { LocalFree(held); return TRUE; }
  }
  EXPLICIT_ACCESSW entry = { .grfAccessPermissions = rights, .grfAccessMode = mode, .grfInheritance = SUB_CONTAINERS_AND_OBJECTS_INHERIT, .Trustee = { .TrusteeForm = TRUSTEE_IS_SID, .TrusteeType = TRUSTEE_IS_UNKNOWN, .ptstrName = (LPWSTR)who } };
  error = SetEntriesInAclW(1, &entry, old, &fresh);
  if (!error) error = SetNamedSecurityInfoW(dir, SE_FILE_OBJECT, DACL_SECURITY_INFORMATION, NULL, NULL, fresh, NULL);
  LocalFree(held);
  LocalFree(fresh);
  SetLastError(error);
  return !error;
}

static HANDLE restricted(PSID *names, int count) {
  HANDLE own, token = NULL;
  if (!OpenProcessToken(GetCurrentProcess(), TOKEN_ALL_ACCESS, &own)) return NULL;
  static BYTE groups[65536], user[1024];
  DWORD size;
  if (!GetTokenInformation(own, TokenGroups, groups, sizeof groups, &size) || !GetTokenInformation(own, TokenUser, user, sizeof user, &size)) return NULL;
  PSID session = NULL, everyone = NULL, self = ((TOKEN_USER *)user)->User.Sid, system = NULL;
  TOKEN_GROUPS *g = (TOKEN_GROUPS *)groups;
  for (DWORD i = 0; i < g->GroupCount; i++) if ((g->Groups[i].Attributes & SE_GROUP_LOGON_ID) == SE_GROUP_LOGON_ID) session = g->Groups[i].Sid;
  ConvertStringSidToSidW(L"S-1-1-0", &everyone);
  ConvertStringSidToSidW(L"S-1-5-18", &system);
  // Without these two it could not even use its own windows, pipes and shared memory.
  SID_AND_ATTRIBUTES also[MOST + 2];
  DWORD n = 0;
  for (int i = 0; i < count; i++) also[n++] = (SID_AND_ATTRIBUTES){ names[i], 0 };
  also[n++] = (SID_AND_ATTRIBUTES){ everyone, 0 };
  if (session) also[n++] = (SID_AND_ATTRIBUTES){ session, 0 };
  if (!CreateRestrictedToken(own, DISABLE_MAX_PRIVILEGE | LUA_TOKEN | WRITE_RESTRICTED, 0, NULL, 0, NULL, n, also, &token)) return NULL;
  // What it makes and shares between its own programs belongs to this session as well.
  EXPLICIT_ACCESSW who[3];
  PSID mine[3] = { self, system, session ? session : self };
  for (int i = 0; i < 3; i++) who[i] = (EXPLICIT_ACCESSW){ .grfAccessPermissions = GENERIC_ALL, .grfAccessMode = GRANT_ACCESS, .Trustee = { .TrusteeForm = TRUSTEE_IS_SID, .ptstrName = (LPWSTR)mine[i] } };
  TOKEN_DEFAULT_DACL usual = {0};
  if (!SetEntriesInAclW(3, who, NULL, &usual.DefaultDacl)) SetTokenInformation(token, TokenDefaultDacl, &usual, sizeof usual);
  return token;
}

static HPCON console;
static CRITICAL_SECTION guard;
static BOOL copyAll(HANDLE from, void *to, DWORD want) {
  for (DWORD n, have = 0; have < want; have += n) if (!ReadFile(from, (char *)to + have, want - have, &n, NULL) || !n) return FALSE;
  return TRUE;
}
static DWORD WINAPI showing(void *from) {
  char some[16384];
  // Read to the end even when nobody listens any more, or closing the terminal would wait for ever.
  for (DWORD n, m; ReadFile(from, some, sizeof some, &n, NULL) && n;) WriteFile(GetStdHandle(STD_OUTPUT_HANDLE), some, n, &m, NULL);
  return 0;
}
static void closeConsole(void) {
  EnterCriticalSection(&guard);
  HPCON c = console;
  console = NULL;
  LeaveCriticalSection(&guard);
  if (c) ClosePseudoConsole(c);
}
static DWORD WINAPI typing(void *to) {
  HANDLE in = GetStdHandle(STD_INPUT_HANDLE);
  unsigned char head[5], some[4096];
  while (copyAll(in, head, 5)) {
    DWORD left = head[1] | head[2] << 8 | head[3] << 16 | (DWORD)head[4] << 24, n;
    while (left) {
      DWORD part = left < sizeof some - 1 ? left : sizeof some - 1;
      if (!copyAll(in, some, part)) goto over;
      left -= part;
      some[part] = 0;
      int wide, high;
      if (head[0] == 'd') WriteFile(to, some, part, &n, NULL);
      else if (sscanf((char *)some, "%dx%d", &wide, &high) == 2 && wide > 0 && high > 0 && wide < 10000 && high < 10000) {
        EnterCriticalSection(&guard);
        if (console) ResizePseudoConsole(console, (COORD){ (SHORT)wide, (SHORT)high });
        LeaveCriticalSection(&guard);
      }
    }
  }
over:
  // The other side is gone, so the program goes too.
  closeConsole();
  return 0;
}
static int terminal(wchar_t *line) {
  int wide = 100, high = 30;
  word(&line);
  swscanf(word(&line), L"%dx%d", &wide, &high);
  if (wcscmp(word(&line), L"--")) return fail("reading the size");
  HANDLE inRead, inWrite, outRead, outWrite, job = CreateJobObjectW(NULL, NULL), show;
  if (!job || !CreatePipe(&inRead, &inWrite, NULL, 0) || !CreatePipe(&outRead, &outWrite, NULL, 0)) return fail("CreatePipe");
  JOBOBJECT_EXTENDED_LIMIT_INFORMATION limit = {0};
  limit.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
  SetInformationJobObject(job, JobObjectExtendedLimitInformation, &limit, sizeof limit);
  InitializeCriticalSection(&guard);
  if (FAILED(CreatePseudoConsole((COORD){ (SHORT)wide, (SHORT)high }, inRead, outWrite, 0, &console))) return fail("CreatePseudoConsole");
  CloseHandle(inRead);
  CloseHandle(outWrite);
  SIZE_T size = 0;
  InitializeProcThreadAttributeList(NULL, 1, 0, &size);
  // The empty standard handles keep the program from taking ours instead of the terminal.
  STARTUPINFOEXW start = { .StartupInfo = { .cb = sizeof start, .dwFlags = STARTF_USESTDHANDLES }, .lpAttributeList = malloc(size) };
  if (!start.lpAttributeList || !InitializeProcThreadAttributeList(start.lpAttributeList, 1, 0, &size) || !UpdateProcThreadAttribute(start.lpAttributeList, 0, PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE, console, sizeof console, NULL, NULL)) return fail("UpdateProcThreadAttribute");
  PROCESS_INFORMATION child;
  if (!CreateProcessW(NULL, line, NULL, NULL, FALSE, EXTENDED_STARTUPINFO_PRESENT | CREATE_SUSPENDED, NULL, NULL, &start.StartupInfo, &child)) return fail("CreateProcess");
  AssignProcessToJobObject(job, child.hProcess);
  show = CreateThread(NULL, 0, showing, outRead, 0, NULL);
  CreateThread(NULL, 0, typing, inWrite, 0, NULL);
  ResumeThread(child.hThread);
  WaitForSingleObject(child.hProcess, INFINITE);
  DWORD code = 1;
  GetExitCodeProcess(child.hProcess, &code);
  closeConsole();
  WaitForSingleObject(show, 3000);
  ExitProcess(code);
}

int main(void) {
  wchar_t *line = rest(GetCommandLineW());
  if (!wcsncmp(line, L"--terminal ", 11)) return terminal(line);
  HANDLE token = NULL;
  if (!wcsncmp(line, L"--sandbox ", 10)) {
    PSID names[MOST];
    int count = 0;
    word(&line);
    for (;;) {
      wchar_t *what = word(&line);
      if (!wcscmp(what, L"--") || !*what) break;
      wchar_t *dir = word(&line);
      if (!wcscmp(what, L"--keep")) {
        // Refused to every folder's name so far, since a folder can lie in another.
        for (int i = 0; i < count; i++) if (!grant(dir, names[i], DENY_ACCESS, FILE_WRITE_DATA | FILE_APPEND_DATA | FILE_WRITE_EA | FILE_WRITE_ATTRIBUTES | FILE_DELETE_CHILD | DELETE | WRITE_DAC | WRITE_OWNER)) return fail("protecting a folder");
        continue;
      }
      if (count == MOST) break;
      BOOL temp = !wcscmp(what, L"--temp");
      if (temp) { CreateDirectoryW(dir, NULL); SetEnvironmentVariableW(L"TEMP", dir); SetEnvironmentVariableW(L"TMP", dir); SetEnvironmentVariableW(L"TMPDIR", dir); }
      if (!(names[count] = nameOf(dir))) return fail("naming a folder");
      if (!grant(dir, names[count++], GRANT_ACCESS, RIGHTS)) return fail("opening a folder for writing");
    }
    if (!(token = restricted(names, count))) return fail("CreateRestrictedToken");
  }
  HANDLE job = CreateJobObjectW(NULL, NULL);
  if (!job) return fail("CreateJobObject");
  JOBOBJECT_EXTENDED_LIMIT_INFORMATION limit = {0};
  limit.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
  if (!SetInformationJobObject(job, JobObjectExtendedLimitInformation, &limit, sizeof limit)) return fail("SetInformationJobObject");
  if (token) {
    // Neither the clipboard nor the windows of other programs.
    JOBOBJECT_BASIC_UI_RESTRICTIONS ui = { JOB_OBJECT_UILIMIT_READCLIPBOARD | JOB_OBJECT_UILIMIT_WRITECLIPBOARD | JOB_OBJECT_UILIMIT_HANDLES | JOB_OBJECT_UILIMIT_GLOBALATOMS | JOB_OBJECT_UILIMIT_SYSTEMPARAMETERS | JOB_OBJECT_UILIMIT_DISPLAYSETTINGS | JOB_OBJECT_UILIMIT_EXITWINDOWS | JOB_OBJECT_UILIMIT_DESKTOP };
    SetInformationJobObject(job, JobObjectBasicUIRestrictions, &ui, sizeof ui);
  }
  STARTUPINFOW start = { .cb = sizeof start, .dwFlags = STARTF_USESTDHANDLES, .hStdInput = GetStdHandle(STD_INPUT_HANDLE), .hStdOutput = GetStdHandle(STD_OUTPUT_HANDLE), .hStdError = GetStdHandle(STD_ERROR_HANDLE) };
  PROCESS_INFORMATION child;
  if (token ? !CreateProcessAsUserW(token, NULL, line, NULL, NULL, TRUE, CREATE_SUSPENDED, NULL, NULL, &start, &child)
            : !CreateProcessW(NULL, line, NULL, NULL, TRUE, CREATE_SUSPENDED, NULL, NULL, &start, &child)) return fail("CreateProcess");
  if (!AssignProcessToJobObject(job, child.hProcess)) { TerminateProcess(child.hProcess, 1); return fail("AssignProcessToJobObject"); }
  ResumeThread(child.hThread);
  WaitForSingleObject(child.hProcess, INFINITE);
  DWORD code = 1;
  GetExitCodeProcess(child.hProcess, &code);
  // What it left running in the background ends here too, as it does with the sandbox on Linux.
  return (int)code;
}
