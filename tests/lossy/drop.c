/* Loses packets of UDP for the tests of bad connections: put before a program with LD_PRELOAD.
   The file named by DROP holds how many percent are lost, both ways. 100 is a connection that died without a word. */
#define _GNU_SOURCE
#include <dlfcn.h>
#include <errno.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/socket.h>
#include <time.h>

static int percent(void) {
  static int now; static long read_at = -1;
  struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t);
  long ms = t.tv_sec * 1000 + t.tv_nsec / 1000000;
  if (read_at < 0 || ms - read_at > 20) {
    read_at = ms;
    FILE *f = fopen(getenv("DROP"), "r");
    if (f) { int n; if (fscanf(f, "%d", &n) == 1) now = n; fclose(f); }
  }
  return now;
}
static int lost(int fd) {
  int type = 0; socklen_t size = sizeof type;
  if (getsockopt(fd, SOL_SOCKET, SO_TYPE, &type, &size) || type != SOCK_DGRAM) return 0;
  return rand() % 100 < percent();
}
#define REAL(name) static typeof(name) *real; if (!real) real = dlsym(RTLD_NEXT, #name)

static ssize_t length(const struct msghdr *m) { ssize_t n = 0; for (size_t i = 0; i < m->msg_iovlen; i++) n += m->msg_iov[i].iov_len; return n; }
ssize_t sendmsg(int fd, const struct msghdr *m, int flags) { REAL(sendmsg); return lost(fd) ? length(m) : real(fd, m, flags); }
int sendmmsg(int fd, struct mmsghdr *m, unsigned n, int flags) {
  unsigned i;
  for (i = 0; i < n; i++) { ssize_t k = sendmsg(fd, &m[i].msg_hdr, flags); if (k < 0) return i ? (int)i : -1; m[i].msg_len = k; }
  return i;
}
ssize_t sendto(int fd, const void *b, size_t n, int flags, const struct sockaddr *to, socklen_t size) { REAL(sendto); return lost(fd) ? (ssize_t)n : real(fd, b, n, flags, to, size); }
ssize_t recvmsg(int fd, struct msghdr *m, int flags) {
  REAL(recvmsg);
  struct msghdr was = *m;
  for (;;) { ssize_t n = real(fd, m, flags); if (n < 0 || !lost(fd)) return n; *m = was; }
}
int recvmmsg(int fd, struct mmsghdr *m, unsigned n, int flags, struct timespec *t) {
  unsigned i;
  for (i = 0; i < n; i++) { ssize_t k = recvmsg(fd, &m[i].msg_hdr, flags | MSG_DONTWAIT); if (k < 0) return i ? (int)i : -1; m[i].msg_len = k; }
  return i;
}
