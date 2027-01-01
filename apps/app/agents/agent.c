// Starts an agent's program as an app of its own, so that macOS asks for
// permission in the agent's name and not in Markbase's.
//
// macOS puts on a request the app "responsible" for the process that made it,
// which for everything Markbase starts is Markbase. A process started with
// responsibility_spawnattrs_setdisclaim answers for itself, and so for all it
// starts. So this becomes such a process (the same one, started over), and then
// starts the program, staying as the app that the request names. The call is
// not in Apple's headers; Chromium, Qt and LLDB make it for the same reason.
//
// usage: agent <program> [argument...]

#include <errno.h>
#include <mach-o/dyld.h>
#include <signal.h>
#include <spawn.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <sys/wait.h>
#include <unistd.h>

extern char **environ;
int responsibility_spawnattrs_setdisclaim(posix_spawnattr_t *attrs, int disclaim);

#define ALONE "--answers-for-itself"

static volatile sig_atomic_t child = 0;
static void pass_on(int sig) {
  if (child > 0) kill(child, sig);
}

static int failed(const char *what, int error) {
  fprintf(stderr, "agent: %s: %s\n", what, strerror(error));
  return 126;
}

int main(int argc, char *argv[]) {
  if (argc < 2) return failed("no program to start", EINVAL);
  posix_spawnattr_t attrs;
  posix_spawnattr_init(&attrs);

  if (strcmp(argv[1], ALONE) != 0) {
    char self[4096];
    uint32_t size = sizeof self;
    if (_NSGetExecutablePath(self, &size) != 0) return failed("its own path", ENAMETOOLONG);
    char *again[argc + 2];
    again[0] = argv[0];
    again[1] = ALONE;
    memcpy(again + 2, argv + 1, sizeof(char *) * (size_t)argc); // with the NULL at the end
    posix_spawnattr_setflags(&attrs, POSIX_SPAWN_SETEXEC);
    int error = responsibility_spawnattrs_setdisclaim(&attrs, 1);
    if (!error) error = posix_spawn(NULL, self, NULL, &attrs, again, environ);
    // Not started under Markbase's name instead: that is what this is here to prevent.
    return failed("could not start as its own app", error);
  }
  if (argc < 3) return failed("no program to start", EINVAL);

  // Held until the program is there to pass them on to.
  sigset_t held, before, normal;
  sigemptyset(&held);
  sigaddset(&held, SIGTERM);
  sigaddset(&held, SIGHUP);
  sigprocmask(SIG_BLOCK, &held, &before);
  struct sigaction on = {.sa_handler = pass_on};
  sigaction(SIGTERM, &on, NULL);
  sigaction(SIGHUP, &on, NULL);
  // A terminal sends these to the program too.
  signal(SIGINT, SIG_IGN);
  signal(SIGQUIT, SIG_IGN);

  sigemptyset(&normal);
  sigaddset(&normal, SIGTERM);
  sigaddset(&normal, SIGHUP);
  sigaddset(&normal, SIGINT);
  sigaddset(&normal, SIGQUIT);
  posix_spawnattr_setflags(&attrs, POSIX_SPAWN_SETSIGDEF | POSIX_SPAWN_SETSIGMASK);
  posix_spawnattr_setsigdefault(&attrs, &normal);
  posix_spawnattr_setsigmask(&attrs, &before);
  pid_t pid;
  int error = posix_spawnp(&pid, argv[2], NULL, &attrs, argv + 2, environ);
  if (error) return failed(argv[2], error);
  child = pid;
  sigprocmask(SIG_SETMASK, &before, NULL);

  // The pipes are the program's alone: one kept here would hold it open after the program has closed it.
  close(STDIN_FILENO);
  close(STDOUT_FILENO);
  close(STDERR_FILENO);
  int status;
  while (waitpid(pid, &status, 0) == -1)
    if (errno != EINTR) return 126;
  return WIFSIGNALED(status) ? 128 + WTERMSIG(status) : WEXITSTATUS(status);
}
