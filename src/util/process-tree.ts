import { execFile } from "node:child_process";

async function collectPosixDescendants(rootPid: number): Promise<number[]> {
  const output = await new Promise<string>((resolve) => {
    execFile("ps", ["-eo", "pid=,ppid="], (err, stdout) => {
      resolve(err ? "" : stdout);
    });
  });

  const childrenByParent = new Map<number, number[]>();
  for (const line of output.split(/\r?\n/)) {
    const match = /^\s*(\d+)\s+(\d+)\s*$/.exec(line);
    if (!match) continue;
    const child = Number.parseInt(match[1] ?? "", 10);
    const parent = Number.parseInt(match[2] ?? "", 10);
    if (Number.isInteger(child) && Number.isInteger(parent)) {
      const list = childrenByParent.get(parent) ?? [];
      list.push(child);
      childrenByParent.set(parent, list);
    }
  }

  const ordered: number[] = [];
  const visited = new Set<number>([rootPid]);
  const queue: number[] = [rootPid];
  while (queue.length > 0) {
    const current = queue.shift();
    if (current === undefined) break;
    const children = childrenByParent.get(current) ?? [];
    for (const child of children) {
      if (!visited.has(child)) {
        visited.add(child);
        ordered.push(child);
        queue.push(child);
      }
    }
  }
  return ordered.reverse();
}

function trySignal(targetPid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(targetPid, signal);
  } catch {
    // Process already exited or permission error.
  }
}

function isPosixPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * Forcefully terminates a process and all of its descendants across Windows and POSIX platforms.
 */
export async function killProcessTree(pid: number): Promise<void> {
  if (!Number.isInteger(pid) || pid <= 0) {
    return;
  }

  if (process.platform === "win32") {
    await new Promise<void>((resolve) => {
      execFile("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true }, () => {
        resolve();
      });
    });
    return;
  }

  // POSIX (Linux & macOS): enumerate descendants before killing parent so orphaned
  // grandchildren are terminated even when the child shares our process group.
  const descendants = await collectPosixDescendants(pid);
  const targets = [...descendants, pid];
  trySignal(-pid, "SIGTERM");
  for (const target of targets) {
    trySignal(target, "SIGTERM");
  }

  if (targets.some(isPosixPidAlive)) {
    await new Promise((resolve) => setTimeout(resolve, 150));
    trySignal(-pid, "SIGKILL");
    for (const target of targets) {
      trySignal(target, "SIGKILL");
    }
  }
}
